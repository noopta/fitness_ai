// Clocked memory: things with a date on them that the engine should come back
// to without being asked. Two kinds today:
//
//   supplies   something the user buys and uses up (creatine, protein powder).
//              From what they said they bought, the size and the dose, the
//              run-out date is ESTIMATED; the engine asks a few days before
//              ("still got creatine left?"), never asserts, and their answer
//              corrects the estimate for next time.
//   threads    the existing "working on" ledger (AgentThread): a check-back
//              date becomes a wake-up on that morning.
//
// Each has one pending ScheduledJob (type clocked_wakeup). When it fires it
// raises a clocked_due event, which goes through the same pre-filter, model
// run and gate as every other signal. Nothing here sends a message itself.

import { prisma } from '../db.js';
import { cancelJobs, enqueueJob, registerJobHandler } from './jobs.js';
import { emitEvent } from './events.js';
import { engineAnywhere, engineModeFor } from './flags.js';
import { localDate, localDayStartUtc, resolveTz, systemClock, type Clock } from './time.js';

const DAY = 86_400_000;
export const LEAD_DAYS = 5;
/** Local hour a clocked wake-up fires at: after the morning, outside default quiet hours. */
export const WAKE_HOUR = 10;
export const MAX_ASKS = 2;
export const RETRY_DAYS = 3;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export interface SupplyFacts { containerSize: number | null; dailyDose: number | null; purchasedAt: Date; rateMultiplier: number }

/** Pure: days one container lasts at the stated dose, corrected by what their answers have shown. Null without both numbers. */
export function supplyDays(s: Pick<SupplyFacts, 'containerSize' | 'dailyDose' | 'rateMultiplier'>): number | null {
  if (!s.containerSize || !s.dailyDose || s.containerSize <= 0 || s.dailyDose <= 0) return null;
  const days = s.containerSize / (s.dailyDose * clamp(s.rateMultiplier || 1, 0.25, 4));
  return days >= 1 && days <= 730 ? days : null;
}

/** Pure: when it runs out. Always an estimate: people skip days and share tubs. */
export function estimateRunout(s: SupplyFacts): Date | null {
  const d = supplyDays(s);
  return d == null ? null : new Date(s.purchasedAt.getTime() + d * DAY);
}

/** Pure: when to ask, in the user's zone: 10:00 local, LEAD_DAYS before the estimate, never in the past. */
export function wakeTimeFor(runout: Date, tz: string, now: Date): Date {
  const target = new Date(runout.getTime() - LEAD_DAYS * DAY);
  const day = localDate(tz, target.getTime() < now.getTime() ? now : target);
  let at = new Date(localDayStartUtc(tz, day).getTime() + WAKE_HOUR * 3_600_000);
  if (at.getTime() <= now.getTime()) at = new Date(at.getTime() + DAY);
  return at;
}

export type SupplyAnswer = 'plenty' | 'low' | 'out' | 'restocked' | 'stopped';
export const SUPPLY_ANSWERS: SupplyAnswer[] = ['plenty', 'low', 'out', 'restocked', 'stopped'];

export interface SupplyState extends SupplyFacts { estimatedRunoutAt: Date | null; status: string }
export interface Calibration { rateMultiplier: number; purchasedAt: Date; estimatedRunoutAt: Date | null; status: 'active' | 'stopped'; reschedule: boolean }

/**
 * Pure: what an answer does to the estimate.
 *   plenty     they use it slower than assumed: rate ×0.8, and at least a week is left
 *   low        about right, or faster: run-out is within LEAD_DAYS; rate ×1.2 if the estimate was more than a week later
 *   out        the container lasted (now − purchase): the rate becomes what that implies; nothing to ask until they restock
 *   restocked  a new container from today, at the corrected rate
 *   stopped    they no longer take it
 */
export function calibrate(s: SupplyState, answer: SupplyAnswer, now: Date): Calibration {
  const m = clamp(s.rateMultiplier || 1, 0.25, 4);
  const keep = { rateMultiplier: m, purchasedAt: s.purchasedAt, estimatedRunoutAt: s.estimatedRunoutAt, status: 'active' as const, reschedule: true };
  switch (answer) {
    case 'plenty': {
      const rate = clamp(m * 0.8, 0.25, 4);
      const est = estimateRunout({ ...s, rateMultiplier: rate });
      const floor = new Date(now.getTime() + 7 * DAY);
      return { ...keep, rateMultiplier: rate, estimatedRunoutAt: est && est > floor ? est : floor };
    }
    case 'low': {
      const soon = new Date(now.getTime() + LEAD_DAYS * DAY);
      const late = !!s.estimatedRunoutAt && s.estimatedRunoutAt.getTime() - now.getTime() > 7 * DAY;
      return { ...keep, rateMultiplier: late ? clamp(m * 1.2, 0.25, 4) : m, estimatedRunoutAt: s.estimatedRunoutAt && s.estimatedRunoutAt < soon ? s.estimatedRunoutAt : soon, reschedule: false };
    }
    case 'out': {
      const lasted = (now.getTime() - s.purchasedAt.getTime()) / DAY;
      const base = supplyDays({ ...s, rateMultiplier: 1 });
      const rate = base && lasted >= 1 ? clamp(base / lasted, 0.25, 4) : m;
      return { ...keep, rateMultiplier: Math.round(rate * 100) / 100, estimatedRunoutAt: now, reschedule: false };
    }
    case 'restocked': {
      const fresh = { ...s, purchasedAt: now, rateMultiplier: m };
      return { ...keep, purchasedAt: now, estimatedRunoutAt: estimateRunout(fresh) };
    }
    case 'stopped': return { ...keep, status: 'stopped', reschedule: false };
  }
}

const supplyKey = (id: string) => `clocked:consumable:${id}`;
const threadKey = (id: string) => `clocked:thread:${id}`;

async function userTz(userId: string): Promise<string> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  return resolveTz(u?.timezone);
}

/** One pending wake-up per supply: moved when the estimate moves, cancelled when there is nothing to ask. */
export async function scheduleSupplyWake(c: { id: string; userId: string; status: string; estimatedRunoutAt: Date | null; consentCategory?: string | null }, now: Date, attempt = 1): Promise<Date | null> {
  if (c.status !== 'active' || !c.estimatedRunoutAt) { await cancelJobs({ dedupeKey: supplyKey(c.id) }); return null; }
  const runAt = wakeTimeFor(c.estimatedRunoutAt, await userTz(c.userId), now);
  await enqueueJob({ userId: c.userId, type: 'clocked_wakeup', runAt, dedupeKey: supplyKey(c.id), onConflict: 'replace', payload: { kind: 'consumable', id: c.id, attempt }, consentCategory: c.consentCategory ?? null });
  return runAt;
}

export interface NewSupply { name: string; dailyDose?: number | null; unit?: string | null; containerSize?: number | null; purchasedAt?: Date; sourceQuote?: string | null; confidence?: 'stated' | 'inferred' | 'estimated' }

/** Save (or refresh) a supply and schedule its wake-up. The same name bought again restarts the clock and keeps the learned rate. */
export async function trackSupply(userId: string, s: NewSupply, now = new Date()): Promise<{ id: string; estimatedRunoutAt: Date | null; wakeAt: Date | null }> {
  const name = s.name.replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!name) throw new Error('A supply needs a name.');
  const purchasedAt = s.purchasedAt ?? now;
  const existing = await prisma.userConsumable.findFirst({ where: { userId, status: 'active', name: { equals: name } } })
    ?? (await prisma.userConsumable.findMany({ where: { userId, status: 'active' } })).find((c) => c.name.toLowerCase() === name.toLowerCase()) ?? null;
  const facts: SupplyFacts = { containerSize: s.containerSize ?? existing?.containerSize ?? null, dailyDose: s.dailyDose ?? existing?.dailyDose ?? null, purchasedAt, rateMultiplier: existing?.rateMultiplier ?? 1 };
  const estimatedRunoutAt = estimateRunout(facts);
  const data = {
    name, dailyDose: facts.dailyDose, unit: s.unit?.slice(0, 16) ?? existing?.unit ?? null, containerSize: facts.containerSize, purchasedAt, estimatedRunoutAt,
    // The run-out date is computed, so the record is never better than an estimate, whatever the purchase was.
    confidence: 'estimated', sourceQuote: s.sourceQuote?.slice(0, 300) ?? existing?.sourceQuote ?? null, status: 'active',
  };
  const row = existing ? await prisma.userConsumable.update({ where: { id: existing.id }, data }) : await prisma.userConsumable.create({ data: { userId, ...data } });
  const wakeAt = await scheduleSupplyWake(row, now);
  return { id: row.id, estimatedRunoutAt, wakeAt };
}

/** Apply an answer about a supply and reschedule. Returns null when the supply is not this user's. */
export async function applySupplyAnswer(userId: string, id: string, answer: SupplyAnswer, now = new Date()): Promise<{ rateMultiplier: number; estimatedRunoutAt: Date | null; wakeAt: Date | null } | null> {
  const c = await prisma.userConsumable.findFirst({ where: { id, userId } });
  if (!c) return null;
  const cal = calibrate(c, answer, now);
  const row = await prisma.userConsumable.update({ where: { id }, data: { rateMultiplier: cal.rateMultiplier, purchasedAt: cal.purchasedAt, estimatedRunoutAt: cal.estimatedRunoutAt, status: cal.status, confidence: answer === 'low' || answer === 'out' ? 'stated' : 'estimated' } });
  let wakeAt: Date | null = null;
  if (cal.reschedule) wakeAt = await scheduleSupplyWake(row, now);
  else await cancelJobs({ dedupeKey: supplyKey(id) });
  return { rateMultiplier: cal.rateMultiplier, estimatedRunoutAt: cal.estimatedRunoutAt, wakeAt };
}

/** A thread's check-back date becomes a wake-up that morning; a closed or dateless thread has none. */
export async function scheduleThreadWake(t: { id: string; userId: string; status: string; checkBackAt: string | null }, now = new Date()): Promise<Date | null> {
  const open = ['open', 'watching', 'running'].includes(t.status);
  if (!open || !t.checkBackAt || !/^\d{4}-\d{2}-\d{2}$/.test(t.checkBackAt)) { await cancelJobs({ dedupeKey: threadKey(t.id) }); return null; }
  const tz = await userTz(t.userId);
  let runAt = new Date(localDayStartUtc(tz, t.checkBackAt).getTime() + WAKE_HOUR * 3_600_000);
  if (runAt.getTime() <= now.getTime()) runAt = new Date(now.getTime() + 5 * 60_000);
  await enqueueJob({ userId: t.userId, type: 'clocked_wakeup', runAt, dedupeKey: threadKey(t.id), onConflict: 'replace', payload: { kind: 'thread', id: t.id, attempt: 1 } });
  return runAt;
}

/** Fire-and-forget from the thread ledger's writes. A no-op while the engine is off everywhere. */
export function scheduleThreadWakeLater(t: { id: string; userId: string; status: string; checkBackAt: string | null } | null | undefined): void {
  if (!t || !engineAnywhere()) return;
  setImmediate(() => { scheduleThreadWake(t).catch((err) => console.error('[companion] thread wake failed:', err?.message ?? err)); });
}

export function registerClockedJobs(): void {
  registerJobHandler('clocked_wakeup', async (job, clock: Clock = systemClock) => {
    if (!job.userId) return 'no user';
    let p: any = {};
    try { p = JSON.parse(job.payloadJson); } catch { /* empty */ }
    const now = clock.now();
    const u = await prisma.user.findUnique({ where: { id: job.userId }, select: { id: true, email: true, prefsJson: true, timezone: true } });
    if (!u || engineModeFor(u) === 'off') return 'engine off';
    const day = localDate(resolveTz(u.timezone), now);
    if (p.kind === 'consumable') {
      const c = await prisma.userConsumable.findFirst({ where: { id: String(p.id), userId: job.userId } });
      if (!c || c.status !== 'active') return 'gone';
      await emitEvent({ userId: job.userId, type: 'clocked_due', payload: { kind: 'consumable', id: c.id, title: c.name }, dedupeKey: `cd:${c.id}:${day}`, delayMs: 0 }, clock);
      await prisma.userConsumable.update({ where: { id: c.id }, data: { lastAskedAt: now } });
      // No answer is common. Ask once more a few days on, then leave it until they bring it up.
      const attempt = Number(p.attempt) || 1;
      if (attempt < MAX_ASKS) await enqueueJob({ userId: job.userId, type: 'clocked_wakeup', runAt: new Date(now.getTime() + RETRY_DAYS * DAY), dedupeKey: supplyKey(c.id), onConflict: 'replace', payload: { kind: 'consumable', id: c.id, attempt: attempt + 1 }, consentCategory: c.consentCategory });
      return `due:${c.name}`;
    }
    if (p.kind === 'thread') {
      const t = await prisma.agentThread.findFirst({ where: { id: String(p.id), userId: job.userId } });
      if (!t || !['open', 'watching', 'running'].includes(t.status)) return 'gone';
      if (t.mutedUntil && t.mutedUntil > now) return 'muted';
      await emitEvent({ userId: job.userId, type: 'clocked_due', payload: { kind: t.kind, id: t.id, title: t.title }, dedupeKey: `cd:${t.id}:${day}`, delayMs: 0 }, clock);
      return `due:${t.title}`;
    }
    return 'unknown kind';
  });
}

// ── Finding supplies in what the user says ───────────────────────────────────
// After a chat turn, messages that mention buying or running out of something
// are read by a small model call. Like the thread extractor, a candidate is
// kept only if its quote is really in the user's own words.

export const SUPPLY_HINT = /\b(bought|picked up|ordered|restock\w*|re-?order\w*|ran out|run out|running (low|out)|almost out|finished (the|my)|new (tub|bottle|bag)|tub|servings?|scoops?|capsules?|creatine|protein powder|whey|pre-?workout|supplements?|vitamins?|magnesium|omega|fish oil|electrolytes?|collagen)\b/i;

export const SUPPLY_PROMPT = `You read a fitness coaching chat and pick out SUPPLIES: things the client buys and uses up on a schedule (creatine, protein powder, vitamins, electrolytes). Return JSON only:
{"supplies":[{"name":"creatine","containerSize":60,"dailyDose":1,"unit":"servings","purchasedDaysAgo":0,"sourceQuote":"exact words"}],"updates":[{"id":"<existing id>","answer":"plenty|low|out|restocked|stopped","sourceQuote":"exact words"}]}
Rules:
- supplies: only when the client says they bought, opened or started a container. containerSize and dailyDose in the same unit (servings, capsules, grams); leave either out if they did not say it. Never guess a size.
- updates: only for EXISTING SUPPLIES, when the client says how much is left (plenty, low, out), that they bought more (restocked), or that they stopped taking it.
- sourceQuote must be the client's EXACT words, copied. No quote, no entry.
- Food eaten once (a protein bar, a meal) is not a supply. If nothing qualifies return {"supplies":[],"updates":[]}.`;

export interface ExtractedSupply { name: string; containerSize: number | null; dailyDose: number | null; unit: string | null; purchasedDaysAgo: number; sourceQuote: string }
export interface ExtractedUpdate { id: string; answer: SupplyAnswer; sourceQuote: string }

const posNum = (v: unknown, max: number) => { const n = Number(v); return Number.isFinite(n) && n > 0 && n <= max ? n : null; };

/** Pure: parse the extractor's JSON leniently; malformed rows are dropped. */
export function parseSupplyExtraction(raw: string): { supplies: ExtractedSupply[]; updates: ExtractedUpdate[] } {
  let p: any = {};
  try { p = JSON.parse(String(raw).match(/\{[\s\S]*\}/)?.[0] ?? '{}'); } catch { return { supplies: [], updates: [] }; }
  const supplies = (Array.isArray(p?.supplies) ? p.supplies : [])
    .filter((s: any) => s && typeof s.name === 'string' && s.name.trim() && typeof s.sourceQuote === 'string')
    .map((s: any): ExtractedSupply => ({ name: s.name.trim().slice(0, 60), containerSize: posNum(s.containerSize, 5000), dailyDose: posNum(s.dailyDose, 200), unit: typeof s.unit === 'string' ? s.unit.trim().slice(0, 16) : null, purchasedDaysAgo: Math.min(60, Math.max(0, Math.round(Number(s.purchasedDaysAgo) || 0))), sourceQuote: s.sourceQuote.trim() }))
    .slice(0, 5);
  const updates = (Array.isArray(p?.updates) ? p.updates : [])
    .filter((u: any) => u && typeof u.id === 'string' && SUPPLY_ANSWERS.includes(u.answer) && typeof u.sourceQuote === 'string')
    .map((u: any): ExtractedUpdate => ({ id: u.id, answer: u.answer, sourceQuote: u.sourceQuote.trim() }))
    .slice(0, 5);
  return { supplies, updates };
}

export type SupplyExtractFn = (prompt: string, input: string) => Promise<string>;

async function defaultExtract(prompt: string, input: string): Promise<string> {
  const { chatComplete } = await import('../services/chatClient.js');
  const res = await chatComplete({ messages: [{ role: 'system', content: prompt }, { role: 'user', content: input }], max_completion_tokens: 600, response_format: { type: 'json_object' } } as any, { label: 'supply-extract', sensitive: true, timeoutMs: 30_000 });
  return res.choices?.[0]?.message?.content ?? '{}';
}

const throughKey = (userId: string) => `supplies_through:${userId}`;

/** Read the user's new messages for supplies and answers about them. Only the user's own words count. */
export async function extractSupplies(userId: string, opts: { extract?: SupplyExtractFn; now?: Date } = {}): Promise<{ created: number; updated: number; called: boolean }> {
  const now = opts.now ?? new Date();
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, prefsJson: true } });
  if (!u || engineModeFor(u) === 'off') return { created: 0, updated: 0, called: false };
  const { loadStoredMessages, stripAppNotes } = await import('../agent/conversation.js');
  const { quoteInTranscript } = await import('../proactive/threads.js');
  const mark = await prisma.companionState.findUnique({ where: { key: throughKey(userId) } });
  const through: string | null = mark ? (JSON.parse(mark.valueJson).at ?? null) : null;
  const fresh = (await loadStoredMessages(userId)).filter((m) => m.role === 'user' && m.at && (!through || m.at > through));
  if (!fresh.length) return { created: 0, updated: 0, called: false };
  const saveMark = async () => { const valueJson = JSON.stringify({ at: fresh[fresh.length - 1].at }); await prisma.companionState.upsert({ where: { key: throughKey(userId) }, create: { key: throughKey(userId), valueJson }, update: { valueJson } }); };
  const transcript = fresh.map((m) => stripAppNotes(m.text));
  // Most turns have nothing to do with supplies: no model call for them.
  if (!transcript.some((t) => SUPPLY_HINT.test(t))) { await saveMark(); return { created: 0, updated: 0, called: false }; }

  const existing = await prisma.userConsumable.findMany({ where: { userId, status: 'active' }, select: { id: true, name: true } });
  const input = [`EXISTING SUPPLIES:\n${existing.map((c) => `- id=${c.id} ${c.name}`).join('\n') || '(none)'}`, `NEW MESSAGES FROM THE CLIENT:\n${transcript.map((t) => `- ${t.slice(0, 800)}`).join('\n')}`].join('\n\n');
  const { supplies, updates } = parseSupplyExtraction(await (opts.extract ?? defaultExtract)(SUPPLY_PROMPT, input));
  let created = 0, updated = 0;
  for (const s of supplies) {
    if (!quoteInTranscript(s.sourceQuote, transcript)) continue;
    await trackSupply(userId, { name: s.name, containerSize: s.containerSize, dailyDose: s.dailyDose, unit: s.unit, purchasedAt: new Date(now.getTime() - s.purchasedDaysAgo * DAY), sourceQuote: s.sourceQuote }, now);
    created++;
  }
  const mine = new Set(existing.map((c) => c.id));
  for (const up of updates) {
    if (!mine.has(up.id) || !quoteInTranscript(up.sourceQuote, transcript)) continue;
    if (await applySupplyAnswer(userId, up.id, up.answer, now)) updated++;
  }
  await saveMark();
  return { created, updated, called: true };
}

/** Fire-and-forget after a turn. */
export function extractSuppliesLater(userId: string): void {
  if (process.env.NODE_ENV === 'test' || !engineAnywhere()) return;
  setTimeout(() => { void extractSupplies(userId).catch((e) => console.warn('[companion] supply extraction failed:', e?.message ?? e)); }, 2500);
}
