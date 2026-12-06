// The record of every engine run: what woke it, the picture the model saw,
// each tool call and its answer (the tape), what the model decided, what the
// gate decided, the text that would have gone out, and what the run cost.
// Shadow mode is this table and nothing else. It is also what replay runs
// from and what the wake cap and the cost ceiling count.

import { prisma } from '../db.js';
import type { Trigger } from './events.js';
import type { RunOutput } from './runner.js';
import { costMicroUsd, PROMPT_VERSION } from './runner.js';
import { localDate, localDayStartUtc } from './time.js';

export type GateDecision = 'would_send' | 'sent' | 'rejected' | 'aborted_user_active' | 'silent' | 'prefiltered' | 'error' | 'diverged' | 'not_posted';

export interface RecordInput {
  userId: string;
  mode: 'shadow' | 'live' | 'replay' | 'test';
  triggers: Trigger[];
  pictureText: string;
  pictureHash: string;
  run: RunOutput | null;
  gateDecision: GateDecision;
  gateReason?: string | null;
  renderedText?: string | null;
  pushText?: string | null;
  localTime?: string;
  /** Picture data and gate context, for replay. */
  snapshot?: unknown;
  /** Keep the model usage and the outcome; store none of what the run saw or wrote. */
  redact?: boolean;
}

/** Cap what is stored per run so the table cannot grow without bound. */
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);

export async function recordRun(i: RecordInput): Promise<string> {
  const run = i.run;
  const decision = !run ? 'prefiltered' : run.decision === 'nudge' ? 'propose_nudge' : run.decision === 'silent' ? 'stay_silent' : run.decision;
  const row = await prisma.proactiveShadowRun.create({ data: {
    userId: i.userId, mode: i.mode,
    triggerJson: clip(JSON.stringify({ triggers: i.triggers, localTime: i.localTime ?? null }), 8000),
    pictureText: clip(i.pictureText, 12_000), pictureHash: i.pictureHash,
    snapshotJson: ((s) => (s.length <= 60_000 ? s : '{}'))(i.snapshot ? JSON.stringify(i.snapshot) : '{}'),
    toolTapeJson: run && !i.redact ? clip(JSON.stringify(run.ledger.tape().filter((t) => t.receiptId !== 'p0')), 120_000) : '[]',
    modelOutputJson: run && !i.redact ? clip(JSON.stringify({ silent: run.silent ?? null, proposal: run.proposalInput ?? null, toolsUsed: run.toolsUsed, iterations: run.iterations, error: run.error ?? null }), 16_000) : '{}',
    decision, gateDecision: i.gateDecision, gateReason: i.gateReason ?? null,
    renderedText: i.renderedText ?? null, pushText: i.pushText ?? null,
    model: run?.model ?? null, promptVersion: PROMPT_VERSION,
    inputTokens: run?.usage.inputTokens ?? 0, outputTokens: run?.usage.outputTokens ?? 0,
    cacheReadTokens: run?.usage.cacheReadTokens ?? 0, cacheCreationTokens: run?.usage.cacheCreationTokens ?? 0,
    costMicroUsd: run ? costMicroUsd(run.usage) : 0, latencyMs: run?.latencyMs ?? 0,
  } });
  return row.id;
}

/** Model runs made for this user on their local day (pre-filtered wake-ups cost nothing and do not count). */
export async function wakesToday(userId: string, tz: string, now: Date): Promise<number> {
  return prisma.proactiveShadowRun.count({ where: { userId, mode: { in: ['shadow', 'live'] }, decision: { not: 'prefiltered' }, createdAt: { gte: localDayStartUtc(tz, localDate(tz, now)) } } });
}

/** This calendar month's spend for the user, in millionths of a US dollar. */
export async function monthCostMicroUsd(userId: string, now: Date): Promise<number> {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const a = await prisma.proactiveShadowRun.aggregate({ where: { userId, mode: { in: ['shadow', 'live'] }, createdAt: { gte: start } }, _sum: { costMicroUsd: true } });
  return a._sum.costMicroUsd ?? 0;
}

export interface ShadowSummary { runs: number; prefiltered: number; silent: number; wouldSend: number; sent: number; rejected: number; errors: number; aborted: number; costUsd: number; costPerUserUsd: number; users: number; rejectReasons: Record<string, number>; silenceRate: number | null }

/** The numbers the go-live decision is made on. */
export async function shadowSummary(since: Date, until = new Date()): Promise<ShadowSummary> {
  const rows = await prisma.proactiveShadowRun.findMany({ where: { createdAt: { gte: since, lte: until }, mode: { in: ['shadow', 'live'] } }, select: { userId: true, decision: true, gateDecision: true, gateReason: true, costMicroUsd: true } });
  const n = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).length;
  const reasons: Record<string, number> = {};
  for (const r of rows) if (r.gateDecision === 'rejected' && r.gateReason) reasons[r.gateReason] = (reasons[r.gateReason] ?? 0) + 1;
  const users = new Set(rows.map((r) => r.userId)).size;
  const cost = rows.reduce((s, r) => s + r.costMicroUsd, 0) / 1_000_000;
  const modelRuns = n((r) => r.decision !== 'prefiltered');
  return {
    runs: rows.length, prefiltered: n((r) => r.decision === 'prefiltered'), silent: n((r) => r.decision === 'stay_silent'),
    wouldSend: n((r) => r.gateDecision === 'would_send'), sent: n((r) => r.gateDecision === 'sent'), rejected: n((r) => r.gateDecision === 'rejected'),
    errors: n((r) => r.gateDecision === 'error'), aborted: n((r) => r.gateDecision === 'aborted_user_active'),
    costUsd: Math.round(cost * 100) / 100, costPerUserUsd: users ? Math.round((cost / users) * 100) / 100 : 0, users, rejectReasons: reasons,
    silenceRate: modelRuns ? Math.round((n((r) => r.decision === 'stay_silent') / modelRuns) * 1000) / 1000 : null,
  };
}

export async function pruneShadowRuns(now: Date, keepDays = 45): Promise<number> {
  return (await prisma.proactiveShadowRun.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - keepDays * 86_400_000) }, reviewVerdict: null } })).count;
}
