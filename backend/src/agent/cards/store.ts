// Card persistence and the tap handlers. Every card the thread shows is a
// row here; its pendingJson says what each action id does. The client only
// ever names an action id — it can't supply an operation or its arguments.
// (One bounded exception: a batch card's `selection`, which can only drop
// sessions the card already holds or date its undated ones — validated here.)

import { PrismaClient } from '@prisma/client';
import type { Card, CardDraft, CardState, PendingActions, PendingOp } from './types.js';
import { executeOp, revertChange, withWriteGuard, UndoError, UNDO_LOG_MS } from '../ops.js';
import { clockTime, todayIn } from './format.js';
import { applyBatchSelection, type BatchSelection } from '../../services/workoutBackfill.js';
import { onTimezoneChange } from '../../services/userTimezone.js';
import { declaredActions } from '../genui/core.js';
import { rememberTap, forgetTap } from '../uiTap.js';

const prisma = new PrismaClient();

type Stored = { card: Card; pending: PendingActions & { entity?: string; undoLine?: string } };

export class CardError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

function strip(draft: CardDraft): { card: Omit<Card, 'id'>; pending: PendingActions & { entity?: string; undoLine?: string }; expiresAt: string | null } {
  const { pending, entity, undoLine, expiresAt, ...card } = draft;
  return { card, pending: { ...(pending ?? {}), ...(entity ? { entity } : {}), ...(undoLine ? { undoLine } : {}) }, expiresAt: expiresAt ?? null };
}

/**
 * Persist a card and give it its id. A card that already made a change
 * (Logged / Setting) gets an Undo action and its undo window. A card with an
 * `entity` replaces any earlier live card for the same thing.
 */
export async function saveCard(userId: string, draft: CardDraft, opts: { change?: { changeId: string; undoUntil: string | null; reversible: boolean } } = {}): Promise<Card> {
  const { card, pending, expiresAt } = strip(draft);
  if (opts.change) {
    pending.changeId = opts.change.changeId;
    card.state = { status: 'live', changeId: opts.change.changeId, ...(opts.change.undoUntil ? { undoUntil: opts.change.undoUntil } : {}) };
    if (opts.change.reversible && !(card.actions ?? []).some((a) => a.kind === 'undo')) {
      card.actions = [...(card.actions ?? []), { id: 'undo', label: 'Undo', kind: 'undo' }];
    }
  }
  card.state = card.state ?? { status: 'live' };

  if (pending.entity) {
    const earlier = await prisma.agentCard.findMany({ where: { userId, status: 'live' }, orderBy: { createdAt: 'desc' }, take: 40 });
    for (const row of earlier) {
      try {
        const p = row.pendingJson ? JSON.parse(row.pendingJson) : {};
        if (p.entity !== pending.entity) continue;
        const c = JSON.parse(row.payloadJson) as Card;
        c.state = { ...(c.state ?? { status: 'live' }), status: 'replaced', line: 'Replaced by a newer card ↓' };
        await prisma.agentCard.update({ where: { id: row.id }, data: { status: 'replaced', payloadJson: JSON.stringify(c) } });
      } catch { /* a malformed old row never blocks a new card */ }
    }
  }

  const row = await prisma.agentCard.create({
    data: {
      userId,
      fn: card.fn,
      pattern: card.pattern,
      rule: card.rule,
      payloadJson: '{}',
      pendingJson: JSON.stringify(pending),
      status: card.state.status,
      changeId: pending.changeId ?? null,
      ...(expiresAt ? { expiresAt: new Date(expiresAt) } : {}),
    },
  });
  const full: Card = { id: row.id, ...card };
  await prisma.agentCard.update({ where: { id: row.id }, data: { payloadJson: JSON.stringify(full) } });
  // The change was made before the card existed; link it for the change log.
  if (pending.changeId) await prisma.agentChange.update({ where: { id: pending.changeId }, data: { cardId: row.id } }).catch(() => {});
  return full;
}

async function load(userId: string, cardId: string): Promise<Stored & { row: { id: string; status: string } }> {
  const row = await prisma.agentCard.findFirst({ where: { id: cardId, userId } });
  if (!row) throw new CardError('That card is no longer available.', 404);
  return { row, card: JSON.parse(row.payloadJson) as Card, pending: row.pendingJson ? JSON.parse(row.pendingJson) : {} };
}

async function persist(cardId: string, card: Card, pending?: PendingActions) {
  await prisma.agentCard.update({
    where: { id: cardId },
    data: { payloadJson: JSON.stringify(card), status: card.state?.status ?? 'live', changeId: card.state?.changeId ?? null, ...(pending ? { pendingJson: JSON.stringify(pending) } : {}) },
  });
}

export async function getCard(userId: string, cardId: string): Promise<Card> {
  return (await load(userId, cardId)).card;
}

/** A new-program proposal's full program, for the review page (v2 T-07). Null when the card isn't one. */
export async function getCardProgram(userId: string, cardId: string): Promise<{ card: Card; program: any | null }> {
  const { card, pending } = await load(userId, cardId);
  const apply: any = (pending as any)?.actions?.apply;
  return { card, program: apply?.op === 'program.activate' ? apply.args?.program ?? null : null };
}

const DONE_LINE: Record<string, string> = { applied: 'Applied', sent: 'Sent', posted: 'Posted', deleted: 'Deleted', kept: 'Kept', cancelled: 'Cancelled' };

/** Run the action a user tapped. Returns the updated card. */
export async function applyCardAction(userId: string, cardId: string, actionId: string, body: { typed?: string; choice?: number; selection?: BatchSelection } = {}): Promise<Card> {
  const { card, pending } = await load(userId, cardId);
  const tz = await userTz(userId);

  if (actionId === 'undo') return undoCard(userId, cardId);
  if (actionId === 'redo') return redoCard(userId, cardId);

  if (card.state?.status && card.state.status !== 'live') {
    if (pending.idempotent) return card;
    throw new CardError('This card has already been acted on.', 409);
  }
  const action = (card.actions ?? []).find((a) => a.id === actionId);
  const spec = pending.actions?.[actionId];
  if (!action || !spec) throw new CardError('Unknown action.', 400);
  if (action.requiresTyped && (body.typed ?? '').trim() !== action.requiresTyped) {
    throw new CardError(`Type ${action.requiresTyped} to confirm.`, 400);
  }

  if ('kind' in spec) {
    const status = spec.kind === 'keep' ? 'kept' : spec.kind === 'cancel' ? 'cancelled' : 'kept';
    card.state = { status, line: spec.line ?? DONE_LINE[status], at: new Date().toISOString() };
    await persist(cardId, card);
    return card;
  }

  const op = spec as PendingOp;
  const args = { ...op.args };
  if (pending.choice && typeof body.choice === 'number') {
    const v = pending.choice.values[body.choice];
    if (v !== undefined) args[pending.choice.argKey] = v;
  }
  if (pending.batch?.action === actionId && Array.isArray(args.inputs)) {
    args.inputs = applyBatchSelection(args.inputs as any[], body.selection, todayIn(tz));
    if (!(args.inputs as any[]).length) throw new CardError('Tick at least one workout with a date.', 400);
  }
  let status = op.status ?? 'applied';
  const undoMs = status === 'deleted' ? 30_000 : UNDO_LOG_MS;
  const change = await withWriteGuard('allow', `card:${card.fn}`, () => executeOp(userId, op.op, args, { cardId, undoMs }));
  const when = clockTime(new Date(), tz);
  const r = (change.result ?? {}) as { stateLine?: string; cardPatch?: Partial<Card>; status?: CardState['status']; moment?: Card['moment'] | null };
  if (r.cardPatch) mergePatch(card, r.cardPatch);
  // A tap that logged something worth celebrating: the card itself offers the share cards.
  if (r.moment?.id && !card.moment) mergePatch(card, { moment: r.moment });
  // An op can settle its card differently from the plan: an invite that expired before the tap.
  if (r.status === 'expired') status = 'expired';
  card.state = {
    status,
    line: r.stateLine ?? op.line ?? `${DONE_LINE[status] ?? 'Done'} ${when}`,
    at: new Date().toISOString(),
    changeId: change.changeId,
    ...(change.reversible && change.undoUntil ? { undoUntil: change.undoUntil } : {}),
  };
  await persist(cardId, card, { ...pending, changeId: change.changeId, applied: { op: op.op, args, status, line: card.state.line } });
  return card;
}

/** The newest live card of a kind whose pending actions match (e.g. the preview a "yes" refers to). */
export async function findLiveCard(userId: string, fn: string, match: (pending: PendingActions) => boolean): Promise<Card | null> {
  const rows = await prisma.agentCard.findMany({ where: { userId, fn, status: 'live' }, orderBy: { createdAt: 'desc' }, take: 20 });
  for (const row of rows) {
    const pending = row.pendingJson ? JSON.parse(row.pendingJson) : {};
    if (match(pending)) return JSON.parse(row.payloadJson) as Card;
  }
  return null;
}

/**
 * Close live cards whose thing was decided somewhere else — Training's Apply
 * on a suggestion chat also shows. The card freezes with `line`; its buttons go.
 * Returns how many were settled.
 */
export async function settleLiveCards(userId: string, fns: string[], match: (pending: PendingActions) => boolean, state: { status: CardState['status']; line: string }): Promise<number> {
  const rows = await prisma.agentCard.findMany({ where: { userId, fn: { in: fns }, status: 'live' }, orderBy: { createdAt: 'desc' }, take: 40 });
  let n = 0;
  for (const row of rows) {
    try {
      const pending = row.pendingJson ? JSON.parse(row.pendingJson) : {};
      if (!match(pending)) continue;
      const c = JSON.parse(row.payloadJson) as Card;
      c.state = { ...(c.state ?? { status: 'live' }), status: state.status, line: state.line, at: new Date().toISOString() };
      await persist(row.id, c);
      n++;
    } catch { /* a malformed row never blocks the decision */ }
  }
  return n;
}

/** Is there a live card of these kinds whose pending actions match? */
export async function hasLiveCard(userId: string, fns: string[], match: (pending: PendingActions) => boolean, newerThan?: Date): Promise<boolean> {
  const rows = await prisma.agentCard.findMany({ where: { userId, fn: { in: fns }, status: 'live', ...(newerThan ? { createdAt: { gte: newerThan } } : {}) }, orderBy: { createdAt: 'desc' }, take: 40, select: { pendingJson: true } });
  return rows.some((r) => { try { return match(r.pendingJson ? JSON.parse(r.pendingJson) : {}); } catch { return false; } });
}

/** One level deep: a patch's `batch` adds to the card's batch rather than replacing it. */
function mergePatch(card: Card, patch: Partial<Card>) {
  for (const [k, v] of Object.entries(patch)) {
    const cur = (card as any)[k];
    (card as any)[k] = v && typeof v === 'object' && !Array.isArray(v) && cur && typeof cur === 'object' ? { ...cur, ...v } : v;
  }
}

/**
 * Run what Apply ran again, after an Undo, while the original undo window is
 * open (spec: "Redo is available for the rest of the 24 hours"). Only cards
 * whose Apply was recorded can redo.
 */
export async function redoCard(userId: string, cardId: string): Promise<Card> {
  const { card, pending } = await load(userId, cardId);
  if (card.state?.status !== 'undone' || !pending.applied) throw new CardError('Nothing to redo on this card.', 400);
  if (!card.state.redoUntil || Date.parse(card.state.redoUntil) < Date.now()) throw new CardError('Too late to redo — ask me to log them again.', 409);
  const { op, args, status = 'applied', line } = pending.applied;
  const until = card.state.redoUntil;
  const undoMs = Math.max(0, Date.parse(until) - Date.now());
  const change = await withWriteGuard('allow', `card:${card.fn}`, () => executeOp(userId, op, args, { cardId, undoMs }));
  const r = (change.result ?? {}) as { stateLine?: string; cardPatch?: Partial<Card> };
  if (r.cardPatch) mergePatch(card, r.cardPatch);
  card.state = {
    status, line: r.stateLine ?? line ?? 'Done', at: new Date().toISOString(), changeId: change.changeId,
    ...(change.reversible && change.undoUntil ? { undoUntil: change.undoUntil } : {}),
  };
  await persist(cardId, card, { ...pending, changeId: change.changeId });
  return card;
}

/** Undo whatever this card changed. */
export async function undoCard(userId: string, cardId: string): Promise<Card> {
  const { card, pending } = await load(userId, cardId);
  const changeId = card.state?.changeId ?? pending.changeId;
  if (!changeId) throw new CardError('Nothing to undo on this card.', 400);
  try {
    await revertChange(userId, changeId);
  } catch (e: any) {
    if (e instanceof UndoError) throw new CardError(e.message, 409);
    throw e;
  }
  const redoUntil = pending.applied && card.state?.undoUntil && Date.parse(card.state.undoUntil) > Date.now() ? card.state.undoUntil : undefined;
  card.state = { status: 'undone', line: pending.undoLine ?? 'Undone', at: new Date().toISOString(), ...(redoUntil ? { redoUntil } : {}) };
  await persist(cardId, card);
  return card;
}

/** Inline edit of a dotted value (§7.3). */
export async function editCardField(userId: string, cardId: string, field: string, raw: unknown): Promise<Card> {
  const { card, pending } = await load(userId, cardId);
  const spec = pending.edits?.[field];
  if (!spec) throw new CardError('That value can’t be edited here.', 400);
  if ('stage' in spec) {
    if (card.state?.status && card.state.status !== 'live') throw new CardError('This card has already been acted on.', 409);
    const n = Number(String(raw).replace(/[^0-9.\-]/g, ''));
    if (!Number.isFinite(n) || n <= 0) throw new CardError('Enter a number.', 400);
    const act = pending.actions?.[spec.stage.action] as PendingOp | undefined;
    if (!act || !('op' in act)) throw new CardError('Nothing to adjust.', 400);
    const kg = spec.stage.unit === 'imperial' ? n * 0.45359237 : n;
    const edits = Array.isArray(act.args.edits) ? (act.args.edits as any[]).filter((e) => e.key !== spec.stage.key) : [];
    act.args.edits = [...edits, { key: spec.stage.key, targetWeightKg: Math.round(kg * 100) / 100 }];
    const unitWord = spec.stage.unit === 'metric' ? 'kg' : 'lb';
    for (const r of card.rows ?? []) if (r.editable?.field === field) { r.was = r.was ?? r.value; r.value = `${n} ${unitWord}`; }
    await persist(cardId, card, pending);
    return card;
  }
  const value = parseValue(raw, spec.parse);
  const change = await withWriteGuard('allow', `edit:${card.fn}`, () => executeOp(userId, spec.op, { ...spec.args, [spec.valueKey]: value }, { cardId }));
  const display = (change.result as any)?.display ?? String(raw);
  const rows = card.rows ?? [];
  let from = '';
  for (const r of rows) if (r.editable?.field === field) { from = r.value ?? ''; r.was = r.value; r.value = display; }
  card.rows = rows;
  card.state = { status: card.state?.status === 'undone' ? 'live' : (card.state?.status ?? 'live'), line: `Corrected — ${from} → ${display}`, at: new Date().toISOString(), changeId: change.changeId, ...(change.undoUntil ? { undoUntil: change.undoUntil } : {}) };
  await persist(cardId, card, { ...pending, changeId: change.changeId });
  return card;
}

/** Toggle row (Setting cards with switches). */
export async function toggleCardField(userId: string, cardId: string, field: string, on: boolean): Promise<Card> {
  const { card, pending } = await load(userId, cardId);
  const spec = pending.toggles?.[field];
  if (!spec) throw new CardError('That switch isn’t available here.', 400);
  const change = await withWriteGuard('allow', `toggle:${card.fn}`, () => executeOp(userId, spec.op, { ...spec.args, [spec.valueKey]: !!on }, { cardId }));
  for (const r of card.rows ?? []) if (r.toggle?.field === field) r.toggle.on = !!on;
  card.state = { status: 'live', line: change.summary, at: new Date().toISOString(), changeId: change.changeId, ...(change.undoUntil ? { undoUntil: change.undoUntil } : {}) };
  await persist(cardId, card, { ...pending, changeId: change.changeId });
  return card;
}

/**
 * Answer an Ask / Flow card. Either runs its op (a check-in, a flow step) or
 * returns the text the client should send into the conversation so Anakin
 * continues with the answer in context.
 */
const DRAFT_BODY_KEYS = ['body', 'text', 'caption', 'note', 'comment', 'message'];

/**
 * Draft "Edit" (spec §7.6): the user rewrote the message. The card body and
 * the send op's own argument change together, so Send sends what the card
 * shows. Nothing leaves until Send.
 */
export async function editDraftBody(userId: string, cardId: string, body: string): Promise<Card> {
  const { card, pending } = await load(userId, cardId);
  if (card.pattern !== 'draft' || !card.draft) throw new CardError('Only a draft can be rewritten.', 400);
  if (card.state?.status && card.state.status !== 'live') throw new CardError('This draft was already sent or cancelled.', 409);
  const text = body.trim();
  if (!text) throw new CardError('The message can’t be empty.', 400);
  let updated = false;
  for (const a of Object.values(pending.actions ?? {})) {
    if (!('op' in a) || !a.op) continue;
    const key = DRAFT_BODY_KEYS.find((k) => typeof a.args?.[k] === 'string' || (k === 'note' && 'note' in (a.args ?? {})));
    if (key) { a.args = { ...a.args, [key]: text }; updated = true; }
  }
  if (!updated) throw new CardError('This draft’s text can’t be changed here — ask Anakin to rewrite it.', 400);
  card.draft = { ...card.draft, body: text };
  await persist(cardId, card, pending);
  return card;
}

export async function answerCard(userId: string, cardId: string, answer: { option?: number; text?: string }): Promise<{ card: Card; sendAsMessage?: string; next?: Card | null }> {
  const { card, pending } = await load(userId, cardId);
  if (card.state?.status && !['live'].includes(card.state.status)) throw new CardError('This question has already been answered.', 409);
  const options = card.ask?.options ?? card.options ?? [];
  const chosen = typeof answer.option === 'number' ? options[answer.option] : undefined;
  const value = (chosen ?? answer.text ?? '').toString().trim();
  if (!value) throw new CardError('Pick an option or type an answer.', 400);

  let changeId: string | undefined;
  let next: Card | null = null;
  let line = value;
  // An op may decide per answer whether the words go on as the user's message
  // (a proactive Ask: the yes option does, "Not now" doesn't).
  let fromOp: string | null | undefined;
  if (pending.answer?.op) {
    const change = await withWriteGuard('allow', `answer:${card.fn}`, () =>
      executeOp(userId, pending.answer!.op!, { ...(pending.answer!.args ?? {}), [pending.answer!.valueKey ?? 'value']: value, optionIndex: answer.option ?? null }, { cardId }));
    const result = (change.result ?? {}) as { nextCard?: CardDraft; nextOwnsChange?: boolean; line?: string; sendAsMessage?: string | null };
    fromOp = result.sendAsMessage;
    // A capture's answer is ids, not words: the op names the line, and the
    // card it hands back (the Logged card) carries the Undo instead.
    if (result.line) line = result.line;
    if (result.nextCard) next = await saveCard(userId, result.nextCard, result.nextOwnsChange ? { change } : {});
    if (!result.nextOwnsChange) changeId = change.changeId;
  }
  card.state = { status: 'answered', line, at: new Date().toISOString(), ...(changeId ? { changeId } : {}) };
  await persist(cardId, card);
  const q = card.ask?.q ?? card.meta?.label ?? 'your question';
  const sendAsMessage = fromOp !== undefined ? (fromOp ?? undefined)
    : pending.answer?.op && !pending.answer.asMessage ? undefined : (pending.answer?.asMessage ?? `${value}`).replace('{answer}', value).replace('{q}', q);
  return { card, sendAsMessage, next };
}

function parseValue(raw: unknown, kind?: string): unknown {
  if (kind === 'number') {
    const n = Number(String(raw).replace(/[^0-9.\-]/g, ''));
    if (!Number.isFinite(n)) throw new CardError('Enter a number.', 400);
    return n;
  }
  if (kind === 'weightReps') {
    const m = String(raw).match(/([\d.]+)\s*[x×]\s*(\d+)/i);
    if (!m) throw new CardError('Enter it as weight × reps, e.g. 185 × 5.', 400);
    return { weight: Number(m[1]), reps: Number(m[2]) };
  }
  return String(raw ?? '').trim();
}

// ── Open-form surfaces (render_ui): a tap on a surface's Button ──────────────
//
// The client sends which declared event fired, from which component, and the
// values the user entered. The server trusts only what it stored: the event
// and component must be declared in this card's surface, literal context
// values come from the stored surface (never the client), and only values
// bound to the data model (user input) come from the client, bounded. The
// visible message is the label the user saw on the button; text the agent
// wrote into the surface reaches the model only as labelled data, so a
// surface built from untrusted reading can't speak as the user.
export async function uiActionCard(userId: string, cardId: string, tap: { name: string; sourceComponentId: string; context?: Record<string, unknown> }): Promise<{ card: Card; sendAsMessage: string }> {
  const { card } = await load(userId, cardId);
  const surface = card.surface;
  if (!surface) throw new CardError('That card has no controls.', 400);
  if (card.state?.status && card.state.status !== 'live') throw new CardError('That was already sent.', 409);
  const declared = declaredActions(surface).get(tap.name);
  if (!declared || !declared.components.includes(tap.sourceComponentId)) throw new CardError('That control isn’t on this card.', 400);
  const button = surface.components.find((c) => c.id === tap.sourceComponentId)!;
  const event = (button.action as { event: { context?: Record<string, unknown> } }).event;
  const values: Record<string, string | number | boolean | null> = {};
  for (const [k, spec] of Object.entries(event.context ?? {})) {
    const bound = !!spec && typeof spec === 'object' && '@path' in (spec as object);
    const raw = bound ? tap.context?.[k] : spec;
    // Lists (Chips, ChoiceCard, ChoicePicker) ride as JSON, the way the shared resolveAction serialises them.
    values[k] = raw == null ? null : typeof raw === 'number' || typeof raw === 'boolean' ? raw
      : Array.isArray(raw) ? JSON.stringify(raw.filter((x) => x === null || ['string', 'number', 'boolean'].includes(typeof x)).slice(0, 50)).slice(0, 600)
      : typeof raw === 'object' ? null : String(raw).slice(0, 600);
  }
  // The label the user saw, never a fallback to the model-written event name (audit run-1, B).
  const label = labelOf(surface, button);
  if (!label) throw new CardError('That control has no label.', 400);
  card.state = { status: 'answered', line: label, at: new Date().toISOString() };
  await persist(cardId, card);
  // The values ride server-side to the next turn (agent/uiTap.ts); the message is only the label.
  rememberTap(userId, { label, title: surface.title ?? 'interactive', event: tap.name, values });
  return { card, sendAsMessage: label };
}

/**
 * Undo a tap whose turn never ran (another turn was running, or the label was
 * refused): the surface is live again and the remembered values are dropped,
 * so the person can tap again. Only an answered card with that label reopens.
 */
export async function reopenUiCard(userId: string, cardId: string, label: string): Promise<boolean> {
  const { card } = await load(userId, cardId);
  forgetTap(userId, label);
  if (!card.surface || card.state?.status !== 'answered' || card.state.line !== label) return false;
  delete card.state;
  await persist(cardId, card);
  return true;
}

function labelOf(surface: NonNullable<Card["surface"]>, button: { child?: unknown; [k: string]: unknown }): string {
  const child = surface.components.find((c) => c.id === button.child);
  // validateSurface requires a literal Text label; anything else has no label.
  if (!child || child.component !== 'Text' || !(typeof child.text === 'string' || typeof child.text === 'number')) return '';
  const text = String(child.text);
  return text.replace(/\s+/g, ' ').trim().slice(0, 80);
}

const tzCache = new Map<string, { tz: string; at: number }>();
export async function userTz(userId: string): Promise<string> {
  const hit = tzCache.get(userId);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.tz;
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } }).catch(() => null);
  const tz = u?.timezone || 'America/New_York';
  tzCache.set(userId, { tz, at: Date.now() });
  return tz;
}
export function forgetTz(userId: string) { tzCache.delete(userId); }
// The phone reported a new zone (travel): today's date moves with it.
onTimezoneChange(forgetTz);

export async function recentCards(userId: string, limit = 30): Promise<Card[]> {
  const rows = await prisma.agentCard.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: limit });
  return rows.map((r) => JSON.parse(r.payloadJson) as Card);
}

export type { CardState };
