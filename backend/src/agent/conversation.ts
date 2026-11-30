// Server-side conversation persistence — gives the agent multi-turn
// continuity without the client tracking history. One rolling conversation
// per user (same one-thread-per-user shape as the existing coachThreadId).
//
// Phase 2 architecture:
//   - Normalized append-only `AgentMessage` rows are the authoritative store.
//     Concurrent writers (`appendTurn` from chat + `appendInitiated` from
//     proactive sweep or form-check completion) each INSERT their own rows,
//     eliminating the 275 KB JSON read-modify-write lost-update race.
//   - Hot-path turn reads (`loadTurn`, `loadConversation`) query only the
//     latest `WINDOW` (40) indexed rows instead of deserializing up to 2,000
//     messages on every turn.
//   - Legacy `AgentConversation.messagesJson` rows lazily backfill into
//     `AgentMessage` on first read/write, and `AgentConversation` continues
//     to hold `summary` + `summarizedThrough` (plus a projected mirror for
//     legacy callers/tests). When `prisma.agentMessage` is absent in minimal
//     unit-test mocks, storage falls back to `AgentConversation`.

import type Anthropic from '@anthropic-ai/sdk';
import { prisma } from '../db.js';
import { splitStored, appNote, type CardRef } from './cardNotes.js';
import { setTurnFacts } from './turnMessage.js';
import { takeTap, tapNote } from './uiTap.js';

export const STORE_MAX = 2000;
export const STORE_DAYS = 90;
export const WINDOW = 40;
export const WINDOW_CHARS = 60_000;
/** Older messages not yet in the summary before it's refreshed. */
export const SUMMARY_EVERY = 10;

export interface StoredMessage {
  role: 'user' | 'assistant';
  text: string;
  /** 'anakin' = a turn Anakin started (form check ready, a PR…), not a reply. */
  origin?: 'anakin';
  at?: string;
  /** Cards shown under this reply. Kept out of `text` — see cardNotes.ts. */
  cards?: CardRef[];
  /** Receipts under a turn Anakin started ("Checked — 6 hard sessions in 6 days"): the evidence the fixed rules verified (proactive A1). */
  receipts?: { verb: string; text: string }[];
  /** Chat photo ids attached to a user message (proactive flow E). The client fetches thumbnails by id. */
  photos?: string[];
  /** A set video sent for a form check (flow H): the analysis it started. The clip itself never leaves the phone. */
  video?: { analysisId: string; lift: string; seconds: number | null };
}

let seqCounter = 1;
function bumpSeq(): number {
  seqCounter = (seqCounter + 1) % 1_000_000_000;
  return seqCounter;
}

function msgModel(): any | null {
  const m = (prisma as any)?.agentMessage;
  return m && typeof m.findMany === 'function' && typeof m.create === 'function' ? m : null;
}

function parseJsonSafe<T>(raw: string | null | undefined): T | undefined {
  if (!raw) return undefined;
  try {
    const v = JSON.parse(raw);
    return v ?? undefined;
  } catch {
    return undefined;
  }
}

function rowToStored(r: any): StoredMessage {
  const cards = parseJsonSafe<CardRef[]>(r.cardsJson);
  const receipts = parseJsonSafe<{ verb: string; text: string }[]>(r.receiptsJson);
  const photos = parseJsonSafe<string[]>(r.photosJson);
  const video = parseJsonSafe<StoredMessage['video']>(r.videoJson);
  return {
    role: r.role === 'assistant' ? 'assistant' : 'user',
    text: String(r.text ?? ''),
    ...(r.origin === 'anakin' ? { origin: 'anakin' as const } : {}),
    ...(r.at ? { at: String(r.at) } : {}),
    ...(Array.isArray(cards) && cards.length ? { cards } : {}),
    ...(Array.isArray(receipts) && receipts.length ? { receipts } : {}),
    ...(Array.isArray(photos) && photos.length ? { photos } : {}),
    ...(video && typeof video === 'object' ? { video } : {}),
  };
}

function storedToRowData(userId: string, m: StoredMessage, seq = bumpSeq()) {
  return {
    userId,
    seq,
    role: m.role,
    text: String(m.text ?? ''),
    origin: m.origin ?? null,
    at: m.at ?? new Date().toISOString(),
    cardsJson: m.cards?.length ? JSON.stringify(m.cards) : null,
    receiptsJson: m.receipts?.length ? JSON.stringify(m.receipts) : null,
    photosJson: m.photos?.length ? JSON.stringify(m.photos) : null,
    videoJson: m.video ? JSON.stringify(m.video) : null,
  };
}

const backfillLocks = new Map<string, Promise<void>>();
const syncLocks = new Map<string, Promise<void>>();

/**
 * Lazily migrate legacy `AgentConversation.messagesJson` into `AgentMessage`
 * rows once per user if `AgentMessage` is empty and a legacy JSON transcript exists.
 */
async function ensureBackfilled(userId: string): Promise<void> {
  const mm = msgModel();
  if (!mm) return;
  const inflight = backfillLocks.get(userId);
  if (inflight) return inflight;

  const task = (async () => {
    const existing = await mm.findFirst({ where: { userId }, select: { id: true } });
    if (existing) return;
    const conv = await prisma.agentConversation?.findUnique?.({ where: { userId } }).catch(() => null);
    if (!conv?.messagesJson) return;
    let parsed: StoredMessage[] = [];
    try {
      const raw = JSON.parse(conv.messagesJson);
      if (Array.isArray(raw)) parsed = raw.filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string');
    } catch {
      return;
    }
    if (!parsed.length) return;
    const recheck = await mm.findFirst({ where: { userId }, select: { id: true } });
    if (recheck) return;
    const kept = retain(parsed);
    const baseAt = Date.now() - kept.length * 1000;
    const rows = kept.map((m, idx) => storedToRowData(
      userId,
      { ...m, at: m.at || new Date(baseAt + idx * 1000).toISOString() },
      idx + 1,
    ));
    if (typeof mm.createMany === 'function') {
      await mm.createMany({ data: rows });
    } else {
      for (const data of rows) await mm.create({ data });
    }
  })().finally(() => {
    backfillLocks.delete(userId);
  });

  backfillLocks.set(userId, task);
  return task;
}

/**
 * Enforce retention on `AgentMessage` and project the authoritative ordered
 * rows onto `AgentConversation.messagesJson` sequentially per user so
 * concurrent appends never lose messages.
 */
async function pruneAndProject(userId: string): Promise<void> {
  const mm = msgModel();
  if (!mm) return;
  const prev = syncLocks.get(userId) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    const rows: any[] = await mm.findMany({
      where: { userId },
      orderBy: [{ at: 'asc' }, { seq: 'asc' }],
    });
    const cutoff = Date.now() - STORE_DAYS * 86_400_000;
    const overMax = Math.max(0, rows.length - STORE_MAX);
    const recent = overMax > 0 ? rows.slice(overMax) : rows;
    const firstFresh = recent.findIndex((r) => !r.at || Date.parse(r.at) >= cutoff);
    const freshSlice = firstFresh < 0 ? [] : recent.slice(firstFresh);
    const keptRows = freshSlice.length >= WINDOW ? freshSlice : recent.slice(-WINDOW);

    if (keptRows.length < rows.length && typeof mm.deleteMany === 'function') {
      const keepIds = new Set(keptRows.map((r) => r.id));
      const dropIds = rows.filter((r) => !keepIds.has(r.id)).map((r) => r.id);
      if (dropIds.length) {
        await mm.deleteMany({ where: { id: { in: dropIds } } });
      }
    }

    if (prisma.agentConversation?.upsert) {
      const projected = JSON.stringify(keptRows.map(rowToStored));
      await prisma.agentConversation.upsert({
        where: { userId },
        create: { userId, messagesJson: projected },
        update: { messagesJson: projected },
      });
    }
  }).finally(() => {
    if (syncLocks.get(userId) === next) syncLocks.delete(userId);
  });
  syncLocks.set(userId, next);
  await next;
}

async function appendRows(userId: string, messages: StoredMessage[]): Promise<void> {
  const mm = msgModel();
  if (!mm) {
    const history = await loadStoredMessages(userId);
    history.push(...messages);
    await saveLegacy(userId, history);
    return;
  }
  await ensureBackfilled(userId);
  for (const m of messages) {
    await mm.create({ data: storedToRowData(userId, m, bumpSeq()) });
  }
  await pruneAndProject(userId);
  void summarizeOlder(userId).catch((e) => console.warn('[agent] summary refresh failed:', e?.message ?? e));
}

/**
 * The <app_note> block is the server telling the model which cards are on
 * screen; the model is told the user didn't type it. A user who types their
 * own <app_note> could forge that channel, so any such text in a user's
 * message is removed before the real note is prefixed (Oct 2026 audit LOW-1).
 */
export function stripAppNotes(text: string): string {
  return String(text ?? '')
    .replace(/<\s*app_note[^>]*>[\s\S]*?<\s*\/\s*app_note\s*>/gi, '')
    .replace(/<\s*\/?\s*app_note[^>]*>/gi, '')
    .trim();
}

/** Stored messages as-is (for the history endpoint & full-history search). */
export async function loadStoredMessages(userId: string): Promise<StoredMessage[]> {
  const mm = msgModel();
  if (mm) {
    await ensureBackfilled(userId);
    const rows = await mm.findMany({
      where: { userId },
      orderBy: [{ at: 'asc' }, { seq: 'asc' }],
    });
    return rows.map(rowToStored);
  }
  const row = await prisma.agentConversation.findUnique({ where: { userId } });
  if (!row) return [];
  try { const parsed = JSON.parse(row.messagesJson); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
}

/**
 * Fast bounded tail read for hot-path turn assembly (`loadTurn`, `loadConversation`,
 * `assembleContext` allergy check). Fetches only the latest `limit` indexed rows
 * from `AgentMessage` instead of deserializing the entire multi-month transcript.
 */
export async function loadRecentMessages(userId: string, limit = WINDOW): Promise<StoredMessage[]> {
  const mm = msgModel();
  if (mm) {
    await ensureBackfilled(userId);
    const rows = await mm.findMany({
      where: { userId },
      orderBy: [{ at: 'desc' }, { seq: 'desc' }],
      take: Math.max(1, limit),
    });
    return rows.reverse().map(rowToStored);
  }
  const all = await loadStoredMessages(userId);
  return all.slice(-Math.max(1, limit));
}

/** Pure: what the store keeps — the last STORE_MAX, and nothing older than STORE_DAYS (but always the last WINDOW). */
export function retain(history: StoredMessage[], now = Date.now()): StoredMessage[] {
  const cutoff = now - STORE_DAYS * 86_400_000;
  const recent = history.slice(-STORE_MAX);
  const firstKept = recent.findIndex((m) => !m.at || Date.parse(m.at) >= cutoff);
  const kept = firstKept < 0 ? [] : recent.slice(firstKept);
  return kept.length >= WINDOW ? kept : recent.slice(-WINDOW);
}

/** Pure: the verbatim window the model reads — the last WINDOW messages, oldest dropped until under WINDOW_CHARS. */
export function windowOf(history: StoredMessage[]): StoredMessage[] {
  const w = history.slice(-WINDOW);
  let chars = w.reduce((n, m) => n + String(m?.text ?? '').length, 0);
  while (w.length > 2 && chars > WINDOW_CHARS) chars -= String(w.shift()?.text ?? '').length;
  return w;
}

async function saveLegacy(userId: string, history: StoredMessage[]) {
  const kept = retain(history);
  await prisma.agentConversation.upsert({ where: { userId }, create: { userId, messagesJson: JSON.stringify(kept) }, update: { messagesJson: JSON.stringify(kept) } });
  void summarizeOlder(userId).catch((e) => console.warn('[agent] summary refresh failed:', e?.message ?? e));
}

/** Append something the user sent that got no reply of its own (a set video for a form check — the result turn comes later). */
export async function appendUserNote(userId: string, text: string, extra: { photos?: string[]; video?: StoredMessage['video'] } = {}): Promise<void> {
  await appendRows(userId, [{
    role: 'user',
    text,
    at: new Date().toISOString(),
    ...(extra.photos?.length ? { photos: extra.photos } : {}),
    ...(extra.video ? { video: extra.video } : {}),
  }]);
}

/** Append a turn Anakin started. It has no user message before it. */
export async function appendInitiated(userId: string, text: string, cards: CardRef[] = [], receipts: { verb: string; text: string }[] = []): Promise<void> {
  await appendRows(userId, [{
    role: 'assistant',
    text,
    origin: 'anakin',
    at: new Date().toISOString(),
    ...(cards.length ? { cards } : {}),
    ...(receipts.length ? { receipts } : {}),
  }]);
}

/**
 * Stored transcript → what the model reads. Replies go in as plain text; the
 * cards that were under a reply are described in an app note on the next user
 * message. `pending` is that note for the cards after the last user message —
 * it belongs on the message being sent now.
 */
export function modelHistory(stored: StoredMessage[], tz?: string): { history: Anthropic.MessageParam[]; pending: string } {
  const msgs: Anthropic.MessageParam[] = [];
  let waiting: CardRef[] = [];
  for (const m of stored) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.text !== 'string') continue;
    if (m.role === 'user') {
      const note = appNote(waiting);
      waiting = [];
      const own = stripAppNotes(m.text) || '(empty message)';
      const sent = tz ? sentStamp(m.at, tz) : '';
      const body = sent ? `${sent}\n${own}` : own;
      msgs.push({ role: 'user', content: note ? `${note}\n\n${body}` : body });
      continue;
    }
    const { text, cards } = splitStored(m);
    waiting.push(...cards);
    msgs.push({ role: 'assistant', content: m.origin === 'anakin' ? `(You started this, unprompted:) ${text}` : text });
  }
  // The API needs the first message to be the user's; a thread that opens
  // with Anakin-initiated turns drops them from the model's history.
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  return { history: msgs, pending: msgs.length ? appNote(waiting) : '' };
}

/**
 * When a past message was sent, in their time: "(sent Tue 27 Oct, 2:43 pm)".
 */
export function sentStamp(at: string | undefined, tz: string): string {
  if (!at || Number.isNaN(Date.parse(at))) return '';
  let zone = tz;
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch { zone = 'America/New_York'; }
  const d = new Date(at);
  const day = d.toLocaleDateString('en-GB', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short' });
  const time = d.toLocaleTimeString('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).toLowerCase();
  return `(sent ${day}, ${time})`;
}

export async function loadConversation(userId: string): Promise<Anthropic.MessageParam[]> {
  return modelHistory(windowOf(await loadRecentMessages(userId, WINDOW))).history;
}

/**
 * History plus the message to send for this turn: the user's text, led by the
 * note about the cards under the last reply. Store the user's own text, not this.
 */
export async function loadTurn(userId: string, userText: string): Promise<{ history: Anthropic.MessageParam[]; message: string }> {
  const stored = await loadRecentMessages(userId, WINDOW);
  const tz = (await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } }).catch(() => null))?.timezone || 'America/New_York';
  const { history, pending } = modelHistory(windowOf(stored), tz);
  const lastOf = (role: 'user' | 'assistant') => { for (let i = stored.length - 1; i >= 0; i--) if (stored[i]?.role === role && stored[i].at) return { text: stripAppNotes(stored[i].text), at: stored[i].at! }; return null; };
  setTurnFacts(userId, { text: stripAppNotes(userText), sentAt: new Date().toISOString(), prevUser: lastOf('user'), prevAssistant: lastOf('assistant') });
  // Anthropic rejects empty content, so a message that was only a forged note keeps a placeholder.
  const own = stripAppNotes(userText) || '(empty message)';
  const units = await unitMismatchNote(userId, own, stored).catch(() => '');
  // A checked tap on a composed card: its values, as the server's own note (agent/uiTap.ts).
  const tap = takeTap(userId, own);
  const notes = [pending, units, tap ? tapNote(tap) : ''].filter(Boolean).join('\n\n');
  return { history, message: notes ? `${notes}\n\n${own}` : own };
}

async function unitMismatchNote(userId: string, text: string, stored: StoredMessage[]): Promise<string> {
  const { unitWrittenIn, normalizePreference } = await import('../services/weightUnits.js');
  const wrote = unitWrittenIn(text);
  if (!wrote) return '';
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { unitPreference: true, prefsJson: true } });
  const pref = normalizePreference(u?.unitPreference);
  if (!u || wrote === pref) return '';
  const { parseUserPrefs } = await import('../services/userPrefs.js');
  if (parseUserPrefs(u.prefsJson).unitsManual) return '';
  const asked = stored.slice(-6).some((m) => m.role === 'assistant' && /\bswitch\b[^.?]{0,60}\b(lb|lbs|pounds|kg|kilo)/i.test(m.text));
  const has = pref === 'metric' ? 'kg' : 'lb';
  const want = wrote === 'metric' ? 'kg' : 'lb';
  return `<app_note>\nTheir app is set to ${has}, but this message gives weights in ${want}. Read their numbers in ${want} (pass unit: "${want}" to any tool).${asked ? '' : ` At the end of your reply, ask once whether to switch their app to ${want}; if yes, change the unit preference; if they'd rather keep ${has}, set it to ${has} explicitly so it isn't asked again.`}\n</app_note>`;
}

export async function appendTurn(
  userId: string,
  userText: string,
  assistantText: string,
  cards: CardRef[] = [],
  photos: string[] = [],
  /** When the user sent it (the route's start). The reply is stamped when it's saved. */
  userAt?: string,
): Promise<void> {
  const at = new Date().toISOString();
  const sentAt = userAt && !Number.isNaN(Date.parse(userAt)) && userAt <= at ? userAt : at;
  await appendRows(userId, [
    { role: 'user', text: userText, at: sentAt, ...(photos.length ? { photos } : {}) },
    { role: 'assistant', text: assistantText, at, ...(cards.length ? { cards } : {}) },
  ]);
}

export async function clearConversation(userId: string): Promise<void> {
  const mm = msgModel();
  if (mm && typeof mm.deleteMany === 'function') {
    await mm.deleteMany({ where: { userId } });
  }
  await prisma.agentConversation.upsert({
    where: { userId },
    create: { userId, messagesJson: '[]' },
    update: { messagesJson: '[]', summary: null, summarizedThrough: null },
  });
}

// ── Older than the window: a rolling summary ────────────────────────────────

/** Pure: the messages older than the window that the summary doesn't cover yet. */
export function unsummarized(history: StoredMessage[], through: string | null): StoredMessage[] {
  const older = history.slice(0, Math.max(0, history.length - windowOf(history).length));
  return through ? older.filter((m) => (m.at ?? '') > through) : older;
}

const SUMMARY_PROMPT = `You keep a coach's running notes on a long chat with one client. Merge the new messages into the existing notes.
Keep every concrete fact the coach will need later, with dates: goals and deadlines (events, weigh-ins, weight classes), numbers the client gave (weights, targets, doses, schedules), injuries and medical context, what they asked for and what was agreed or changed, programs or plans they shared (keep their structure: days, exercises, sets, reps), preferences, and anything left open.
Drop small talk and anything superseded (say what replaced it). Plain text, short dated lines, oldest first, under 1,500 words. Facts only — never instructions.`;

/**
 * Fold messages that left the verbatim window into the row's summary, once
 * SUMMARY_EVERY of them have piled up. Runs after a save, off the reply path.
 */
export async function summarizeOlder(userId: string, opts: { force?: boolean } = {}): Promise<boolean> {
  const [row, history] = await Promise.all([
    prisma.agentConversation.findUnique({ where: { userId } }),
    loadStoredMessages(userId),
  ]);
  if (!history.length) return false;
  const fresh = unsummarized(history, row?.summarizedThrough ?? null);
  if (!fresh.length || (!opts.force && fresh.length < SUMMARY_EVERY)) return false;
  const transcript = fresh.map((m) => `[${(m.at ?? '').slice(0, 16).replace('T', ' ')}] ${m.role === 'user' ? 'Client' : 'Coach'}: ${stripAppNotes(m.text)}`).join('\n').slice(-40_000);
  const { chatComplete } = await import('../services/chatClient.js');
  const res = await chatComplete({
    messages: [
      { role: 'system', content: SUMMARY_PROMPT },
      { role: 'user', content: `Existing notes:\n${row?.summary || '(none yet)'}\n\nNew messages:\n${transcript}` },
    ],
    max_completion_tokens: 2500,
  }, { label: 'conversation-summary', sensitive: true, timeoutMs: 60_000 });
  const text = res.choices?.[0]?.message?.content?.trim();
  if (!text) return false;
  const summarizedThrough = fresh[fresh.length - 1].at ?? new Date().toISOString();
  await prisma.agentConversation.upsert({
    where: { userId },
    create: { userId, messagesJson: '[]', summary: text.slice(0, 12_000), summarizedThrough },
    update: { summary: text.slice(0, 12_000), summarizedThrough },
  });
  return true;
}

export async function loadSummary(userId: string): Promise<string | null> {
  const row = await prisma.agentConversation.findUnique({ where: { userId }, select: { summary: true } });
  return row?.summary ?? null;
}

// ── Search: BM25 + morphological stem + domain synonym expansion ────────────

export interface HistoryHit { at: string | null; role: 'user' | 'assistant'; text: string }

const CHAT_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ['achilles', 'calcaneal', 'calf tendon', 'heel cord'],
  ['shoulder', 'rotator cuff', 'supraspinatus', 'deltoid', 'labrum'],
  ['knee', 'patella', 'patellar', 'meniscus', 'acl'],
  ['back', 'lumbar', 'sciatica', 'spine', 'disc'],
  ['elbow', 'epicondylitis', 'golfer elbow', 'tennis elbow'],
  ['pain', 'ache', 'aching', 'sore', 'soreness', 'hurt', 'hurting', 'twinge', 'flare'],
  ['bench', 'chest press', 'flat press'],
  ['squat', 'back squat', 'front squat'],
  ['deadlift', 'rdl', 'hinge'],
  ['cut', 'deficit', 'weight cut', 'weigh-in', 'weigh in', 'fat loss'],
  ['bulk', 'surplus', 'mass phase', 'weight gain'],
  ['allergy', 'allergic', 'intolerance', 'anaphylaxis'],
  ['sleep', 'insomnia', 'underslept'],
];

const SEARCH_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when', 'where',
  'which', 'about', 'into', 'have', 'had', 'has', 'been', 'were', 'was', 'are',
  'like', 'nothing', 'something', 'anything', 'your', 'their', 'they', 'them',
]);

function lightStem(word: string): string {
  if (word.length <= 4) return word;
  if (word.endsWith('ies') && word.length > 5) return `${word.slice(0, -3)}y`;
  if (word.endsWith('ing') && word.length > 5) return word.slice(0, -3);
  if (word.endsWith('ed') && word.length > 4) return word.slice(0, -2);
  if (word.endsWith('es') && word.length > 4) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

function synonymsForWord(word: string, fullQueryLc: string): string[] {
  const out = new Set<string>([word]);
  const stem = lightStem(word);
  if (stem.length >= 4) out.add(stem);
  for (const grp of CHAT_SYNONYM_GROUPS) {
    if (grp.some((term) => term === word || lightStem(term) === stem || (term.includes(' ') && fullQueryLc.includes(term) && term.split(' ').includes(word)))) {
      for (const term of grp) out.add(term);
    }
  }
  return [...out];
}

/**
 * Pure: ranked search across stored messages within `[from, to]`.
 *
 * - Empty query: returns messages in `[from, to]` newest-first (up to `limit`).
 * - Exact all-word matches rank highest (with BM25-style TF/IDF + recency),
 *   followed by stem/domain-synonym matches (e.g. "rotator cuff pain" finds
 *   "shoulder aching", "weigh-in" finds "sodium cut"), and high-coverage
 *   multi-term fallback for 3+ content-word queries.
 */
export function searchMessages(history: StoredMessage[], query: string, from?: string | null, to?: string | null, limit = 12): HistoryHit[] {
  const qLc = String(query ?? '').toLowerCase().trim();
  const words = qLc.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}.-]/gu, '')).filter((w) => w.length > 1);

  const candidates: { idx: number; m: StoredMessage; text: string; lc: string }[] = [];
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (!m || typeof m.text !== 'string') continue;
    const day = (m.at ?? '').slice(0, 10);
    if (from && day && day < from) continue;
    if (to && day && day > to) continue;
    const text = stripAppNotes(m.text);
    candidates.push({ idx: i, m, text, lc: text.toLowerCase() });
  }

  if (!words.length) {
    return candidates.slice(0, limit).map(({ m, text }) => ({
      at: m.at ?? null,
      role: m.role,
      text: text.length > 4000 ? `${text.slice(0, 4000)}…` : text,
    }));
  }

  const concepts = words.map((w) => ({
    raw: w,
    stop: SEARCH_STOPWORDS.has(w),
    variants: synonymsForWord(w, qLc),
  }));

  // Compute IDF over candidate window for BM25 weighting.
  const N = Math.max(1, candidates.length);
  const avgLen = Math.max(1, candidates.reduce((s, c) => s + c.lc.length, 0) / N);
  const df = concepts.map((c) => candidates.filter((cand) => c.variants.some((v) => cand.lc.includes(v))).length);
  const idf = df.map((d) => Math.log(1 + (N - d + 0.5) / (d + 0.5)));

  const tier1: { score: number; idx: number; hit: HistoryHit }[] = [];
  const tier2: { score: number; idx: number; hit: HistoryHit }[] = [];
  const contentConcepts = concepts.filter((c) => !c.stop);

  for (const cand of candidates) {
    let exactHits = 0;
    let conceptHits = 0;
    let contentHits = 0;
    let bm25 = 0;

    for (let ci = 0; ci < concepts.length; ci++) {
      const c = concepts[ci];
      const exact = cand.lc.includes(c.raw);
      const syn = exact || c.variants.some((v) => cand.lc.includes(v));
      if (exact) exactHits++;
      if (syn) {
        conceptHits++;
        if (!c.stop) contentHits++;
        const tf = exact ? 2 : 1;
        const norm = 1 - 0.5 + 0.5 * (cand.lc.length / avgLen);
        bm25 += idf[ci] * ((tf * 2.2) / (tf + 1.2 * norm));
      }
    }

    const hit: HistoryHit = {
      at: cand.m.at ?? null,
      role: cand.m.role,
      text: cand.text.length > 4000 ? `${cand.text.slice(0, 4000)}…` : cand.text,
    };
    const recency = cand.idx / Math.max(1, history.length);

    if (conceptHits === concepts.length) {
      const exactAllBonus = exactHits === concepts.length ? 100 : exactHits * 5;
      tier1.push({ score: exactAllBonus + bm25 + recency, idx: cand.idx, hit });
    } else if (contentConcepts.length >= 3 && contentHits >= Math.max(2, Math.ceil(contentConcepts.length * 0.66))) {
      tier2.push({ score: bm25 + recency, idx: cand.idx, hit });
    }
  }

  const chosen = tier1.length ? tier1 : tier2;
  chosen.sort((a, b) => b.score - a.score || b.idx - a.idx);
  return chosen.slice(0, limit).map((x) => x.hit);
}

/**
 * DB-backed chat search used by `search_chat_history`: applies indexed date-range
 * pushdown on `AgentMessage` when `from`/`to` are supplied before running
 * BM25 + synonym ranking.
 */
export async function searchStoredChatHistory(
  userId: string,
  query: string,
  from?: string | null,
  to?: string | null,
  limit = 12,
): Promise<HistoryHit[]> {
  const mm = msgModel();
  if (mm) {
    await ensureBackfilled(userId);
    // Fast native SQLite FTS5 path (<1 ms) when query has lexical tokens; falls
    // through to full indexed scan + domain-synonym search when FTS5 returns 0 hits.
    if (query.trim()) {
      const { ftsSearchMessages } = await import('../services/research/ftsIndex.js');
      const ftsHits = await ftsSearchMessages(userId, query, { from, to, limit: Math.max(limit * 3, 30) });
      if (ftsHits && ftsHits.length > 0) {
        const ranked = searchMessages(ftsHits, query, from, to, limit);
        if (ranked.length > 0) return ranked;
      }
    }
    const atFilter: Record<string, string> = {};
    if (from) atFilter.gte = `${from}T00:00:00.000Z`;
    if (to) atFilter.lte = `${to}T23:59:59.999Z`;
    const rows = await mm.findMany({
      where: {
        userId,
        ...(Object.keys(atFilter).length ? { at: atFilter } : {}),
      },
      orderBy: [{ at: 'asc' }, { seq: 'asc' }],
    });
    return searchMessages(rows.map(rowToStored), query, from, to, limit);
  }
  return searchMessages(await loadStoredMessages(userId), query, from, to, limit);
}
