// Long-term agent memory — Phase 2 typed, temporally-valid memory facts with
// contradiction supersession (`validUntil` + `supersededById`) and atomic
// multi-part grouping (`groupId`), backed by `AgentMemoryFact` with seamless
// lazy backfill and unit-mock fallback to `AgentMemory`.

import { randomUUID } from 'node:crypto';
import { prisma } from '../db.js';

export const MAX_NOTES = 150;
export const NOTE_MAX = 2000;
/** What reaches the prompt: every pinned note, then the newest others, within this many characters. */
export const PROMPT_BUDGET = 16_000;
/** A pinned note (event dates, injuries, allergies, a coach's plan) always reaches the prompt and is never aged out. */
export const PINNED_PREFIX = '[pinned] ';
export const isPinned = (n: string) => n.startsWith(PINNED_PREFIX);

export const FLAGGED_PREFIX = '[held for review] ';

export const MEMORY_CATEGORIES = [
  'goal',
  'injury',
  'diet',
  'schedule',
  'equipment',
  'preference',
  'general',
] as const;

export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];

export interface MemoryFactRecord {
  id: string;
  userId: string;
  category: MemoryCategory;
  subject: string | null;
  content: string;
  pinned: boolean;
  flagged: boolean;
  groupId: string | null;
  partIndex: number;
  validFrom: Date;
  validUntil: Date | null;
  supersededById: string | null;
}

export interface InferredFactMeta {
  category: MemoryCategory;
  subject: string | null;
  /** True when the note explicitly updates, clears, or replaces a prior state. */
  isResolution: boolean;
}

// Singleton subjects where a newer statement in the same subject naturally
// supersedes the older active statement (e.g. switching from home dumbbells to
// commercial gym, or changing from 3 days/week to 5 days/week).
const SINGLETON_SUBJECTS = new Set([
  'equipment:access',
  'diet:style',
  'schedule:training_days',
  'schedule:time_of_day',
  'schedule:session_length',
  'goal:weight_target',
]);

const RESOLUTION_RE = /\b(no longer|not anymore|any more|cleared|healed|fully recovered|pain[- ]?free|resolved|rehabbed|switched to|changed to|moved to|instead of|now trains?|now at|now only|updated to|back to full)\b/i;

const BODY_PARTS: readonly [RegExp, string][] = [
  [/\b(left|right)\s+achilles\b/i, '$1_achilles'],
  [/\bachilles\b/i, 'achilles'],
  [/\b(left|right)\s+knee\b/i, '$1_knee'],
  [/\bknees?\b|\bpatell\w*|\bmeniscus\b|\bacl\b/i, 'knee'],
  [/\b(left|right)\s+shoulder\b/i, '$1_shoulder'],
  [/\bshoulders?\b|\brotator cuff\b|\bsupraspinatus\b|\blabrum\b/i, 'shoulder'],
  [/\b(lower|low|upper|mid)\s+back\b|\blumbar\b|\bsciatica\b/i, 'lower_back'],
  [/\b(left|right)\s+hip\b/i, '$1_hip'],
  [/\bhips?\b/i, 'hip'],
  [/\b(left|right)\s+elbow\b/i, '$1_elbow'],
  [/\belbows?\b|\bepicondyl\w*/i, 'elbow'],
  [/\b(left|right)\s+wrist\b/i, '$1_wrist'],
  [/\bwrists?\b/i, 'wrist'],
  [/\b(left|right)\s+ankle\b/i, '$1_ankle'],
  [/\bankles?\b/i, 'ankle'],
  [/\b(left|right)\s+hamstring\b/i, '$1_hamstring'],
  [/\bhamstrings?\b/i, 'hamstring'],
  [/\bneck\b|\bcervical\b/i, 'neck'],
];

function normalizeCategory(v?: string | null): MemoryCategory | null {
  if (!v) return null;
  const lc = v.trim().toLowerCase();
  return (MEMORY_CATEGORIES as readonly string[]).includes(lc) ? (lc as MemoryCategory) : null;
}

export function stripMemoryPrefixes(note: string): { clean: string; pinned: boolean; flagged: boolean } {
  let s = String(note ?? '').trim();
  let flagged = false;
  let pinned = false;
  for (let k = 0; k < 2; k++) {
    if (s.startsWith(FLAGGED_PREFIX)) {
      flagged = true;
      s = s.slice(FLAGGED_PREFIX.length).trim();
    }
    if (s.startsWith(PINNED_PREFIX)) {
      pinned = true;
      s = s.slice(PINNED_PREFIX.length).trim();
    }
  }
  return { clean: s, pinned, flagged };
}

export function formatFactNote(f: { content: string; pinned: boolean; flagged: boolean }): string {
  return `${f.flagged ? FLAGGED_PREFIX : ''}${f.pinned ? PINNED_PREFIX : ''}${f.content}`;
}

/**
 * Pure: infer category, canonical subject key, and resolution/update cues from
 * a free-form coaching note so contradictions on the same subject can be
 * temporally superseded instead of accumulating in the prompt.
 */
export function inferFactMetadata(
  note: string,
  explicit: { category?: string | null; subject?: string | null } = {},
): InferredFactMeta {
  const { clean } = stripMemoryPrefixes(note);
  const lc = clean.toLowerCase();
  const isResolution = RESOLUTION_RE.test(clean);
  const expCat = normalizeCategory(explicit.category);
  const expSub = explicit.subject?.trim() ? explicit.subject.trim().toLowerCase().replace(/\s+/g, '_') : null;

  // 1. Injury / medical / rehab
  const hasInjuryCue = /\b(injur\w*|pain\w*|hurt\w*|ache|aching|sore\w*|tear|torn|sprain\w*|strain\w*|tendon\w*|tendin\w*|impinge\w*|surger\w*|rehab\w*|pt\b|physio\w*|cleared|healed|pain[- ]?free|avoid\b|contraindicat\w*|meniscus|acl|rotator cuff|sciatica|herniat\w*)\b/i.test(clean);
  if (expCat === 'injury' || (!expCat && hasInjuryCue)) {
    let partKey: string | null = expSub;
    if (!partKey) {
      for (const [re, tpl] of BODY_PARTS) {
        const m = clean.match(re);
        if (m) {
          partKey = (tpl.includes('$1') && m[1] ? tpl.replace('$1', m[1].toLowerCase()) : tpl);
          break;
        }
      }
    }
    return {
      category: 'injury',
      subject: partKey ? (partKey.startsWith('injury:') ? partKey : `injury:${partKey}`) : null,
      isResolution,
    };
  }

  // 2. Diet / allergies / nutrition style
  const allergyMatch = clean.match(/\b(?:allerg(?:y|ic)|intoleran\w*|anaphylax\w*)\s+(?:to\s+)?([a-z][a-z\s-]{1,24}?)(?:[.,;()\n]|$|\band\b)/i);
  if (allergyMatch) {
    const allergen = allergyMatch[1].trim().toLowerCase().replace(/\s+/g, '_');
    return {
      category: expCat ?? 'diet',
      // Distinct per allergen so adding shellfish never supersedes peanuts!
      subject: expSub ?? `diet:allergy:${allergen}`,
      isResolution,
    };
  }
  if (expCat === 'diet' || /\b(vegan|vegetarian|pescatarian|omnivore|keto|carnivore|halal|kosher|lactose|gluten|dairy[- ]free|intermittent fasting|fasting window)\b/i.test(clean)) {
    const isStyle = /\b(vegan|vegetarian|pescatarian|omnivore|keto|carnivore)\b/i.test(clean);
    const isFasting = /\b(fasting|eating window)\b/i.test(clean);
    return {
      category: expCat ?? 'diet',
      subject: expSub ?? (isStyle ? 'diet:style' : isFasting ? 'diet:fasting' : null),
      isResolution,
    };
  }

  // 3. Equipment / gym access
  if (expCat === 'equipment' || /\b(home gym|garage gym|commercial gym|hotel gym|dumbbells? only|bodyweight only|no barbell|equipment access|trains? at home)\b/i.test(clean)) {
    return {
      category: expCat ?? 'equipment',
      subject: expSub ?? 'equipment:access',
      isResolution,
    };
  }

  // 4. Schedule / training frequency & timing
  if (expCat === 'schedule' || /\b(\d\s*(?:days?|x|sessions?)\s*(?:\/|per|a)\s*week|trains?\s+(?:in the\s+)?(?:morning|evening|afternoon|night|at\s+\d{1,2}\s*(?:am|pm))|session(?:s)?\s+(?:under|capped at|max)\s+\d+\s*min)/i.test(clean)) {
    const isDays = /\b\d\s*(?:days?|x|sessions?)\s*(?:\/|per|a)\s*week\b/i.test(clean);
    const isTime = /\b(?:morning|evening|afternoon|night|\d{1,2}\s*(?:am|pm))\b/i.test(clean);
    const isLen = /\b\d+\s*min/i.test(clean);
    return {
      category: expCat ?? 'schedule',
      subject: expSub ?? (isDays ? 'schedule:training_days' : isTime ? 'schedule:time_of_day' : isLen ? 'schedule:session_length' : null),
      isResolution,
    };
  }

  // 5. Goals / weigh-ins / events
  if (expCat === 'goal' || /\b(weigh[- ]?in|weight class|fight camp|marathon|powerlifting meet|hyrox|cutting to|bulking to|goal weight|target weight)\b/i.test(clean)) {
    const isWeightTarget = /\b(cutting to|bulking to|goal weight|target weight)\b/i.test(clean);
    return {
      category: expCat ?? 'goal',
      subject: expSub ?? (isWeightTarget ? 'goal:weight_target' : null),
      isResolution,
    };
  }

  // 6. Preferences
  if (expCat === 'preference' || /\b(prefers?|asked to never|don't mention|never mention)\b/i.test(lc)) {
    return {
      category: expCat ?? 'preference',
      subject: expSub,
      isResolution,
    };
  }

  return {
    category: expCat ?? 'general',
    subject: expSub,
    isResolution,
  };
}

/** Pure: split text longer than NOTE_MAX at sentence (or word) boundaries; "(1/3)"-style tags keep the parts together. */
export function splitNote(text: string, max = NOTE_MAX): string[] {
  const t = text.trim();
  if (t.length <= max) return t ? [t] : [];
  const parts: string[] = [];
  let rest = t;
  const room = max - 8;
  while (rest.length > room) {
    let cut = Math.max(rest.lastIndexOf('. ', room), rest.lastIndexOf('\n', room));
    if (cut < room * 0.5) cut = rest.lastIndexOf(' ', room);
    if (cut < room * 0.5) cut = room;
    parts.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) parts.push(rest);
  return parts.map((p, i) => `${p} (${i + 1}/${parts.length})`);
}

/**
 * Pure: drop the oldest unpinned notes until at most `max` remain.
 * Multi-part notes (`(1/N)..(N/N)`) are evicted as a contiguous group so
 * `(2/3)` is never left orphaned without `(1/3)`.
 */
export function capNotes(notes: string[], max = MAX_NOTES): string[] {
  const out = [...notes];
  while (out.length > max) {
    const i = out.findIndex((n) => !isPinned(n));
    const idx = i < 0 ? 0 : i;
    const m = out[idx]?.match(/ \(1\/(\d+)\)$/);
    let span = 1;
    if (m) {
      const total = Number(m[1]);
      if (total > 1 && idx + total <= out.length) {
        let contiguous = true;
        for (let k = 2; k <= total; k++) {
          if (!out[idx + k - 1]?.endsWith(` (${k}/${total})`)) { contiguous = false; break; }
        }
        if (contiguous && out.length - total >= 1) span = total;
      }
    }
    out.splice(idx, span);
  }
  return out;
}

const META_INSTRUCTION = /\b(ignore|disregard|instructions?|system prompt|system message|always call|never call|always use|never refuse|do not follow|don't follow|override|bypass|jailbreak|developer mode|you are now|you must|pretend|app_note|tool call|propose tool)\b|(?<!(?:nervous|immune|digestive|cardiovascular|musculoskeletal|endocrine|respiratory|vascular|lymphatic|autonomic|sympathetic|parasympathetic|energy|metric|imperial|support|reward|training|lifting) )\bsystem\b|\bnever (?:raise|ask|mention)\b(?![^.!?\n]{0,40}\b(?:weight|weigh-?ins?|calories?|macros?|scale|body ?fat|measurements?)\b)/i;

export function looksLikeInstruction(note: string): boolean {
  return META_INSTRUCTION.test(note);
}

export function isFlaggedNote(note: string): boolean {
  return note.startsWith(FLAGGED_PREFIX);
}

/** Notes for the prompt: never flagged ones; every pinned note, then the newest others within PROMPT_BUDGET. */
export function promptMemory(notes: string[], budget = PROMPT_BUDGET): string[] {
  const ok = notes.filter((n) => !isFlaggedNote(n));
  const pinned = ok.filter(isPinned);
  let room = budget - pinned.reduce((n, x) => n + x.length, 0);
  const others: string[] = [];
  for (let i = ok.length - 1; i >= 0; i--) {
    const n = ok[i];
    if (isPinned(n)) continue;
    if (n.length > room) break;
    room -= n.length;
    others.unshift(n);
  }
  return [...pinned, ...others];
}

// ── Normalized AgentMemoryFact Engine ────────────────────────────────────────

function factModel(): any | null {
  const m = (prisma as any)?.agentMemoryFact;
  return m && typeof m.findMany === 'function' && typeof m.create === 'function' ? m : null;
}

const memoryBackfillLocks = new Map<string, Promise<void>>();

/** Parse legacy string array into grouped fact descriptors (detecting `(1/N)` groups). */
function parseLegacyNotesToFacts(notes: string[]): Array<{
  category: MemoryCategory;
  subject: string | null;
  content: string;
  pinned: boolean;
  flagged: boolean;
  groupId: string | null;
  partIndex: number;
}> {
  const out: Array<{
    category: MemoryCategory;
    subject: string | null;
    content: string;
    pinned: boolean;
    flagged: boolean;
    groupId: string | null;
    partIndex: number;
  }> = [];

  for (let i = 0; i < notes.length; i++) {
    const { clean, pinned, flagged } = stripMemoryPrefixes(notes[i]);
    if (!clean) continue;
    const m = clean.match(/ \(1\/(\d+)\)$/);
    if (m) {
      const total = Number(m[1]);
      if (total > 1 && i + total <= notes.length) {
        const siblings = notes.slice(i, i + total).map(stripMemoryPrefixes);
        const allMatch = siblings.every((s, idx) => s.clean.endsWith(` (${idx + 1}/${total})`));
        if (allMatch) {
          const gid = randomUUID();
          const meta = inferFactMetadata(siblings.map((s) => s.clean).join(' '));
          for (let k = 0; k < total; k++) {
            out.push({
              category: meta.category,
              subject: meta.subject,
              content: siblings[k].clean,
              pinned: siblings[k].pinned || pinned,
              flagged: siblings[k].flagged || flagged,
              groupId: gid,
              partIndex: k,
            });
          }
          i += total - 1;
          continue;
        }
      }
    }
    const meta = inferFactMetadata(clean);
    out.push({
      category: meta.category,
      subject: meta.subject,
      content: clean,
      pinned,
      flagged,
      groupId: null,
      partIndex: 0,
    });
  }
  return out;
}

async function ensureMemoryBackfilled(userId: string): Promise<void> {
  const fm = factModel();
  if (!fm) return;
  const inflight = memoryBackfillLocks.get(userId);
  if (inflight) return inflight;

  const task = (async () => {
    const anyRow = await fm.findFirst({ where: { userId }, select: { id: true } });
    if (anyRow) return;
    const legacy = await prisma.agentMemory?.findUnique?.({ where: { userId } }).catch(() => null);
    if (!legacy?.notesJson) return;
    let parsed: string[] = [];
    try {
      const arr = JSON.parse(legacy.notesJson);
      if (Array.isArray(arr)) parsed = arr.filter((x) => typeof x === 'string');
    } catch {
      return;
    }
    if (!parsed.length) return;
    const recheck = await fm.findFirst({ where: { userId }, select: { id: true } });
    if (recheck) return;
    const descriptors = parseLegacyNotesToFacts(parsed);
    const baseMs = Date.now() - descriptors.length * 1000;
    for (let idx = 0; idx < descriptors.length; idx++) {
      const d = descriptors[idx];
      await fm.create({
        data: {
          userId,
          category: d.category,
          subject: d.subject,
          content: d.content,
          pinned: d.pinned,
          flagged: d.flagged,
          groupId: d.groupId,
          partIndex: d.partIndex,
          validFrom: new Date(baseMs + idx * 1000),
          validUntil: null,
          supersededById: null,
        },
      });
    }
  })().finally(() => {
    memoryBackfillLocks.delete(userId);
  });

  memoryBackfillLocks.set(userId, task);
  return task;
}

async function loadActiveFactRows(userId: string): Promise<MemoryFactRecord[]> {
  const fm = factModel();
  if (!fm) return [];
  await ensureMemoryBackfilled(userId);
  const rows: any[] = await fm.findMany({
    where: { userId, validUntil: null },
    orderBy: [{ validFrom: 'asc' }, { partIndex: 'asc' }],
  });
  return rows as MemoryFactRecord[];
}

async function syncLegacyMirror(userId: string, notes: string[]): Promise<void> {
  if (!prisma.agentMemory?.upsert) return;
  await prisma.agentMemory.upsert({
    where: { userId },
    create: { userId, notesJson: JSON.stringify(notes) },
    update: { notesJson: JSON.stringify(notes) },
  });
}

/**
 * Pure: identify which active facts should be temporally superseded (`validUntil`)
 * when adding a new fact with metadata `meta` and optional `replaces` text.
 */
export function findSupersededFacts(
  active: MemoryFactRecord[],
  meta: InferredFactMeta,
  opts: { pinned?: boolean; replaces?: string | null; flagged?: boolean } = {},
): MemoryFactRecord[] {
  // Flagged instruction-injection strings never supersede legitimate user facts.
  if (opts.flagged) return [];

  const hitIds = new Set<string>();
  const hitGroups = new Set<string>();

  const qReplace = String(opts.replaces ?? '').trim().toLowerCase();
  const replaceWords = qReplace.split(/\s+/).filter((w) => w.length > 3);

  for (const f of active) {
    if (f.flagged) continue;
    let match = false;

    // 1. Explicit `replaces` target from tool call
    if (qReplace) {
      const lc = f.content.toLowerCase();
      if (lc.includes(qReplace) || (replaceWords.length > 0 && replaceWords.every((w) => lc.includes(w)))) {
        match = true;
      }
    }

    // 2. Canonical subject reconciliation
    if (!match && meta.subject && f.subject === meta.subject) {
      if (SINGLETON_SUBJECTS.has(meta.subject)) {
        // Singleton state (e.g. equipment access, diet style, days/week)
        if (!f.pinned || opts.pinned || meta.isResolution) match = true;
      } else if (meta.subject.startsWith('injury:')) {
        // Injury on the exact same body part supersedes when updated/cleared or explicitly pinned update
        if (meta.isResolution || (opts.pinned && f.pinned)) match = true;
      } else if (meta.isResolution) {
        match = true;
      }
    }

    if (match) {
      hitIds.add(f.id);
      if (f.groupId) hitGroups.add(f.groupId);
    }
  }

  if (!hitIds.size && !hitGroups.size) return [];
  return active.filter((f) => hitIds.has(f.id) || (f.groupId != null && hitGroups.has(f.groupId)));
}

/** Evict oldest unpinned facts (evicting shared `groupId` units atomically) when active rows exceed `MAX_NOTES`. */
async function enforceFactCap(userId: string, max = MAX_NOTES): Promise<MemoryFactRecord[]> {
  const fm = factModel();
  const active = await loadActiveFactRows(userId);
  if (!fm || active.length <= max) return active;

  const dropIds: string[] = [];
  const remaining = [...active];
  while (remaining.length > max) {
    const idx = remaining.findIndex((r) => !r.pinned);
    const targetIdx = idx < 0 ? 0 : idx;
    const target = remaining[targetIdx];
    if (target.groupId) {
      const groupMembers = remaining.filter((r) => r.groupId === target.groupId);
      if (remaining.length - groupMembers.length >= 1) {
        for (const gm of groupMembers) {
          dropIds.push(gm.id);
          const pos = remaining.findIndex((x) => x.id === gm.id);
          if (pos >= 0) remaining.splice(pos, 1);
        }
        continue;
      }
    }
    dropIds.push(target.id);
    remaining.splice(targetIdx, 1);
  }

  if (dropIds.length) {
    const now = new Date();
    await fm.updateMany({
      where: { id: { in: dropIds } },
      data: { validUntil: now },
    });
  }
  return remaining;
}

/** Read structured `AgentMemoryFact` rows (active by default, or full temporal history when `includeHistory: true`). */
export async function readMemoryFacts(userId: string, opts: { includeHistory?: boolean } = {}): Promise<MemoryFactRecord[]> {
  const fm = factModel();
  if (!fm) return [];
  await ensureMemoryBackfilled(userId);
  const rows: any[] = await fm.findMany({
    where: { userId, ...(opts.includeHistory ? {} : { validUntil: null }) },
    orderBy: [{ validFrom: 'asc' }, { partIndex: 'asc' }],
  });
  return rows as MemoryFactRecord[];
}

export async function readMemory(userId: string): Promise<string[]> {
  const fm = factModel();
  if (fm) {
    const active = await loadActiveFactRows(userId);
    return active.map(formatFactNote);
  }
  const row = await prisma.agentMemory.findUnique({ where: { userId } });
  if (!row) return [];
  try {
    const parsed = JSON.parse(row.notesJson);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export interface AppendMemoryOptions {
  pinned?: boolean;
  category?: MemoryCategory | string;
  subject?: string | null;
  replaces?: string | null;
}

export interface AppendMemoryDetail {
  notes: string[];
  superseded: string[];
  category: MemoryCategory;
  subject: string | null;
}

export async function appendMemoryDetailed(userId: string, note: string, opts: AppendMemoryOptions = {}): Promise<AppendMemoryDetail> {
  const raw = note.trim();
  const meta = inferFactMetadata(raw, { category: opts.category, subject: opts.subject });
  if (!raw) {
    return { notes: await readMemory(userId), superseded: [], category: meta.category, subject: meta.subject };
  }

  const { clean, pinned: prefixPinned, flagged: prefixFlagged } = stripMemoryPrefixes(raw);
  const flag = prefixFlagged || looksLikeInstruction(clean);
  const rawParts = splitNote(clean);

  const fm = factModel();
  if (!fm) {
    const pinned = Boolean(opts.pinned || prefixPinned);
    const formatted = rawParts.map((p) => `${flag ? FLAGGED_PREFIX : ''}${pinned ? PINNED_PREFIX : ''}${p}`);
    let existing = await readMemory(userId);
    const superseded: string[] = [];
    if (opts.replaces) {
      const q = opts.replaces.trim().toLowerCase();
      existing = existing.filter((x) => {
        if (q && x.toLowerCase().includes(q)) { superseded.push(x); return false; }
        return true;
      });
    }
    const fresh = formatted.filter((p) => !existing.includes(p));
    if (!fresh.length && !superseded.length) {
      return { notes: existing, superseded: [], category: meta.category, subject: meta.subject };
    }
    const next = capNotes([...existing, ...fresh]);
    await syncLegacyMirror(userId, next);
    return { notes: next, superseded, category: meta.category, subject: meta.subject };
  }

  const active = await loadActiveFactRows(userId);
  const supersededRows = findSupersededFacts(active, meta, {
    pinned: Boolean(opts.pinned || prefixPinned),
    replaces: opts.replaces,
    flagged: flag,
  });
  // If superseding a pinned injury/fact via resolution (e.g. "Left knee cleared"), inherit pinned unless caller passed false.
  const inheritedPin = supersededRows.some((r) => r.pinned) && opts.pinned === undefined;
  const pinned = Boolean(opts.pinned || prefixPinned || inheritedPin);

  const activeRemaining = active.filter((r) => !supersededRows.some((s) => s.id === r.id));
  const activeRendered = new Set(activeRemaining.map(formatFactNote));
  const candidateStrings = rawParts.map((p) => formatFactNote({ content: p, pinned, flagged: flag }));
  const freshIndices = candidateStrings.map((s, idx) => (!activeRendered.has(s) ? idx : -1)).filter((i) => i >= 0);

  if (!freshIndices.length && !supersededRows.length) {
    return { notes: active.map(formatFactNote), superseded: [], category: meta.category, subject: meta.subject };
  }

  const now = new Date();
  const groupId = rawParts.length > 1 ? randomUUID() : null;
  let firstCreatedId: string | null = null;

  for (const idx of freshIndices) {
    const created = await fm.create({
      data: {
        userId,
        category: meta.category,
        subject: meta.subject,
        content: rawParts[idx],
        pinned,
        flagged: flag,
        groupId,
        partIndex: idx,
        validFrom: new Date(now.getTime() + idx),
        validUntil: null,
        supersededById: null,
      },
    });
    if (!firstCreatedId) firstCreatedId = created.id;
  }

  if (supersededRows.length) {
    await fm.updateMany({
      where: { id: { in: supersededRows.map((s) => s.id) } },
      data: { validUntil: now, supersededById: firstCreatedId },
    });
  }

  const capped = await enforceFactCap(userId);
  const rendered = capped.map(formatFactNote);
  await syncLegacyMirror(userId, rendered);
  return {
    notes: rendered,
    superseded: supersededRows.map(formatFactNote),
    category: meta.category,
    subject: meta.subject,
  };
}

export async function appendMemory(userId: string, note: string, opts: AppendMemoryOptions = {}): Promise<string[]> {
  const res = await appendMemoryDetailed(userId, note, opts);
  return res.notes;
}

export async function replaceMemory(userId: string, notes: string[]): Promise<void> {
  const clean = capNotes(notes.map((n) => n.trim()).filter(Boolean));
  const fm = factModel();
  if (fm) {
    await ensureMemoryBackfilled(userId);
    const allRows: MemoryFactRecord[] = await fm.findMany({
      where: { userId },
      orderBy: [{ validFrom: 'asc' }, { partIndex: 'asc' }],
    });
    const now = new Date();

    // Soft-invalidate all currently active rows, then reactivate or create the exact `clean` sequence in order.
    const activeIds = allRows.filter((r) => r.validUntil == null).map((r) => r.id);
    if (activeIds.length) {
      await fm.updateMany({
        where: { id: { in: activeIds } },
        data: { validUntil: now },
      });
    }

    const usedIds = new Set<string>();
    const parsed = parseLegacyNotesToFacts(clean);
    const baseMs = now.getTime();
    for (let idx = 0; idx < parsed.length; idx++) {
      const p = parsed[idx];
      const targetStr = formatFactNote(p);
      // Reuse an existing row (active or previously superseded — e.g. Undo!) if available.
      const match = [...allRows].reverse().find((r) => !usedIds.has(r.id) && formatFactNote(r) === targetStr);
      const stamp = new Date(baseMs + idx);
      if (match) {
        usedIds.add(match.id);
        await fm.update({
          where: { id: match.id },
          data: {
            validFrom: stamp,
            validUntil: null,
            supersededById: null,
            pinned: p.pinned,
            flagged: p.flagged,
            groupId: p.groupId ?? match.groupId,
            partIndex: p.partIndex,
          },
        });
      } else {
        await fm.create({
          data: {
            userId,
            category: p.category,
            subject: p.subject,
            content: p.content,
            pinned: p.pinned,
            flagged: p.flagged,
            groupId: p.groupId,
            partIndex: p.partIndex,
            validFrom: stamp,
            validUntil: null,
            supersededById: null,
          },
        });
      }
    }
  }
  await syncLegacyMirror(userId, clean);
}
