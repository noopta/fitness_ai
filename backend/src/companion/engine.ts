// The engine: one wake-up from start to finish.
//
//   proactive_eval job (events.ts debounced the signals into it)
//     → pre-filter (no model)            most wake-ups end here
//     → living picture                   picture.ts
//     → model run                        runner.ts, trusted reads only
//     → final gate                       finalGate.ts, code decides
//     → sink                             live: chat + maybe push · shadow: record only
//     → ProactiveShadowRun               always
//
// A run never takes the chat turn lock. If the user is chatting it waits
// once and then drops; if they start chatting while it thinks, the result is
// thrown away (aborted_user_active). Chat is never refused because of it.

import type Anthropic from '@anthropic-ai/sdk';
import { prisma } from '../db.js';
import type { AgentTool } from '../agent/types.js';
import { parseProactivePrefs } from '../proactive/prefs.js';
import type { RecentEvent } from '../proactive/gate.js';
import { engineAnywhere, engineConfig, engineModeFor, type EngineMode } from './flags.js';
import { enqueueJob, registerJobHandler, createPoller, pruneJobs, type Poller } from './jobs.js';
import { evalKey, pruneEvents, type Trigger } from './events.js';
import { prefilter } from './prefilter.js';
import { compileLivingPicture } from './picture.js';
import { anthropicClient, runProactive } from './runner.js';
import { liveExecutor, parseProposal, proactiveToolDefs, type ToolExecutor } from './tools.js';
import { finalGate, formatProblem } from './finalGate.js';
import { liveSink, shadowSink, type DeliverySink } from './delivery.js';
import { monthCostMicroUsd, pruneShadowRuns, recordRun, wakesToday } from './shadow.js';
import { localClock, localDate, localLabel, resolveTz, systemClock, type Clock } from './time.js';
import type { PlacesProvider } from './places/provider.js';
import { consentedTriggers, consentStamp, readCompanionConsent } from './consent.js';
import { readConsent } from '../agent/consent.js';

export interface EngineDeps {
  client?: Pick<Anthropic, 'messages'>;
  executor?: ToolExecutor;
  /** Used for live users. Shadow users always get the shadow sink. */
  sink?: DeliverySink;
  registry?: AgentTool[];
  provider?: PlacesProvider;
  chatRunning?: (userId: string) => boolean;
  /** Called between the model run and the gate; tests use it to simulate the user arriving mid-run. */
  afterRun?: (userId: string) => Promise<void> | void;
}

let deps: EngineDeps = {};
export function setEngineDepsForTests(d: EngineDeps): void { deps = d; }

// ── The automatic hold ───────────────────────────────────────────────────────
// When the rollback rule trips, live users are treated as shadow until someone
// clears the hold. It is stored, so a restart does not forget it.

export interface Hold { at: string; reason: string }

export async function engineHold(): Promise<Hold | null> {
  const row = await prisma.companionState.findUnique({ where: { key: 'hold' } });
  if (!row) return null;
  try { const v = JSON.parse(row.valueJson); return v && typeof v.reason === 'string' ? v : null; } catch { return null; }
}
export async function setEngineHold(reason: string, now = new Date()): Promise<void> {
  const valueJson = JSON.stringify({ at: now.toISOString(), reason });
  await prisma.companionState.upsert({ where: { key: 'hold' }, create: { key: 'hold', valueJson }, update: { valueJson } });
  console.error(`[companion] HOLD: live delivery stopped, all users back to shadow: ${reason}`);
}
export async function clearEngineHold(): Promise<void> { await prisma.companionState.deleteMany({ where: { key: 'hold' } }); }

export const ROLLBACK_WINDOW = 50;
export const ROLLBACK_MUTE_RATE = 0.15;

/** Pure: do the first sends show the mute rate that stops the rollout? Mutes over 15% of the first 50. */
export function rollbackTripped(outcomes: (string | null)[]): { tripped: boolean; sends: number; mutes: number } {
  const first = outcomes.slice(0, ROLLBACK_WINDOW);
  const mutes = first.filter((o) => o === 'muted').length;
  // Tripped as soon as the mutes already exceed 15% of the full window, however few sends there have been.
  return { tripped: mutes > ROLLBACK_WINDOW * ROLLBACK_MUTE_RATE, sends: first.length, mutes };
}

export async function checkRollback(now = new Date()): Promise<boolean> {
  const first = await prisma.proactiveEvent.findMany({ where: { engine: 'v2', channel: 'chat' }, orderBy: { createdAt: 'asc' }, take: ROLLBACK_WINDOW, select: { outcome: true } });
  const r = rollbackTripped(first.map((e) => e.outcome));
  if (!r.tripped || (await engineHold())) return false;
  await setEngineHold(`mute rate: ${r.mutes} of the first ${r.sends} sends were muted`, now);
  return true;
}

// ── One evaluation ───────────────────────────────────────────────────────────

/** What a run is stored with so it can be replayed: the picture as data and everything the gate knew. */
export interface RunSnapshot {
  picture: import('./picture.js').PictureData; tz: string; unit: 'metric' | 'imperial'; tier: string;
  prefs: import('../proactive/prefs.js').ProactivePrefs; hasPushToken: boolean; startedAt: string;
  recent: RecentEvent[]; sessions: number; mealDays: number;
}

export interface EvalResult { outcome: string; reason?: string; runId?: string; deferMs?: number; text?: string | null }

/** Drops not worth a row: they would be most of the table and say nothing. */
const UNRECORDED = new Set(['engine_off', 'free_tier', 'only_replies']);

/** One run per user at a time in this process: two at once could both pass the cap and both send. */
const evaluating = new Set<string>();

/** A switch went off between the last check and the write: the row is already blanked and nothing may be sent. */
class ConsentWithdrawn extends Error { constructor(public runId: string) { super('consent_off'); } }

export async function evaluateWake(userId: string, triggers: Trigger[], clock: Clock = systemClock, opts: { deferred?: boolean } = {}): Promise<EvalResult> {
  if (evaluating.has(userId)) return { outcome: 'deferred', reason: 'engine_busy', deferMs: 2 * 60_000 };
  evaluating.add(userId);
  try { return await evaluate(userId, triggers, clock, opts); }
  catch (err) { if (err instanceof ConsentWithdrawn) return { outcome: 'dropped', reason: 'consent_off', runId: err.runId }; throw err; }
  finally { evaluating.delete(userId); }
}

async function evaluate(userId: string, triggers: Trigger[], clock: Clock, opts: { deferred?: boolean }): Promise<EvalResult> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, prefsJson: true, tier: true, timezone: true, expoPushToken: true } });
  if (!u) return { outcome: 'dropped', reason: 'no_user' };
  let mode: EngineMode = engineModeFor(u);
  if (mode === 'off') return { outcome: 'dropped', reason: 'engine_off' };
  if (mode === 'live' && (await engineHold())) mode = 'shadow';
  // A switch turned off after the event was queued: the event is not used.
  // Read before filtering: a switch that goes off between the two is then caught by the later comparison.
  const stampAtStart = await consentStamp(userId);
  const consentAtStart = await readCompanionConsent(userId);
  const agentConsentAtStart = await readConsent(userId);
  const hadTriggers = triggers.length;
  triggers = await consentedTriggers(userId, triggers);
  if (hadTriggers && !triggers.length) return { outcome: 'dropped', reason: 'consent_off' };

  const cfg = engineConfig();
  const now = clock.now();
  const tz = resolveTz(u.timezone);
  const prefs = parseProactivePrefs(u.prefsJson);
  const running = deps.chatRunning ?? (await import('../agent/turnRun.js')).isRunning;
  const lastUserMsg = () => prisma.agentMessage.findFirst({ where: { userId, role: 'user' }, orderBy: { createdAt: 'desc' }, select: { id: true, createdAt: true } });
  const before = await lastUserMsg();

  const pf = prefilter({
    mode, tier: u.tier, prefs, localHour: localClock(tz, now).hour, now, triggers,
    wakesToday: await wakesToday(userId, tz, now), chatRunning: running(userId), lastUserMessageAt: before?.createdAt ?? null,
    monthCostMicroUsd: cfg.monthlyCostCeilingCents ? await monthCostMicroUsd(userId, now) : 0, config: cfg, deferred: opts.deferred,
  });
  if (pf.action === 'defer') return { outcome: 'deferred', reason: pf.reason, deferMs: pf.byMs };
  if (pf.action === 'drop') {
    if (UNRECORDED.has(pf.reason)) return { outcome: 'dropped', reason: pf.reason };
    const runId = await recordRun({ userId, mode, triggers, pictureText: '', pictureHash: '', run: null, gateDecision: 'prefiltered', gateReason: pf.reason, localTime: localLabel(tz, now) });
    // Written, then checked: the row holds the triggers, and a switch may have gone off since they were filtered.
    if ((await consentStamp(userId)) !== stampAtStart || (await consentedTriggers(userId, triggers)).length !== triggers.length) {
      await prisma.proactiveShadowRun.update({ where: { id: runId }, data: { triggerJson: '{}', gateReason: 'consent_off' } });
      return { outcome: 'dropped', reason: 'consent_off', runId };
    }
    return { outcome: 'prefiltered', reason: pf.reason, runId };
  }

  const picture = await compileLivingPicture(userId, now, pf.triggers);
  if (!picture) return { outcome: 'dropped', reason: 'no_user' };
  const gateFacts = async (at: Date) => {
    const [recentRows, sessions, mealDays] = await Promise.all([
      prisma.proactiveEvent.findMany({ where: { userId, createdAt: { gte: new Date(at.getTime() - 14 * 86_400_000) } }, select: { kind: true, topic: true, threadId: true, channel: true, createdAt: true, outcome: true } }),
      prisma.workoutLog.count({ where: { userId } }),
      prisma.mealEntry.findMany({ where: { userId }, select: { date: true }, distinct: ['date'], take: 10 }),
    ]);
    return { recent: recentRows.map((e): RecentEvent => ({ ...e, createdAt: e.createdAt.toISOString() })), sessions, mealDays: mealDays.length };
  };
  // Kept with the run so it can be replayed later against a changed prompt with no live reads.
  const snapshot: RunSnapshot = { picture: picture.data, tz: picture.tz, unit: picture.unit, tier: u.tier, prefs, hasPushToken: !!u.expoPushToken, startedAt: now.toISOString(), ...(await gateFacts(now)) };
  const registry = deps.registry ?? (await import('../agent/registry.js')).toolsFor(2);
  const run = await runProactive({
    picture, now, client: deps.client ?? anthropicClient(), executor: deps.executor ?? liveExecutor(registry), tools: proactiveToolDefs(registry),
    config: { model: pf.degrade === 'economy' ? cfg.economyModel : cfg.model, maxIterations: cfg.maxIterations, maxToolCalls: pf.degrade === 'full' ? cfg.maxToolCalls : 2, runTimeoutMs: cfg.runTimeoutMs },
    degrade: pf.degrade, deps: { provider: deps.provider },
    validate: (input, ledger) => formatProblem(input, ledger, { unit: picture.unit, tz: picture.tz }),
  });
  // A switch turned off while the model was thinking: this run saw data it may no longer use. Nothing is recorded or sent.
  /** True when every switch this run relied on is still on: none of the user's switches went off (the engine's and the coach's), and every trigger is still allowed. */
  const consentHolds = async () => {
    // Any flip of a companion switch since the start, including off and back on (which purged what this run read).
    if ((await consentStamp(userId)) !== stampAtStart) return false;
    const [c, a] = await Promise.all([readCompanionConsent(userId), readConsent(userId)]);
    if ((Object.keys(consentAtStart) as (keyof typeof consentAtStart)[]).some((k) => consentAtStart[k] && !c[k])) return false;
    if ((Object.keys(agentConsentAtStart) as (keyof typeof agentConsentAtStart)[]).some((k) => agentConsentAtStart[k] && !a[k])) return false;
    return (await consentedTriggers(userId, pf.triggers)).length === pf.triggers.length;
  };
  /** The row that stands for a run whose switch went off: the cost and the outcome, nothing it saw or wrote. */
  const redacted = () => recordRun({ userId, mode, triggers: [], pictureText: '', pictureHash: '', run, redact: true, gateDecision: 'rejected', gateReason: 'consent_off' });
  if (!(await consentHolds())) return { outcome: 'dropped', reason: 'consent_off', runId: await redacted() };
  /**
   * Write the run, then look at the switches once more. Written first so there is no gap between the last
   * check and the write: a switch that went off meanwhile blanks the row just written, and nothing is sent.
   */
  const record = async (i: Parameters<typeof recordRun>[0]): Promise<string> => {
    const id = await recordRun(i);
    if (await consentHolds()) return id;
    await prisma.proactiveShadowRun.update({ where: { id }, data: { triggerJson: '{}', pictureText: '', pictureHash: '', snapshotJson: '{}', toolTapeJson: '[]', modelOutputJson: '{}', renderedText: null, pushText: null, gateDecision: 'rejected', gateReason: 'consent_off' } });
    throw new ConsentWithdrawn(id);
  };
  const base = { userId, mode, triggers: pf.triggers, pictureText: picture.text, pictureHash: picture.hash, run, localTime: picture.data.now.local, snapshot } as const;

  if (run.decision === 'error' || run.decision === 'diverged') {
    const runId = await record({ ...base, gateDecision: 'error', gateReason: run.error ?? run.decision });
    return { outcome: 'error', reason: run.error, runId };
  }
  if (run.decision === 'silent') {
    const runId = await record({ ...base, gateDecision: 'silent', gateReason: run.silent?.category ?? null });
    return { outcome: 'silent', reason: run.silent?.category, runId };
  }

  const parsed = parseProposal(run.proposalInput ?? {});
  if (!parsed.ok) {
    const runId = await record({ ...base, gateDecision: 'rejected', gateReason: `proposal:${parsed.reason}` });
    return { outcome: 'rejected', reason: `proposal:${parsed.reason}`, runId };
  }
  const proposal = parsed.proposal;
  await deps.afterRun?.(userId);

  // The thread a follow-up names must be this user's; a made-up id is a rejection, not a lookup in someone else's data.
  let thread: { ignoredCount: number; mutedUntil: string | null; status: string } | null = null;
  if (proposal.threadId) {
    const t = await prisma.agentThread.findFirst({ where: { id: proposal.threadId, userId }, select: { ignoredCount: true, mutedUntil: true, status: true } });
    if (!t) {
      const runId = await record({ ...base, gateDecision: 'rejected', gateReason: 'proposal:unknown_thread' });
      return { outcome: 'rejected', reason: 'proposal:unknown_thread', runId };
    }
    thread = { ignoredCount: t.ignoredCount, mutedUntil: t.mutedUntil?.toISOString() ?? null, status: t.status };
  }

  const gateNow = clock.now();
  // Read again now: the morning read or another device may have sent something while the model was thinking.
  const [{ recent, sessions, mealDays }, after] = await Promise.all([gateFacts(gateNow), lastUserMsg()]);
  const g = finalGate({
    proposal, ledger: run.ledger, picture: picture.data, prefs, tier: u.tier, recent, sessions, mealDays, thread,
    now: gateNow, localHour: localClock(tz, gateNow).hour, runStartedAt: now,
    chatRunning: running(userId), userWroteSinceStart: (after?.id ?? null) !== (before?.id ?? null), hasPushToken: !!u.expoPushToken,
  });

  if (!g.allow) {
    const aborted = g.reason === 'aborted_user_active';
    const runId = await record({ ...base, gateDecision: aborted ? 'aborted_user_active' : 'rejected', gateReason: g.reason, renderedText: g.text ?? null });
    if (g.closeThread && proposal.threadId && mode === 'live') {
      const { updateThread, appendHistory } = await import('../proactive/threads.js');
      await updateThread(userId, proposal.threadId, { status: 'closed' }).catch(() => {});
      await appendHistory(proposal.threadId, 'Ignored twice: closed', gateNow).catch(() => {});
    }
    return { outcome: aborted ? 'aborted_user_active' : 'rejected', reason: g.reason, runId, text: g.text ?? null };
  }

  if (mode === 'shadow') {
    const runId = await record({ ...base, gateDecision: 'would_send', gateReason: g.pushReason, renderedText: g.text, pushText: g.pushText });
    return { outcome: 'would_send', runId, text: g.text };
  }

  const runId = await record({ ...base, gateDecision: 'sent', gateReason: g.pushReason, renderedText: g.text, pushText: g.pushText });
  const sink = deps.sink ?? liveSink;
  const d = await sink.deliver({ userId, proposal, text: g.text, pushText: g.pushText, receipts: g.receipts, runId, now: gateNow });
  if (!d.posted) {
    await prisma.proactiveShadowRun.update({ where: { id: runId }, data: { gateDecision: 'not_posted' } });
    return { outcome: 'not_posted', runId, text: g.text };
  }
  if (!d.pushed && g.pushText) await prisma.proactiveShadowRun.update({ where: { id: runId }, data: { pushText: null } });
  return { outcome: 'sent', runId, text: g.text };
}

// ── Jobs ─────────────────────────────────────────────────────────────────────

const BOUNDARY_KEY = 'time_boundary:hourly';

/** Pure: is `hour` one of the local hours at which a user gets a time-boundary wake-up? */
export const isBoundaryHour = (hour: number, hours: number[]) => hours.includes(hour);

/** Each hour: raise a time_boundary event for every engine user whose local hour is a boundary, spread by jitter. */
export async function runTimeBoundaries(clock: Clock = systemClock, random: () => number = Math.random): Promise<number> {
  if (!engineAnywhere()) return 0;
  const cfg = engineConfig();
  const now = clock.now();
  const users = await prisma.user.findMany({ where: { tier: { in: ['pro', 'enterprise'] } }, select: { id: true, email: true, prefsJson: true, timezone: true } });
  const { emitEvent } = await import('./events.js');
  let n = 0;
  for (const u of users) {
    const mode = engineModeFor(u);
    if (mode === 'off') continue;
    const tz = resolveTz(u.timezone);
    const hour = localClock(tz, now).hour;
    if (!isBoundaryHour(hour, cfg.boundaryHours)) continue;
    // What the morning read did for the users it no longer serves: yesterday's unanswered reach-outs count as ignored.
    if (mode === 'live') { const { markUnansweredIgnored } = await import('../proactive/deliver.js'); await markUnansweredIgnored(u.id, now).catch(() => {}); }
    const id = await emitEvent({ userId: u.id, type: 'time_boundary', payload: { hour }, dedupeKey: `tb:${u.id}:${localDate(tz, now)}:${hour}`, delayMs: Math.floor(random() * cfg.boundaryJitterMs) }, clock);
    if (id) n++;
  }
  return n;
}

function nextHour(now: Date): Date { const d = new Date(now); d.setUTCMinutes(0, 0, 0); return new Date(d.getTime() + 3_600_000); }

export function registerEngineJobs(): void {
  registerJobHandler('proactive_eval', async (job, clock) => {
    if (!job.userId) return 'no user';
    let payload: any = {};
    try { payload = JSON.parse(job.payloadJson); } catch { /* empty */ }
    // Filtered here as well as inside the evaluation, so a deferred wake-up is never re-queued with an event whose switch is off.
    const triggers: Trigger[] = await consentedTriggers(job.userId, Array.isArray(payload.triggers) ? payload.triggers : []);
    if (Array.isArray(payload.triggers) && payload.triggers.length && !triggers.length) return 'dropped:consent_off';
    const r = await evaluateWake(job.userId, triggers, clock, { deferred: payload.deferred === true });
    if (r.outcome === 'deferred' && r.deferMs) {
      // Waiting for the chat to go quiet is allowed once; waiting for this user's other run is not counted.
      const wasDeferred = payload.deferred === true || r.reason === 'user_active';
      // The user is in the chat: come back once, later. Events that arrive meanwhile fold into this job.
      await enqueueJob({ userId: job.userId, type: 'proactive_eval', dedupeKey: evalKey(job.userId), onConflict: 'debounce', runAt: new Date(clock.now().getTime() + r.deferMs), payload: { triggers, deferred: wasDeferred }, merge: (a, b) => ({ triggers: [...((a.triggers as Trigger[]) ?? []), ...((b.triggers as Trigger[]) ?? [])].filter((t, i, all) => all.findIndex((x) => x.eventId === t.eventId) === i), deferred: wasDeferred }) });
    }
    if (r.outcome === 'sent') await checkRollback(clock.now()).catch(() => {});
    return `${r.outcome}${r.reason ? `:${r.reason}` : ''}`;
  });
  registerJobHandler('time_boundary_sweep', async (_job, clock) => {
    const n = await runTimeBoundaries(clock);
    const now = clock.now();
    await enqueueJob({ type: 'time_boundary_sweep', dedupeKey: BOUNDARY_KEY, onConflict: 'keep', runAt: nextHour(now) });
    if (now.getUTCHours() === 9) { await pruneJobs(now); await pruneEvents(now); await pruneShadowRuns(now); }
    return `boundaries=${n}`;
  });
}

let poller: Poller | null = null;

/** Start the engine in this process. A no-op unless the engine is on for someone. */
export async function startEngine(clock: Clock = systemClock): Promise<Poller | null> {
  if (!engineAnywhere() || poller) return poller;
  const cfg = engineConfig();
  registerEngineJobs();
  try { (await import('./clocked.js')).registerClockedJobs(); } catch (err: any) { console.error('[companion] clocked jobs not registered:', err?.message ?? err); }
  await enqueueJob({ type: 'time_boundary_sweep', dedupeKey: BOUNDARY_KEY, onConflict: 'keep', runAt: nextHour(clock.now()) });
  poller = createPoller({ clock, concurrency: cfg.maxConcurrentRuns, intervalMs: 15_000 });
  console.log(`[companion] engine started (mode=${process.env.COMPANION_ENGINE ?? 'off'}, concurrency=${cfg.maxConcurrentRuns})`);
  return poller;
}

export function stopEngine(): void { poller?.stop(); poller = null; }
