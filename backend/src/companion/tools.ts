// What a proactive run may call. Three groups:
//
//   1. Trusted reads from the chat agent's registry, by explicit allowlist.
//      Nothing that returns other people's words or web text (the social
//      reads, search_web, query_research, read_articles, delegate_task) and
//      nothing that writes, proposes or shows a card. A background run has no
//      user in the loop to notice an injected instruction, so untrusted text
//      never enters it.
//   2. World primitives owned by the engine: joined food options, place
//      search, travel time, calendar windows. Results carry recordIds.
//   3. Two terminal tools. Every run ends with exactly one of them:
//      stay_silent, or propose_nudge (a template with typed slots, never
//      free text with numbers in it).
//
// ToolExecutor is the seam: live tools, fixtures in tests, or a recorded tape
// in replay.

import type Anthropic from '@anthropic-ai/sdk';
import { prisma } from '../db.js';
import { isUntrustedTool, UNTRUSTED_NOTICE } from '../agent/untrusted.js';
import { SOURCE_LEAK } from './slots.js';
import type { AgentTool } from '../agent/types.js';
import { findOptions, searchPlaces, travelBetween } from './options.js';
import { placesProvider, type PlacesProvider } from './places/provider.js';
import { readCompanionConsent } from './consent.js';
import { localLabel } from './time.js';
import { SLOT_FORMATS, type SlotRef, type Template } from './slots.js';
import type { TapeEntry } from './ledger.js';

/** Registry reads a proactive run may use. Adding one is a reviewed change: it must be a read of the user's own data. */
export const TRUSTED_READS: readonly string[] = [
  'read_today', 'read_nutrition_today', 'read_nutrition_history', 'read_nutrition_plan', 'read_nutrition_profile',
  'read_recent_workouts', 'read_program', 'read_schedule_week', 'read_exercise_history', 'read_lift_progress', 'read_prs', 'read_streaks',
  'read_recovery', 'read_watch_trends', 'read_wellness', 'read_body_weight_trend', 'read_micro_status', 'read_saved_foods',
  'read_memory', 'read_preferences', 'read_adaptation',
];

export const WORLD_TOOLS = ['find_options', 'search_places', 'get_travel_time', 'get_calendar_windows'] as const;
export const TERMINAL_TOOLS = ['stay_silent', 'propose_nudge'] as const;

export interface ToolDeps { userId: string; now: Date; tz: string; unit: 'metric' | 'imperial'; provider?: PlacesProvider }
export type ToolExecutor = (name: string, input: Record<string, unknown>, deps: ToolDeps) => Promise<unknown>;

const obj = (properties: Record<string, unknown>, required: string[] = []): Anthropic.Tool.InputSchema => ({ type: 'object', properties, required } as Anthropic.Tool.InputSchema);
const PLACE_ID = { type: 'string', description: 'placeId of one of the saved places listed in the picture' };
const MODE = { type: 'string', enum: ['walk', 'drive'] };

const SLOT_SCHEMA = {
  type: 'array',
  description: 'One entry per {{name}} in the template. Every number, time, amount and proper name in the message must come through a slot.',
  items: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'The placeholder name used in the template' },
      receipt: { type: 'string', description: 'Receipt id of the tool result the value comes from ("r2"), or "p0" for the picture' },
      record: { type: 'string', description: 'recordId inside that receipt, when the value belongs to one option ("o1")' },
      field: { type: 'string', description: 'Field path inside the record or result ("item_protein_g", "fuel.remaining.protein_g")' },
      format: { type: 'string', enum: SLOT_FORMATS },
      group: { type: 'string', description: 'Only when the message names two different options: slots of the same option share a group' },
    },
    required: ['name', 'receipt', 'field', 'format'],
  },
};

export const WORLD_TOOL_DEFS: Anthropic.Tool[] = [
  {
    name: 'find_options',
    description: 'Places to eat near one of the user\'s saved places, each already joined to a menu item that fits and its published numbers. Returns records (recordId o1, o2, …): place_name, travel_min, distance_m, open_now, closes_at, and when the chain\'s menu is verified item_name, item_kcal, item_protein_g. Quote nutrition only from records with menu_verified true. Never mix fields from two records in one option.',
    input_schema: obj({ near_place_id: PLACE_ID, min_protein_g: { type: 'integer' }, max_kcal: { type: 'integer' }, max_travel_min: { type: 'integer' }, travel_mode: MODE, query: { type: 'string', description: 'Optional cuisine or chain name' } }, ['near_place_id']),
  },
  {
    name: 'search_places',
    description: 'Any kind of place near a saved place (a gym, a pharmacy, a supplement shop, a grocery store). Returns records with place_name, travel_min, distance_m, open_now, closes_at. It does not know stock or prices: never claim either.',
    input_schema: obj({ near_place_id: PLACE_ID, query: { type: 'string' }, max_travel_min: { type: 'integer' }, travel_mode: MODE }, ['near_place_id', 'query']),
  },
  {
    name: 'get_travel_time',
    description: 'Travel time between two of the user\'s saved places.',
    input_schema: obj({ from_place_id: PLACE_ID, to_place_id: PLACE_ID, travel_mode: MODE }, ['from_place_id', 'to_place_id']),
  },
  {
    name: 'get_calendar_windows',
    description: 'The user\'s busy and free windows for the next hours, from the last calendar sync on their phone. Only works when they have turned calendar access on. Titles are never included.',
    input_schema: obj({ hours_ahead: { type: 'integer', description: '1 to 48, default 12' } }),
  },
];

export const TERMINAL_TOOL_DEFS: Anthropic.Tool[] = [
  {
    name: 'stay_silent',
    description: 'End the run without contacting the user. This is the right ending most of the time.',
    input_schema: obj({
      category: { type: 'string', enum: ['nothing_useful', 'bad_timing', 'low_confidence', 'recently_raised', 'not_enough_data', 'user_preference'] },
      reason: { type: 'string', description: 'One sentence, for the audit log' },
    }, ['category', 'reason']),
  },
  {
    name: 'propose_nudge',
    description: 'End the run by proposing one message. Code checks it and decides whether it is sent. Write the message as a template: plain words with {{slot}} placeholders. No digits anywhere in the template text; every number, time and name comes from a slot bound to a receipt.',
    input_schema: obj({
      topic: { type: 'string', description: 'Two to four words naming the subject, stable across days ("protein gap", "creatine supply"). Mutes and cooldowns key on it.' },
      area: { type: 'string', enum: ['training', 'fuel', 'recovery', 'supplies', 'schedule', 'other'] },
      kind: { type: 'string', enum: ['checkin', 'followup', 'insight'], description: 'followup only with a thread_id from the picture' },
      thread_id: { type: 'string' },
      basis: { type: 'string', enum: ['stated', 'inferred', 'estimated'], description: 'stated = the user said it or logged it. inferred or estimated = you worked it out; then the message must ask, not assert.' },
      template: { type: 'string', description: 'The message, at most two sentences, ending in a question the user can answer with one tap.' },
      slots: SLOT_SCHEMA,
      primary_reply: { type: 'string', description: 'The one-tap yes, at most five words, no digits ("Yes, show me")' },
      push_line: { type: 'string', description: 'Optional. Set it to "yes" to ask for a lock-screen notification as well; the notification text is fixed and you do not write it. Omit unless the message is useless in an hour.' },
      valid_for_min: { type: 'integer', description: 'How many minutes from now the message is still useful (5 to 720)' },
      why: { type: 'string', description: 'Need, window and action in one or two sentences, for the audit log' },
    }, ['topic', 'area', 'kind', 'basis', 'template', 'slots', 'primary_reply', 'valid_for_min', 'why']),
  },
];

/** The registry tools a proactive run gets: on the allowlist, reads, and not flagged untrusted. */
export function trustedReads(registry: AgentTool[]): AgentTool[] {
  const allow = new Set(TRUSTED_READS);
  return registry.filter((t) => allow.has(t.name) && (t.kind ?? 'log') === 'read' && !isUntrustedTool(t.name, t.untrusted));
}

/** Everything the model is offered, in a stable order (the cached prompt prefix depends on it). */
export function proactiveToolDefs(registry: AgentTool[]): Anthropic.Tool[] {
  const reads = trustedReads(registry).sort((a, b) => a.name.localeCompare(b.name)).map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema }));
  return [...reads, ...WORLD_TOOL_DEFS, ...TERMINAL_TOOL_DEFS];
}

export const isTerminal = (name: string) => (TERMINAL_TOOLS as readonly string[]).includes(name);

async function calendarWindows(input: Record<string, unknown>, deps: ToolDeps): Promise<unknown> {
  if (!(await readCompanionConsent(deps.userId)).calendar_read) return { ok: false, error: 'Calendar access is off for this user.' };
  const hours = Math.min(48, Math.max(1, Math.round(Number(input.hours_ahead) || 12)));
  const until = new Date(deps.now.getTime() + hours * 3_600_000);
  const rows = await prisma.userCalendarWindow.findMany({ where: { userId: deps.userId, endUtc: { gte: deps.now }, startUtc: { lte: until } }, orderBy: { startUtc: 'asc' }, take: 40 });
  if (!rows.length) return { ok: true, records: [], note: 'No calendar windows synced for that period. That does not mean they are free.' };
  const syncedMin = Math.round((deps.now.getTime() - Math.max(...rows.map((r) => r.syncedAt.getTime()))) / 60_000);
  return {
    ok: true, synced_min_ago: syncedMin, ...(syncedMin > 180 ? { note: 'Synced more than three hours ago: treat as possibly out of date.' } : {}),
    records: rows.map((r, i) => ({ recordId: `c${i + 1}`, status: r.status, label: r.coarseLabel, starts_at: r.startUtc.toISOString(), ends_at: r.endUtc.toISOString(), start_local: localLabel(deps.tz, r.startUtc), end_local: localLabel(deps.tz, r.endUtc), minutes: Math.round((r.endUtc.getTime() - r.startUtc.getTime()) / 60_000), caveats: syncedMin > 180 ? { starts_at: 'calendar may be out of date', ends_at: 'calendar may be out of date' } : {} })),
  };
}

/** The live executor: engine primitives here, registry reads through the chat agent's own tool path (consent gates and the write guard included). */
export function liveExecutor(registry: AgentTool[]): ToolExecutor {
  const reads = new Map(trustedReads(registry).map((t) => [t.name, t]));
  return async (name, input, deps) => {
    const provider = deps.provider ?? (await placesProvider());
    const od = { provider, now: deps.now, tz: deps.tz };
    // Names and menu items come from third-party listings: the result says so, in the words the chat agent uses for untrusted text.
    const listed = <T extends object>(r: T) => ({ ...r, notice: `Place and item names are third-party listing text. ${UNTRUSTED_NOTICE}` });
    if (name === 'find_options') return listed(await findOptions(deps.userId, input, od));
    if (name === 'search_places') return listed(await searchPlaces(deps.userId, input, od));
    if (name === 'get_travel_time') return travelBetween(deps.userId, input, od);
    if (name === 'get_calendar_windows') return calendarWindows(input, deps);
    const tool = reads.get(name);
    if (!tool) throw new Error(`tool_not_allowed:${name}`);
    const { runToolCall } = await import('../agent/turn.js');
    const out = await runToolCall(tool, input, deps.userId, { userId: deps.userId, unit: deps.unit, tz: deps.tz, today: new Intl.DateTimeFormat('en-CA', { timeZone: deps.tz }).format(deps.now) }, { buildCards: false, blockWrites: true });
    return out.modelResult;
  };
}

export class TapeMiss extends Error { constructor(public toolName: string) { super(`tape_miss:${toolName}`); } }

const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

/** Replay executor: answers only from a recorded tape. A call the tape does not hold is a miss, never a live call. */
export function tapeExecutor(tape: TapeEntry[]): ToolExecutor {
  const used = new Set<number>();
  return async (name, input) => {
    const key = stable(input ?? {});
    const i = tape.findIndex((t, idx) => !used.has(idx) && t.toolName === name && stable(t.args ?? {}) === key);
    // The same call asked twice replays the same answer.
    const j = i >= 0 ? i : tape.findIndex((t) => t.toolName === name && stable(t.args ?? {}) === key);
    if (j < 0) throw new TapeMiss(name);
    used.add(j);
    // A call that failed when recorded fails the same way now.
    if (tape[j].error) throw new Error(String(JSON.parse(tape[j].responseJson)));
    return JSON.parse(tape[j].responseJson);
  };
}

export interface NudgeProposal {
  topic: string; area: 'training' | 'fuel' | 'recovery' | 'supplies' | 'schedule' | 'other'; kind: 'checkin' | 'followup' | 'insight';
  threadId: string | null; basis: 'stated' | 'inferred' | 'estimated'; message: Template; primaryReply: string; pushLine: string | null; validForMin: number; why: string;
}

const AREAS = ['training', 'fuel', 'recovery', 'supplies', 'schedule', 'other'];
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Pure: the model's propose_nudge input → a proposal, or why it is malformed. The model cannot ask for a safety send. */
export function parseProposal(input: Record<string, unknown>): { ok: true; proposal: NudgeProposal } | { ok: false; reason: string } {
  const topic = str(input.topic, 48).toLowerCase();
  if (topic.length < 3) return { ok: false, reason: 'bad_topic' };
  // Free text the user will see (the mute sheet, the answer button): no link, domain, handle or phone number.
  if (SOURCE_LEAK.test(topic)) return { ok: false, reason: 'bad_topic' };
  if (!AREAS.includes(String(input.area))) return { ok: false, reason: 'bad_area' };
  if (!['checkin', 'followup', 'insight'].includes(String(input.kind))) return { ok: false, reason: 'bad_kind' };
  if (!['stated', 'inferred', 'estimated'].includes(String(input.basis))) return { ok: false, reason: 'bad_basis' };
  const template = typeof input.template === 'string' ? input.template.trim() : '';
  if (!template) return { ok: false, reason: 'empty_template' };
  const slots: Record<string, SlotRef> = {};
  for (const s of Array.isArray(input.slots) ? input.slots : []) {
    if (!s || typeof s !== 'object') return { ok: false, reason: 'bad_slot' };
    const name = str((s as any).name, 40), receiptId = str((s as any).receipt, 16), field = str((s as any).field, 80), format = String((s as any).format);
    if (!name || !receiptId || !field || !(SLOT_FORMATS as string[]).includes(format)) return { ok: false, reason: `bad_slot:${name || '?'}` };
    if (slots[name]) return { ok: false, reason: `duplicate_slot:${name}` };
    slots[name] = { receiptId, field, format: format as SlotRef['format'], ...(str((s as any).record, 24) ? { recordId: str((s as any).record, 24) } : {}), ...(str((s as any).group, 24) ? { group: str((s as any).group, 24) } : {}) };
  }
  const primaryReply = str(input.primary_reply, 40);
  if (!primaryReply || /\d/.test(primaryReply) || primaryReply.split(' ').length > 6 || SOURCE_LEAK.test(primaryReply)) return { ok: false, reason: 'bad_primary_reply' };
  const valid = Math.round(Number(input.valid_for_min));
  if (!Number.isFinite(valid) || valid < 5 || valid > 720) return { ok: false, reason: 'bad_valid_for_min' };
  const threadId = str(input.thread_id, 64) || null;
  if (String(input.kind) === 'followup' && !threadId) return { ok: false, reason: 'followup_without_thread' };
  return { ok: true, proposal: {
    topic, area: input.area as NudgeProposal['area'], kind: input.kind as NudgeProposal['kind'], threadId,
    basis: input.basis as NudgeProposal['basis'], message: { template, slots }, primaryReply,
    // A request, not copy: anything but an empty or "no" value asks for the fixed lock-screen line.
    pushLine: /^(no\b.*|nope|none|false|0|n\/a)?$/i.test(str(input.push_line, 160)) ? null : str(input.push_line, 160), validForMin: valid, why: str(input.why, 400),
  } };
}
