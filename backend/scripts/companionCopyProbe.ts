// Shadow runs on a COPY of a real database, then replay of each run.
//
//   DATABASE_URL=file:/path/to/copy.db COMPANION_SHADOW_USERS=id1,id2 tsx scripts/companionCopyProbe.ts
//
// For each listed user it raises a few ordinary moments (a meal logged, a
// workout logged, the evening boundary) straight into the evaluation, in
// shadow mode, with the real model. It refuses to run against a database
// named dev.db, delivers nothing, and blocks the agent's loopback so no
// running API is reached (the registry read tools therefore fail; the model
// works from the compiled picture). Every recorded model run is then replayed
// from its own tape. Use it to see what the engine would say to real accounts
// before any of them has a would-send run in production.

import { blockLoopback, trigger } from '../src/companion/testing/harness.js';

async function main() {
  const url = process.env.DATABASE_URL ?? '';
  if (!url || /(^|\/)dev\.db$/.test(url)) throw new Error('Point DATABASE_URL at a copy, never at dev.db');
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  const listed = (process.env.COMPANION_SHADOW_USERS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!listed.length) throw new Error('COMPANION_SHADOW_USERS is empty');
  process.env.COMPANION_ENGINE = 'off';
  process.env.COMPANION_LIVE_USERS = '';
  const loopback = await blockLoopback();
  const { prisma } = await import('../src/db.js');
  const time = await import('../src/companion/time.js');
  const engine = await import('../src/companion/engine.js');
  const { replayRun, summariseReplay } = await import('../src/companion/replay.js');
  const { engineConfig } = await import('../src/companion/flags.js');
  const { anthropicClient } = await import('../src/companion/runner.js');
  await import('../src/agent/toolkits/index.js');
  const registry = (await import('../src/agent/registry.js')).toolsFor(2);
  // The list may hold ids or emails, as the flag allows.
  const users = (await prisma.user.findMany({ where: { OR: [{ id: { in: listed } }, { email: { in: listed.map((x) => x.toLowerCase()) } }] }, select: { id: true } })).map((u) => u.id);
  if (!users.length) throw new Error('None of the listed accounts exist in this database');
  const delivered: unknown[] = [];
  engine.setEngineDepsForTests({ registry, sink: (async (d: unknown) => { delivered.push(d); return { delivered: false, reason: 'probe' }; }) as any });

  // The wake cap and "recently raised" memory would stop later moments; each moment gets its own day-part.
  const now = new Date();
  const moments: [string, string, Record<string, unknown>][] = [
    ['meal logged', 'meal_logged', { name: 'Dinner' }],
    ['workout logged', 'workout_logged', {}],
    ['evening boundary', 'time_boundary', { hour: 17 }],
  ];
  const before = await prisma.proactiveShadowRun.count();
  const out: string[] = [];
  let i = 0;
  for (const userId of users) {
    i++;
    for (const [label, type, payload] of moments) {
      const clock = time.fixedClock(now.toISOString());
      const r = await engine.evaluateWake(userId, [trigger(type, new Date(now.getTime() - 60_000), payload)], clock);
      out.push(`  account ${i} · ${label}: ${r.outcome}${r.reason ? ` (${String(r.reason).slice(0, 80)})` : ''}${r.text ? `\n      → ${r.text}` : ''}`);
    }
  }
  const runs = await prisma.proactiveShadowRun.findMany({ orderBy: { createdAt: 'asc' }, skip: before });
  console.log(`Runs recorded on the copy: ${runs.length}`);
  for (const line of out) console.log(line);
  for (const r of runs) if (r.renderedText) console.log(`  would send: ${r.renderedText}${r.gateDecision !== 'would_send' ? ` [gate: ${r.gateDecision} ${r.gateReason ?? ''}]` : ''}`);

  const cfg = engineConfig();
  const replayable = runs.filter((r: any) => r.decision === 'stay_silent' || r.decision === 'propose_nudge');
  const results = [];
  for (const row of replayable) results.push(await replayRun(row as any, { client: anthropicClient(), registry, config: { model: cfg.model, maxIterations: cfg.maxIterations, maxToolCalls: cfg.maxToolCalls, runTimeoutMs: cfg.runTimeoutMs } }));
  const rep = summariseReplay(results);
  console.log(`\nReplay: ${JSON.stringify(rep).slice(0, 600)}`);
  for (const r of results) console.log(`  ${r.status} · ${r.before.outcome} → ${r.after?.outcome ?? 'n/a'}${r.note ? ` (${r.note})` : ''}${r.after?.text ? `\n      replayed: ${r.after.text}` : ''}`);
  const cost = runs.reduce((a: number, r: any) => a + (r.costMicroUsd ?? 0), 0) / 1e6;
  console.log(`\nDelivered: ${delivered.length}. Loopback calls blocked: ${loopback.calls.length}. Model cost of the runs: $${cost.toFixed(3)}.`);
  await prisma.$disconnect();
  process.exit(delivered.length ? 1 : 0);
}

main().catch((err) => { console.error(err?.stack ?? err); process.exit(2); });
