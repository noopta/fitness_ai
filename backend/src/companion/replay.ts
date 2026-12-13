// Replay: run a recorded wake-up again with today's prompt and model, using
// only what was stored with it. The picture comes from the snapshot, every
// tool call is answered from the tape, and the gate sees the context it saw
// then. Nothing live is read and nothing is sent.
//
// If the new prompt asks for a tool call the tape does not hold, the run is
// marked "diverged" and kept out of the comparison: answering it from live
// data would compare two different days.

import type Anthropic from '@anthropic-ai/sdk';
import type { RunSnapshot } from './engine.js';
import { finalGate, formatProblem } from './finalGate.js';
import type { TapeEntry } from './ledger.js';
import { renderPicture } from './picture.js';
import { costMicroUsd, PROMPT_VERSION, runProactive, type RunConfig } from './runner.js';
import { parseProposal, proactiveToolDefs, tapeExecutor } from './tools.js';
import type { AgentTool } from '../agent/types.js';

export interface RecordedRun { id: string; userId: string; decision: string; gateDecision: string; gateReason: string | null; renderedText: string | null; toolTapeJson: string; snapshotJson: string; promptVersion: string | null; costMicroUsd: number }

export type Outcome = 'silent' | 'send' | 'rejected' | 'error';

export interface ReplayResult {
  runId: string;
  status: 'clean' | 'diverged' | 'unreplayable' | 'error';
  note?: string;
  before: { outcome: Outcome; text: string | null; reason: string | null };
  after?: { outcome: Outcome; text: string | null; reason: string | null; toolsUsed: string[]; costMicroUsd: number };
  flipped?: boolean;
}

/** Pure: a stored run's outcome in the three words the comparison uses. */
export function recordedOutcome(r: Pick<RecordedRun, 'decision' | 'gateDecision'>): Outcome {
  if (r.decision === 'stay_silent') return 'silent';
  if (r.gateDecision === 'would_send' || r.gateDecision === 'sent' || r.gateDecision === 'not_posted') return 'send';
  if (r.gateDecision === 'rejected' || r.gateDecision === 'aborted_user_active') return 'rejected';
  return 'error';
}

export async function replayRun(row: RecordedRun, opts: { client: Pick<Anthropic, 'messages'>; config: RunConfig; registry: AgentTool[] }): Promise<ReplayResult> {
  const before = { outcome: recordedOutcome(row), text: row.renderedText, reason: row.gateReason };
  let snap: RunSnapshot, tape: TapeEntry[];
  try { snap = JSON.parse(row.snapshotJson); tape = JSON.parse(row.toolTapeJson); } catch { return { runId: row.id, status: 'unreplayable', note: 'bad snapshot', before }; }
  if (!snap?.picture?.now || !Array.isArray(tape)) return { runId: row.id, status: 'unreplayable', note: 'no snapshot', before };

  const startedAt = new Date(snap.startedAt);
  const picture = { text: renderPicture(snap.picture), hash: '', data: snap.picture, tz: snap.tz, unit: snap.unit, tier: snap.tier, userId: row.userId };
  const run = await runProactive({ picture, now: startedAt, client: opts.client, executor: tapeExecutor(tape), tools: proactiveToolDefs(opts.registry), config: opts.config, validate: (input, ledger) => formatProblem(input, ledger, { unit: snap.unit, tz: snap.tz }) });
  if (run.decision === 'diverged') return { runId: row.id, status: 'diverged', note: run.error, before };
  if (run.decision === 'error') return { runId: row.id, status: 'error', note: run.error, before };
  const cost = costMicroUsd(run.usage);
  if (run.decision === 'silent') {
    const after = { outcome: 'silent' as const, text: null, reason: run.silent?.category ?? null, toolsUsed: run.toolsUsed, costMicroUsd: cost };
    return { runId: row.id, status: 'clean', before, after, flipped: before.outcome !== 'silent' };
  }
  const parsed = parseProposal(run.proposalInput ?? {});
  let after: NonNullable<ReplayResult['after']>;
  if (!parsed.ok) after = { outcome: 'rejected', text: null, reason: `proposal:${parsed.reason}`, toolsUsed: run.toolsUsed, costMicroUsd: cost };
  else {
    const g = finalGate({
      proposal: parsed.proposal, ledger: run.ledger, picture: snap.picture, prefs: snap.prefs, tier: snap.tier, recent: snap.recent, sessions: snap.sessions, mealDays: snap.mealDays,
      thread: null, now: new Date(startedAt.getTime() + 20_000), localHour: snap.picture.now.hour, runStartedAt: startedAt, chatRunning: false, userWroteSinceStart: false, hasPushToken: snap.hasPushToken,
    });
    after = g.allow ? { outcome: 'send', text: g.text, reason: null, toolsUsed: run.toolsUsed, costMicroUsd: cost } : { outcome: 'rejected', text: g.text ?? null, reason: g.reason, toolsUsed: run.toolsUsed, costMicroUsd: cost };
  }
  return { runId: row.id, status: 'clean', before, after, flipped: before.outcome !== after.outcome };
}

export interface ReplayReport {
  promptVersion: string; runs: number; clean: number; diverged: number; divergedRate: number; unreplayable: number; errors: number;
  silenceRateBefore: number | null; silenceRateAfter: number | null; silenceRateDelta: number | null;
  slotRejections: number; flips: { runId: string; from: Outcome; to: Outcome; before: string | null; after: string | null; reason: string | null }[];
  costUsd: number; costPerRunUsd: number;
}

/** Pure: the comparison. Diverged and unreplayable runs are counted and reported, never folded into the rates. */
export function summariseReplay(results: ReplayResult[]): ReplayReport {
  const clean = results.filter((r) => r.status === 'clean' && r.after);
  const rate = (n: number) => (clean.length ? Math.round((n / clean.length) * 1000) / 1000 : null);
  const sb = rate(clean.filter((r) => r.before.outcome === 'silent').length), sa = rate(clean.filter((r) => r.after!.outcome === 'silent').length);
  const cost = clean.reduce((s, r) => s + r.after!.costMicroUsd, 0) / 1_000_000;
  const diverged = results.filter((r) => r.status === 'diverged').length;
  return {
    promptVersion: PROMPT_VERSION, runs: results.length, clean: clean.length, diverged, divergedRate: results.length ? Math.round((diverged / results.length) * 1000) / 1000 : 0,
    unreplayable: results.filter((r) => r.status === 'unreplayable').length, errors: results.filter((r) => r.status === 'error').length,
    silenceRateBefore: sb, silenceRateAfter: sa, silenceRateDelta: sb != null && sa != null ? Math.round((sa - sb) * 1000) / 1000 : null,
    slotRejections: clean.filter((r) => r.after!.outcome === 'rejected' && /^(slot|proposal):/.test(r.after!.reason ?? '')).length,
    flips: clean.filter((r) => r.flipped && (r.before.outcome === 'silent' || r.after!.outcome === 'silent' || r.before.outcome === 'send' || r.after!.outcome === 'send')).map((r) => ({ runId: r.runId, from: r.before.outcome, to: r.after!.outcome, before: r.before.text, after: r.after!.text, reason: r.after!.reason })),
    costUsd: Math.round(cost * 10_000) / 10_000, costPerRunUsd: clean.length ? Math.round((cost / clean.length) * 10_000) / 10_000 : 0,
  };
}

export function replayMarkdown(r: ReplayReport, since: string): string {
  const pct = (n: number | null) => (n == null ? 'n/a' : `${Math.round(n * 1000) / 10}%`);
  const L = [
    `# Companion engine replay (${since})`, '',
    `Prompt version: ${r.promptVersion}`, '',
    `| | |`, `|---|---|`,
    `| Recorded runs | ${r.runs} |`, `| Replayed cleanly | ${r.clean} |`, `| Diverged (asked for a tool call not on the tape) | ${r.diverged} (${pct(r.divergedRate)}) |`,
    `| Not replayable (no snapshot) | ${r.unreplayable} |`, `| Errors | ${r.errors} |`,
    `| Silence rate, recorded | ${pct(r.silenceRateBefore)} |`, `| Silence rate, replayed | ${pct(r.silenceRateAfter)} |`, `| Change | ${r.silenceRateDelta == null ? 'n/a' : `${r.silenceRateDelta > 0 ? '+' : ''}${Math.round(r.silenceRateDelta * 1000) / 10} points`} |`,
    `| Rejected by the slot or proposal checks | ${r.slotRejections} |`, `| Model cost of this replay | $${r.costUsd} ($${r.costPerRunUsd} a run) |`, '',
    'Rates cover the cleanly replayed runs only. Diverged runs are not comparable and are left out.', '',
    `## Runs whose outcome changed (${r.flips.length})`, '',
  ];
  for (const f of r.flips) L.push(`- \`${f.runId.slice(0, 8)}\` ${f.from} → ${f.to}${f.reason ? ` (${f.reason})` : ''}`, `  - recorded: ${f.before ?? '(nothing)'}`, `  - replayed: ${f.after ?? '(nothing)'}`);
  if (!r.flips.length) L.push('None.');
  return L.join('\n');
}
