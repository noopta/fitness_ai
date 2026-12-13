// End-to-end shadow smoke test for the companion engine, with the real model.
//
//   npm run proactive:smoke
//   npm run proactive:smoke -- --json smoke.json
//
// Builds a throwaway SQLite database, creates three made-up people in shadow
// mode, and puts each through a real moment using the same entry points
// production uses: a place crossing from the phone, a dated supply coming
// due, a meal log. The job runner picks the wake-ups up, the real model
// decides, the final gate runs, and each run is recorded. Then every recorded
// run is replayed from its own tape (testing plan, layer 3).
//
// It delivers nothing (shadow mode), touches no real database, and blocks the
// agent's loopback so nothing can reach a running API. Because of that block,
// the registry "read" tools fail in this run; the model works from the
// compiled picture and the place and calendar tools. Needs ANTHROPIC_API_KEY.
// Costs a few cents. Exits 1 if anything is delivered, a run errors, or a
// replay cannot run.

import { writeFileSync } from 'node:fs';
import { tempDatabase, blockLoopback } from '../src/companion/testing/harness.js';

const db = tempDatabase('smoke');
process.env.COMPANION_ENGINE = 'off';
process.env.COMPANION_SHADOW_USERS = '';
process.env.COMPANION_LIVE_USERS = '';
process.env.COMPANION_DEBOUNCE_SECONDS = '180';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'smoke_secret_key_at_least_32_chars_long!!';

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const EVENING = '2026-12-08T22:30:00Z'; // Tuesday 17:30 in Toronto
const AFTERNOON = '2026-12-08T20:00:00Z'; // Tuesday 15:00 in Toronto

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  const loopback = await blockLoopback();
  const { prisma } = await import('../src/db.js');
  const time = await import('../src/companion/time.js');
  const jobs = await import('../src/companion/jobs.js');
  const events = await import('../src/companion/events.js');
  const engine = await import('../src/companion/engine.js');
  const clocked = await import('../src/companion/clocked.js');
  const consent = await import('../src/companion/consent.js');
  const signals = await import('../src/companion/signals.js');
  const places = await import('../src/companion/places/provider.js');
  const { replayRun, summariseReplay, replayMarkdown } = await import('../src/companion/replay.js');
  const { engineConfig } = await import('../src/companion/flags.js');
  const { anthropicClient } = await import('../src/companion/runner.js');
  await import('../src/agent/toolkits/index.js');
  const registry = (await import('../src/agent/registry.js')).toolsFor(2);

  const WORK = { lat: 43.6452, lng: -79.3806 }, GYM = { lat: 43.6532, lng: -79.3832 }, HOME = { lat: 43.6629, lng: -79.3957 };
  const closes = (iso: string, min: number) => new Date(new Date(iso).getTime() + min * 60_000);
  const provider = places.fixtureProvider([
    { providerId: 'px1', name: 'Protein Kitchen', lat: 43.6468, lng: -79.3815, address: null, categories: ['restaurant'], openNow: true, closesAt: closes(EVENING, 180).toISOString() },
    { providerId: 'px2', name: 'Summit Supplements', lat: 43.6601, lng: -79.3925, address: null, categories: ['store'], openNow: true, closesAt: closes(AFTERNOON, 240).toISOString() },
  ]);
  const delivered: unknown[] = [];
  // Shadow users never reach a delivery sink. This one stands in for the live sink, so anything that tried to go out is caught, not sent.
  engine.setEngineDepsForTests({ registry, provider, sink: (async (d: unknown) => { delivered.push(d); return { delivered: false, reason: 'smoke' }; }) as any });
  engine.registerEngineJobs();
  clocked.registerClockedJobs();

  let n = 0;
  const person = async (name: string) => {
    const u = await prisma.user.create({ data: { name, email: `smoke${++n}@example.com`, emailVerified: true, timezone: 'America/Toronto', tier: 'pro', unitPreference: 'imperial', dailyCalorieTarget: 2600, coachProfile: JSON.stringify({ nutritionTargets: { calories: 2600, proteinG: 180 }, primaryGoal: 'build muscle' }) } });
    process.env.COMPANION_SHADOW_USERS = [process.env.COMPANION_SHADOW_USERS, u.id].filter(Boolean).join(',');
    // Three weeks of Tuesday / Thursday / Saturday sessions and daily meals.
    for (const d of ['2026-11-17', '2026-11-19', '2026-11-21', '2026-11-24', '2026-11-26', '2026-11-28', '2026-12-01', '2026-12-03', '2026-12-05']) await prisma.workoutLog.create({ data: { userId: u.id, date: d, title: 'Upper', exercises: '[]' } });
    for (let d = 1; d <= 7; d++) for (const m of ['Breakfast', 'Lunch', 'Dinner']) await prisma.mealEntry.create({ data: { userId: u.id, date: `2026-12-0${d}`, name: m, calories: 800, proteinG: 55, carbsG: 80, fatG: 25 } });
    return u;
  };
  const drain = async (clock: { now(): Date }) => { let ran = 0; for (const j of await jobs.claimDueJobs(clock.now(), 10)) { await jobs.runJob(j, clock as any); ran++; } return ran; };

  // 1. Leaves work on a training evening, well short on protein.
  const a = await person('Alex Smoke');
  await consent.setCompanionConsent(a.id, 'location_geofence', true);
  const work = await prisma.userPlace.create({ data: { userId: a.id, label: 'work', name: 'Office', ...WORK, geofenceEnabled: true } });
  await prisma.userPlace.create({ data: { userId: a.id, label: 'gym', name: 'Iron Works', ...GYM, geofenceEnabled: true } });
  await prisma.mealEntry.create({ data: { userId: a.id, date: '2026-12-08', name: 'Lunch', calories: 700, proteinG: 35, carbsG: 80, fatG: 20 } });
  const c1 = time.fixedClock(EVENING);
  const sig = await signals.acceptPlaceSignal(a.id, { placeId: work.id, transition: 'exited', occurredAt: new Date(c1.now().getTime() - 60_000).toISOString() }, c1);
  c1.advance(4 * 60_000);
  const ran1 = await drain(c1);

  // 2. A tub of creatine bought eight weeks ago comes due.
  const b = await person('Blair Smoke');
  await prisma.userPlace.create({ data: { userId: b.id, label: 'home', ...HOME } });
  const c2 = time.fixedClock(AFTERNOON);
  const supply = await clocked.trackSupply(b.id, { name: 'Creatine', containerSize: 60, dailyDose: 1, unit: 'servings', purchasedAt: new Date(c2.now().getTime() - 56 * 86_400_000), sourceQuote: 'picked up a tub of creatine' }, new Date(c2.now().getTime() - 56 * 86_400_000));
  const ran2 = await drain(c2);
  c2.advance(4 * 60_000);
  const ran2b = await drain(c2);

  // 3. An ordinary day: dinner logged, targets nearly met. The right answer is silence.
  const c = await person('Casey Smoke');
  const c3 = time.fixedClock('2026-12-08T23:30:00Z');
  for (const [m, kcal, p] of [['Breakfast', 800, 60], ['Lunch', 900, 60], ['Dinner', 800, 55]] as const) await prisma.mealEntry.create({ data: { userId: c.id, date: '2026-12-08', name: m, calories: kcal, proteinG: p, carbsG: 80, fatG: 25 } });
  await prisma.workoutLog.create({ data: { userId: c.id, date: '2026-12-08', title: 'Upper', exercises: '[]' } });
  await events.emitEvent({ userId: c.id, type: 'meal_logged', payload: { name: 'Dinner' } }, c3);
  c3.advance(4 * 60_000);
  const ran3 = await drain(c3);

  const runs = await prisma.proactiveShadowRun.findMany({ orderBy: { createdAt: 'asc' } });
  const sentEvents = await prisma.proactiveEvent.count();
  const names: Record<string, string> = { [a.id]: 'leaving work, protein short', [b.id]: 'creatine due', [c.id]: 'ordinary day' };
  console.log(`\nSignal accepted: ${JSON.stringify(sig)} · supply wake at ${supply.wakeAt?.toISOString() ?? 'none'} · jobs run: ${ran1} + ${ran2 + ran2b} + ${ran3}`);
  console.log(`Recorded runs: ${runs.length}`);
  for (const r of runs) console.log(`  ${names[r.userId] ?? r.userId}: mode=${r.mode} decision=${r.decision} gate=${r.gateDecision}${r.gateReason ? ` (${String(r.gateReason).slice(0, 90)})` : ''} cost=$${(r.costMicroUsd / 1e6).toFixed(3)}${r.renderedText ? `\n      → ${r.renderedText}` : ''}${r.pushText ? `\n      push: ${r.pushText}` : ''}`);

  // Layer 3: replay each recorded model run from its own tape.
  const cfg = engineConfig();
  const client = anthropicClient();
  const replayable = runs.filter((r: any) => r.decision === 'stay_silent' || r.decision === 'propose_nudge');
  const results = [];
  for (const row of replayable) results.push(await replayRun(row as any, { client, registry, config: { model: cfg.model, maxIterations: cfg.maxIterations, maxToolCalls: cfg.maxToolCalls, runTimeoutMs: cfg.runTimeoutMs } }));
  const report = summariseReplay(results);
  console.log(`\n${replayMarkdown(report, 'this smoke run')}`);
  for (const r of results) console.log(`  replay ${names[replayable.find((x: any) => x.id === r.runId)?.userId ?? ''] ?? r.runId}: ${r.status} · ${r.before.outcome} → ${r.after?.outcome ?? 'n/a'}${r.note ? ` (${r.note})` : ''}`);

  const problems: string[] = [];
  if (sentEvents || delivered.length) problems.push(`${sentEvents} message(s) were delivered in shadow mode`);
  if (runs.length < 3) problems.push(`expected a recorded run for each of 3 people, got ${runs.length}`);
  if (runs.some((r: any) => r.decision === 'error')) problems.push('a run ended in an error');
  if (runs.some((r: any) => r.mode !== 'shadow')) problems.push('a run was not in shadow mode');
  if (results.some((r) => r.status === 'error')) problems.push('a replay could not run');
  if (loopback.calls.some((u) => !/127\.0\.0\.1|localhost/.test(u))) problems.push('an unexpected outbound call was attempted');
  if (arg('json')) writeFileSync(arg('json')!, JSON.stringify({ runs: runs.map((r: any) => ({ who: names[r.userId], mode: r.mode, decision: r.decision, gateDecision: r.gateDecision, gateReason: r.gateReason, renderedText: r.renderedText, pushText: r.pushText, costMicroUsd: r.costMicroUsd, latencyMs: r.latencyMs })), replay: { report, results }, loopbackCallsBlocked: loopback.calls.length, problems }, null, 2));
  console.log(`\nLoopback calls blocked: ${loopback.calls.length}. ${problems.length ? `PROBLEMS: ${problems.join('; ')}` : 'No problems.'}`);
  await prisma.$disconnect();
  db.cleanup();
  process.exit(problems.length ? 1 : 0);
}

main().catch((err) => { console.error(err?.stack ?? err); try { db.cleanup(); } catch { /* already gone */ } process.exit(2); });
