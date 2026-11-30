// Shared per-call machinery for both agent loops: which tools are sent to
// the model (core loaded, the rest behind tool search), how one tool call
// runs (write guard by kind), tool-result payload capping, and how its cards
// are built and capped.

import { CONSENT_GATED, consentRefusal, readConsent } from './consent.js';
import type Anthropic from '@anthropic-ai/sdk';
import { prisma } from '../db.js';
import type { AgentTool, ToolCtx } from './types.js';
import type { Card, CardDraft } from './cards/types.js';
import { withWriteGuard, type ExecutedChange } from './ops.js';
import { saveCard, userTz } from './cards/store.js';
import { todayIn } from './cards/format.js';
import { isUntrustedTool, isImmediateWrite, untrustedEnvelope, WRITE_BLOCKED_RESULT } from './untrusted.js';
import { genuiPureEnabled } from '../services/genui/flag.js';

// ── Tool search ──────────────────────────────────────────────────────────────
let toolSearchDisabled = process.env.AGENT_TOOL_SEARCH === '0';
export function disableToolSearch(reason: string) {
  if (!toolSearchDisabled) console.warn(`[agent] tool search disabled: ${reason}`);
  toolSearchDisabled = true;
}
export function toolSearchActive(tools: AgentTool[]): boolean {
  return !toolSearchDisabled && tools.some((t) => !t.core);
}
export function isToolSearchRejection(err: any): boolean {
  const msg = String(err?.message ?? err?.error?.message ?? '');
  return err?.status === 400 && /defer_loading|tool_search|tool search/i.test(msg);
}

export function toolParams(tools: AgentTool[]): Anthropic.Tool[] {
  // Stable order keeps the cached prompt prefix identical across calls.
  const sorted = [...tools].sort((a, b) => (a.core === b.core ? a.name.localeCompare(b.name) : a.core ? -1 : 1));
  const defs: any[] = sorted.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema }));
  if (!toolSearchActive(tools)) return defs as Anthropic.Tool[];
  for (let i = 0; i < defs.length; i++) if (!sorted[i].core) defs[i].defer_loading = true;
  defs.push({ type: 'tool_search_tool_bm25_20251119', name: 'tool_search_tool_bm25' });
  return defs as Anthropic.Tool[];
}

export interface ResolvedPromotionFlags {
  hasNutritionDraft?: boolean;
  rehabAllowed?: boolean;
  swapAllowed?: boolean;
  genuiAllowed?: boolean;
}

/**
 * Tools loaded for this user's turn only. When `resolved` flags are passed from
 * `loop.ts`, executes in 0 DB queries instead of repeating User/flag lookups.
 */
export async function promoteTools(
  userId: string,
  tools: AgentTool[],
  resolved?: ResolvedPromotionFlags,
): Promise<AgentTool[]> {
  const names = new Set<string>();
  let hasNutritionDraft = resolved?.hasNutritionDraft;
  let rehabAllowed = resolved?.rehabAllowed;
  let swapAllowed = resolved?.swapAllowed;
  let genuiAllowed = resolved?.genuiAllowed;

  if (hasNutritionDraft === undefined) {
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { coachProfile: true } }).catch(() => null);
    let cp: any = {};
    try { cp = u?.coachProfile ? JSON.parse(u.coachProfile) : {}; } catch { cp = {}; }
    hasNutritionDraft = Array.isArray(cp.nutritionDraft?.answered) && cp.nutritionDraft.answered.length > 0;
  }
  if (hasNutritionDraft) {
    names.add('answer_nutrition_questions');
    names.add('start_nutrition_assessment');
  }

  if (rehabAllowed === undefined || swapAllowed === undefined || genuiAllowed === undefined) {
    const [{ rehabOn }, { swapOn }, { genuiOn }] = await Promise.all([
      import('../services/rehab/flag.js'),
      import('../services/swap/flag.js'),
      import('../services/genui/flag.js'),
    ]);
    const [r, s, g] = await Promise.all([
      rehabAllowed === undefined ? rehabOn(userId).catch(() => false) : Promise.resolve(rehabAllowed),
      swapAllowed === undefined ? swapOn(userId).catch(() => false) : Promise.resolve(swapAllowed),
      genuiAllowed === undefined ? genuiOn(userId).catch(() => false) : Promise.resolve(genuiAllowed),
    ]);
    rehabAllowed = r;
    swapAllowed = s;
    genuiAllowed = g;
  }

  if (rehabAllowed) names.add('propose_rehab_program');
  if (swapAllowed) names.add('find_exercise_swaps');
  if (genuiAllowed) names.add('render_ui');
  if (!names.size) return tools;
  return tools.map((t) => (names.has(t.name) && !t.core ? { ...t, core: true } : t));
}

// ── Per-turn context for card builders ──────────────────────────────────────
export async function toolCtx(userId: string): Promise<ToolCtx> {
  const [u, tz] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { unitPreference: true } }).catch(() => null),
    userTz(userId),
  ]);
  return { userId, unit: u?.unitPreference === 'metric' ? 'metric' : 'imperial', tz, today: todayIn(tz) };
}

/** True when a tool call is a pure side-effect-free read safe to run concurrently. */
export function isParallelizableRead(tool: AgentTool | undefined): boolean {
  return Boolean(tool && tool.kind === 'read' && tool.name !== 'delegate_task');
}

export const MAX_TOOL_RESULT_CHARS = 12_000;

/**
 * Bound serialized `tool_result` JSON payloads so oversized read outputs don't
 * inflate input tokens across iterations 2..8 of a multi-step tool loop.
 * Preserves control metadata (`card_shown`, `awaiting_tap`, `changed`, `error`, `moment`).
 */
export function capToolResultJson(modelResult: unknown, maxChars = MAX_TOOL_RESULT_CHARS): string {
  const raw = JSON.stringify(modelResult);
  if (raw.length <= maxChars) return raw;

  const trimValue = (v: unknown, depth: number): unknown => {
    if (typeof v === 'string') return v.length > 900 ? `${v.slice(0, 900)}…` : v;
    if (Array.isArray(v)) {
      const cap = depth === 0 ? 15 : 8;
      const sliced = v.slice(0, cap).map((x) => trimValue(x, depth + 1));
      if (v.length > cap) sliced.push({ _omittedItems: v.length - cap });
      return sliced;
    }
    if (v && typeof v === 'object') {
      if (depth >= 3) return '[nested object truncated]';
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        out[k] = trimValue(val, depth + 1);
      }
      return out;
    }
    return v;
  };

  const trimmed = trimValue(modelResult, 0);
  const trimmedJson = JSON.stringify(
    trimmed && typeof trimmed === 'object' && !Array.isArray(trimmed)
      ? { ...(trimmed as Record<string, unknown>), _truncated: true }
      : { data: trimmed, _truncated: true },
  );
  if (trimmedJson.length <= maxChars) return trimmedJson;

  // Hard fallback: preserve critical control flags + prefix of original payload.
  const preserved: Record<string, unknown> = { _truncated: true };
  if (modelResult && typeof modelResult === 'object' && !Array.isArray(modelResult)) {
    for (const k of ['card_shown', 'awaiting_tap', 'changed', 'undoable', 'error', 'note', 'moment', 'source']) {
      if (k in (modelResult as Record<string, unknown>)) preserved[k] = (modelResult as any)[k];
    }
  }
  const baseLen = JSON.stringify(preserved).length;
  let budget = Math.max(128, Math.floor((maxChars - baseLen - 32) * 0.75));
  let out = JSON.stringify({ ...preserved, preview: `${raw.slice(0, budget)}…` });
  while (out.length > maxChars && budget > 32) {
    budget = Math.floor(budget * 0.7);
    out = JSON.stringify({ ...preserved, preview: `${raw.slice(0, budget)}…` });
  }
  return out;
}

// ── One tool call ────────────────────────────────────────────────────────────
export interface ToolCallOutcome {
  /** What goes back to the model as the tool_result. */
  modelResult: unknown;
  /** Raw result (for legacy card + proposal handling). */
  raw: unknown;
  cards: Card[];
  change?: ExecutedChange;
  /** The result carried third-party / external text (untrusted.ts). */
  untrusted?: boolean;
  /** The call was refused by the untrusted-text write downgrade. */
  blocked?: boolean;
}

export async function runToolCall(
  tool: AgentTool,
  input: Record<string, unknown>,
  userId: string,
  ctx: ToolCtx,
  opts: { buildCards: boolean; blockWrites?: boolean },
): Promise<ToolCallOutcome> {
  const kind = tool.kind ?? 'log';
  // Untrusted text was read earlier in this turn and the user didn't ask for a
  // write: immediate writes are refused (proposals / drafts still work).
  if (opts.blockWrites && isImmediateWrite(kind)) {
    console.warn(`[agent] write blocked after untrusted read user=${userId.slice(0, 8)} tool=${tool.name}`);
    return { modelResult: WRITE_BLOCKED_RESULT, raw: null, cards: [], change: undefined, blocked: true };
  }
  const gate = kind === 'read' ? CONSENT_GATED[tool.name] : undefined;
  if (gate && !(await readConsent(userId))[gate]) {
    return { modelResult: consentRefusal(gate), raw: null, cards: [], change: undefined };
  }
  const writes = kind === 'log' || kind === 'set' ? 'allow' : 'deny';
  const raw: any = await withWriteGuard(writes, tool.name, () => tool.execute(input, userId));
  const change: ExecutedChange | undefined = raw && typeof raw === 'object' ? raw._change : undefined;

  const pureGenui = (opts as any).pureGenui ?? genuiPureEnabled();
  const cards: Card[] = [];
  if (opts.buildCards && tool.card && (!pureGenui || tool.name === 'render_ui')) {
    try {
      const built = await tool.card(input, raw, ctx);
      const drafts: CardDraft[] = !built ? [] : Array.isArray(built) ? built : [built];
      // A log that earned a progress moment (PR, protein goal, cut) gets its Moment card under the tool's own.
      const moment = (change?.result as any)?.moment;
      if (moment?.id && drafts.length && !drafts.some((d) => d.moment)) drafts.push((await import('./toolkits/workouts.js')).momentCard(moment));
      for (let i = 0; i < drafts.length; i++) {
        const d = drafts[i];
        if (!d.fn) d.fn = tool.fn ?? tool.name;
        cards.push(await saveCard(userId, d, i === 0 && change ? { change } : {}));
      }
    } catch (err: any) {
      console.error(`[agent] card build failed for ${tool.name}:`, err?.message ?? err);
    }
  }

  // The model sees the result without server internals, plus what changed.
  let modelResult: unknown = raw;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const { _change } = raw as any;
    const rest = Object.fromEntries(Object.entries(raw as any).filter(([k]) => !k.startsWith('_') && k !== 'updatedProgram' && k !== 'proposedWeek' && k !== 'program'));
    modelResult = {
      ...rest,
      ...(_change ? { changed: _change.summary, undoable: _change.reversible } : {}),
      ...(!('moment' in (rest as any)) && _change?.result?.moment?.id ? { moment: { title: _change.result.moment.title, praise: _change.result.moment.praise, why: _change.result.moment.why, shareCardShown: true } } : {}),
      ...(cards.length ? { card_shown: cards.map((c) => c.meta?.label ?? c.pattern).join('; '), awaiting_tap: cards.some((c) => ['proposal', 'draft', 'confirm'].includes(c.pattern)) } : {}),
    };
  }
  const untrusted = isUntrustedTool(tool.name, tool.untrusted);
  if (untrusted) {
    const m: any = modelResult;
    const meta = m && typeof m === 'object' && !Array.isArray(m) && 'card_shown' in m ? { card_shown: m.card_shown, awaiting_tap: m.awaiting_tap } : {};
    const inner = m && typeof m === 'object' && !Array.isArray(m) ? Object.fromEntries(Object.entries(m).filter(([k]) => k !== 'card_shown' && k !== 'awaiting_tap')) : m;
    modelResult = { ...untrustedEnvelope(inner, tool.name), ...meta };
  }
  return { modelResult, raw, cards, change, untrusted };
}

const SCHEDULE_PROPOSAL_FNS = new Set(['SCH-02', 'SCH-03', 'PRG-05', 'PRG-06', 'PRG-08', 'PRG-10', 'PRG-11', 'PRG-15']);
const REDUNDANT_READ_FNS = new Set(['SCH-01', 'PRG-01']);

/**
 * Pure: remove same-turn superseded cards (never show "Replaced by a newer card"
 * inside the same turn) and suppress redundant read-only schedule/program glance
 * cards when the same turn already produced an actionable schedule/program proposal.
 */
export function cleanTurnCards(cards: Card[]): Card[] {
  // If multiple cards in the same turn share an entity (or fn for SCH-02), keep only the last one.
  const lastByFn = new Map<string, number>();
  cards.forEach((c, idx) => {
    if (c.fn === 'SCH-02') lastByFn.set(c.fn, idx);
  });
  let filtered = cards.filter((c, idx) => {
    if (c.state?.status === 'replaced') return false;
    if (c.fn === 'SCH-02' && lastByFn.get('SCH-02') !== idx) return false;
    return true;
  });
  const hasScheduleProposal = filtered.some((c) => SCHEDULE_PROPOSAL_FNS.has(c.fn) && c.pattern === 'proposal');
  if (hasScheduleProposal) {
    filtered = filtered.filter((c) => !(REDUNDANT_READ_FNS.has(c.fn) && c.pattern === 'glance'));
  }
  return filtered;
}

/**
 * At most 3 cards per reply, in execution order (design §2). Beyond that,
 * one summary card lists the rest as collapsed rows.
 */
export async function capCards(userId: string, rawCards: Card[]): Promise<Card[]> {
  const cards = cleanTurnCards(rawCards);
  if (cards.length <= 3) return cards;
  const needsTap = (c: Card) => ['proposal', 'draft', 'confirm', 'ask', 'flow', 'capture'].includes(c.pattern) && (c.state?.status ?? 'live') === 'live';
  const keep = new Set<Card>();
  for (const c of cards) if (needsTap(c) && keep.size < 3) keep.add(c);
  for (const c of cards) if (keep.size < 2 && !keep.has(c)) keep.add(c);
  const rest = cards.filter((c) => !keep.has(c));
  if (!rest.length) return cards.filter((c) => keep.has(c));
  const summary = await saveCard(userId, {
    fn: 'SUMMARY',
    pattern: 'glance',
    rule: 'show',
    meta: { label: `${rest.length} more ${rest.length === 1 ? 'change' : 'changes'}` },
    rows: rest.map((c) => ({ key: c.meta?.label ?? c.fn, value: c.change ? `${c.change.from} → ${c.change.to}` : c.state?.line ?? '' })),
  });
  return [...cards.filter((c) => keep.has(c)), summary];
}
