// Replay recorded companion runs against the current prompt and model.
//
//   npm run proactive:replay -- --since 14d
//   npm run proactive:replay -- --since 7d --limit 200 --model claude-sonnet-5 --out replay.md
//
// Reads ProactiveShadowRun (read-only), answers every tool call from the
// run's own tape, and sends nothing. A run whose new behaviour asks for a
// call the tape does not hold is reported as diverged and left out of the
// rates. Needs DATABASE_URL and ANTHROPIC_API_KEY. Run it before changing the
// prompt for everyone or moving users from shadow to live.

import { writeFileSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { prisma } from '../src/db.js';
import { replayMarkdown, replayRun, summariseReplay, type ReplayResult } from '../src/companion/replay.js';
import { engineConfig } from '../src/companion/flags.js';
import { TRUSTED_READS } from '../src/companion/tools.js';
import type { AgentTool } from '../src/agent/types.js';

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };

function sinceDate(raw: string): Date {
  const m = /^(\d+)([dh])$/.exec(raw);
  if (!m) throw new Error('--since takes a number of days or hours, for example 14d or 36h');
  return new Date(Date.now() - Number(m[1]) * (m[2] === 'd' ? 86_400_000 : 3_600_000));
}

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  const since = arg('since') ?? '14d';
  const limit = Math.min(2000, Math.max(1, Number(arg('limit')) || 300));
  const cfg = engineConfig();
  const model = arg('model') ?? cfg.model;
  const rows = await prisma.proactiveShadowRun.findMany({
    where: { createdAt: { gte: sinceDate(since) }, mode: { in: ['shadow', 'live'] }, decision: { in: ['stay_silent', 'propose_nudge'] } },
    orderBy: { createdAt: 'desc' }, take: limit,
    select: { id: true, userId: true, decision: true, gateDecision: true, gateReason: true, renderedText: true, toolTapeJson: true, snapshotJson: true, promptVersion: true, costMicroUsd: true },
  });
  console.log(`Replaying ${rows.length} runs from the last ${since} with ${model}`);
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2 });
  // The same tool definitions the live run offers; nothing here executes them (the tape answers).
  let registry: AgentTool[];
  try { await import('../src/agent/toolkits/index.js'); registry = (await import('../src/agent/registry.js')).toolsFor(2); }
  catch { registry = TRUSTED_READS.map((name) => ({ name, kind: 'read' as const, description: name, input_schema: { type: 'object' as const, properties: {} }, execute: async () => ({}) })); }

  const results: ReplayResult[] = [];
  for (const row of rows) {
    const r = await replayRun(row, { client, registry, config: { model, maxIterations: cfg.maxIterations, maxToolCalls: cfg.maxToolCalls, runTimeoutMs: cfg.runTimeoutMs } });
    results.push(r);
    if (r.status !== 'clean' || r.flipped) console.log(`${r.runId.slice(0, 8)}  ${r.status}${r.flipped ? `  ${r.before.outcome} → ${r.after?.outcome}` : ''}${r.note ? `  (${r.note})` : ''}`);
  }
  const report = summariseReplay(results);
  const md = replayMarkdown(report, `last ${since}`);
  if (arg('out')) writeFileSync(arg('out')!, md);
  if (arg('json')) writeFileSync(arg('json')!, JSON.stringify({ model, report, results }, null, 2));
  console.log(`\n${md}`);
  await prisma.$disconnect();
}

main().catch(async (err) => { console.error(err?.message ?? err); await prisma.$disconnect().catch(() => {}); process.exit(2); });
