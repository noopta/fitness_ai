// Companion engine, Layer 1 over a real temporary SQLite database. No model
// calls (the Anthropic client is scripted), no network, and the agent
// loopback is blocked so nothing can reach the live API port.

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { tempDatabase, blockLoopback, scriptedClient, silent, nudge, trigger } from '../companion/testing/harness.js';

const db = tempDatabase('engine');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_secret_key_at_least_32_chars_long!!';
process.env.AGENT_ENABLED = 'true';
process.env.UI_V2_ENABLED = '1';
process.env.PROACTIVE_V2_ENABLED = '1';
process.env.COMPANION_ENGINE = 'off';
process.env.OUTBOUND_MESSAGING = process.env.OUTBOUND_MESSAGING ?? '1';

let prisma: any;
let events: typeof import('../companion/events.js');
let jobs: typeof import('../companion/jobs.js');
let engine: typeof import('../companion/engine.js');
let clocked: typeof import('../companion/clocked.js');
let consent: typeof import('../companion/consent.js');
let signals: typeof import('../companion/signals.js');
let shadow: typeof import('../companion/shadow.js');
let delivery: typeof import('../companion/delivery.js');
let time: typeof import('../companion/time.js');
let places: typeof import('../companion/places/provider.js');
let turnRun: typeof import('../agent/turnRun.js');
let loopback: { calls: string[] };

const NOON = '2026-12-05T17:00:00Z'; // noon in Toronto
let n = 0;
async function mkUser(mode: 'off' | 'shadow' | 'live', over: Record<string, unknown> = {}) {
  const email = `c${++n}@example.com`;
  const u = await prisma.user.create({ data: { name: 'Sam Test', email, emailVerified: true, timezone: 'America/Toronto', tier: 'pro', unitPreference: 'imperial', dailyCalorieTarget: 2600, coachProfile: JSON.stringify({ nutritionTargets: { calories: 2600, proteinG: 180 } }), ...over } });
  const add = (k: string) => { process.env[k] = [process.env[k], u.id].filter(Boolean).join(','); };
  if (mode === 'shadow') add('COMPANION_SHADOW_USERS');
  if (mode === 'live') add('COMPANION_LIVE_USERS');
  return u;
}
const seedHistory = async (userId: string) => {
  for (let i = 0; i < 7; i++) await prisma.workoutLog.create({ data: { userId, date: `2026-11-${String(10 + i).padStart(2, '0')}`, title: 'Session', exercises: '[]' } }).catch(async () => { await prisma.workoutLog.create({ data: { userId, date: `2026-11-${String(10 + i).padStart(2, '0')}`, title: 'Session' } }); });
  for (let i = 0; i < 4; i++) await prisma.mealEntry.create({ data: { userId, date: `2026-12-0${i + 1}`, name: 'Meal', calories: 500, proteinG: 30, carbsG: 50, fatG: 15 } });
};
const pendingEval = (userId: string) => prisma.scheduledJob.findMany({ where: { userId, type: 'proactive_eval', status: 'pending' } });
const fresh = (clock: { now(): Date }, type = 'meal_logged', payload: Record<string, unknown> = {}) => [trigger(type, new Date(clock.now().getTime() - 60_000), payload)];

beforeAll(async () => {
  prisma = (await import('../db.js')).prisma;
  loopback = await blockLoopback();
  events = await import('../companion/events.js');
  jobs = await import('../companion/jobs.js');
  engine = await import('../companion/engine.js');
  clocked = await import('../companion/clocked.js');
  consent = await import('../companion/consent.js');
  signals = await import('../companion/signals.js');
  shadow = await import('../companion/shadow.js');
  delivery = await import('../companion/delivery.js');
  time = await import('../companion/time.js');
  places = await import('../companion/places/provider.js');
  turnRun = await import('../agent/turnRun.js');
}, 120_000);

afterAll(async () => { await prisma?.$disconnect?.(); db.cleanup(); });

beforeEach(() => { engine.setEngineDepsForTests({}); turnRun.resetRunsForTests(); jobs._resetJobHandlersForTests(); });

describe('isolation', () => {
  it('runs on a temporary database and cannot reach the API port', async () => {
    expect(process.env.DATABASE_URL).toMatch(/companion-engine-/);
    const { callApi } = await import('../agent/loopback.js');
    const u = await mkUser('off');
    await expect(callApi(u.id, 'GET', '/api/health')).rejects.toThrow(/loopback blocked/);
    expect(loopback.calls.length).toBe(1);
  });
});

describe('events → one debounced wake-up', () => {
  it('records nothing for a user the engine is off for', async () => {
    const u = await mkUser('off');
    expect(await events.emitEvent({ userId: u.id, type: 'meal_logged' }, time.fixedClock(NOON))).toBeNull();
    expect(await prisma.domainEvent.count({ where: { userId: u.id } })).toBe(0);
  });

  it('four rapid meal logs become one job carrying four triggers, pushed out but never past the limit', async () => {
    const u = await mkUser('shadow');
    const clock = time.fixedClock(NOON);
    for (let i = 0; i < 4; i++) { await events.emitEvent({ userId: u.id, type: 'meal_logged', payload: { mealId: `m${i}` } }, clock); clock.advance(20_000); }
    const pending = await pendingEval(u.id);
    expect(pending).toHaveLength(1);
    expect(JSON.parse(pending[0].payloadJson).triggers).toHaveLength(4);
    // Last event at +60 s, debounce 180 s → runs at +240 s.
    expect(pending[0].runAt.toISOString()).toBe('2026-12-05T17:04:00.000Z');
    expect(await prisma.domainEvent.count({ where: { userId: u.id } })).toBe(4);
    // A steady stream cannot postpone it forever.
    for (let i = 0; i < 40; i++) { clock.advance(60_000); await events.emitEvent({ userId: u.id, type: 'meal_logged', payload: { mealId: `x${i}` } }, clock); }
    const after = (await pendingEval(u.id))[0];
    expect(after.runAt.getTime() - after.createdAt.getTime()).toBeLessThanOrEqual(600_000 + 1000);
  });

  it('arriving and leaving within a minute cancels the wake-up (a drive-by)', async () => {
    const u = await mkUser('shadow');
    const clock = time.fixedClock(NOON);
    await consent.setCompanionConsent(u.id, 'location_geofence', true);
    await events.emitEvent({ userId: u.id, type: 'place_transition', payload: { placeId: 'gym', transition: 'entered' } }, clock);
    expect(await pendingEval(u.id)).toHaveLength(1);
    clock.advance(60_000);
    await events.emitEvent({ userId: u.id, type: 'place_transition', payload: { placeId: 'gym', transition: 'exited' } }, clock);
    expect(await pendingEval(u.id)).toHaveLength(0);
    expect(await prisma.scheduledJob.count({ where: { userId: u.id, status: 'cancelled' } })).toBe(1);
  });

  it('the same event sent twice is recorded once', async () => {
    const u = await mkUser('shadow');
    const clock = time.fixedClock(NOON);
    const a = await events.emitEvent({ userId: u.id, type: 'workout_ended', dedupeKey: `wk:${u.id}:x` }, clock);
    const b = await events.emitEvent({ userId: u.id, type: 'workout_ended', dedupeKey: `wk:${u.id}:x` }, clock);
    expect(a).toBeTruthy(); expect(b).toBeNull();
    expect(JSON.parse((await pendingEval(u.id))[0].payloadJson).triggers).toHaveLength(1);
  });
});

describe('the job poller', () => {
  it('ten wake-ups due at once never run more than two at a time, and all finish', async () => {
    const clock = time.fixedClock('2026-12-05T12:00:00Z');
    let live = 0, peak = 0, done = 0;
    jobs.registerJobHandler('test_wake', async () => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 25)); live--; done++; });
    for (let i = 0; i < 10; i++) await jobs.enqueueJob({ type: 'test_wake', runAt: new Date('2026-12-05T11:59:00Z'), payload: { i } });
    const poller = jobs.createPoller({ clock, concurrency: 2, types: ['test_wake'] });
    for (let i = 0; i < 40 && done < 10; i++) { await poller.tick(); await new Promise((r) => setTimeout(r, 15)); }
    await poller.idle();
    expect(done).toBe(10);
    expect(peak).toBe(2);
    expect(poller.peak()).toBe(2);
  });

  it('a failing job is retried with a delay, then marked failed; a job is never claimed twice', async () => {
    const clock = time.fixedClock('2026-12-05T12:00:00Z');
    let runs = 0;
    jobs.registerJobHandler('test_fail', async () => { runs++; throw new Error('boom'); });
    const id = await jobs.enqueueJob({ type: 'test_fail', runAt: clock.now() });
    const [a, b] = await Promise.all([jobs.claimDueJobs(clock.now(), 5, ['test_fail']), jobs.claimDueJobs(clock.now(), 5, ['test_fail'])]);
    expect(a.length + b.length).toBe(1);
    await jobs.runJob([...a, ...b][0], clock);
    let row = await prisma.scheduledJob.findUnique({ where: { id } });
    expect(row.status).toBe('pending');
    expect(row.runAt.getTime()).toBeGreaterThan(clock.now().getTime());
    for (let i = 0; i < 4; i++) { clock.advance(3_600_000); for (const j of await jobs.claimDueJobs(clock.now(), 5, ['test_fail'])) await jobs.runJob(j, clock); }
    row = await prisma.scheduledJob.findUnique({ where: { id } });
    expect(row.status).toBe('failed');
    expect(runs).toBe(jobs.MAX_ATTEMPTS);
  });

  it('takes over a job whose process died mid-run', async () => {
    const clock = time.fixedClock('2026-12-05T12:00:00Z');
    jobs.registerJobHandler('test_orphan', async () => 'ok');
    const id = await jobs.enqueueJob({ type: 'test_orphan', runAt: clock.now() });
    expect(await jobs.claimDueJobs(clock.now(), 1, ['test_orphan'])).toHaveLength(1);
    expect(await jobs.claimDueJobs(clock.now(), 1, ['test_orphan'])).toHaveLength(0);
    clock.advance(jobs.LOCK_MS + 1000);
    const again = await jobs.claimDueJobs(clock.now(), 1, ['test_orphan']);
    expect(again.map((j) => j.id)).toEqual([id]);
  });
});

describe('one wake-up, start to finish', () => {
  it('shadow: records what it would have sent; nothing is delivered and no cap is used', async () => {
    const u = await mkUser('shadow');
    await seedHistory(u.id);
    const clock = time.fixedClock(NOON);
    const model = scriptedClient([nudge()]);
    const sink = delivery.memorySink();
    engine.setEngineDepsForTests({ client: model.client, registry: [], sink });
    const r = await engine.evaluateWake(u.id, fresh(clock), clock);
    expect(r.outcome).toBe('would_send');
    expect(r.text).toBe('You have 180 g of protein left today. Want an idea for dinner?');
    expect(sink.sent).toHaveLength(0);
    expect(await prisma.proactiveEvent.count({ where: { userId: u.id } })).toBe(0);
    expect(await prisma.agentMessage.count({ where: { userId: u.id } })).toBe(0);
    const run = await prisma.proactiveShadowRun.findUnique({ where: { id: r.runId } });
    expect(run).toMatchObject({ mode: 'shadow', decision: 'propose_nudge', gateDecision: 'would_send', inputTokens: 1000, outputTokens: 100 });
    expect(run.costMicroUsd).toBeGreaterThan(0);
    expect(run.pictureText).toContain('FUEL TODAY');
    // The model was given the picture and only the allowed tools.
    const req = model.requests[0];
    expect(req.messages[0].content).toContain('WHY YOU WERE WOKEN: a meal was logged');
    expect(req.tools.map((t: any) => t.name)).toEqual(['find_options', 'search_places', 'get_travel_time', 'get_calendar_windows', 'stay_silent', 'propose_nudge']);
  });

  it('silence is recorded as silence', async () => {
    const u = await mkUser('shadow');
    const clock = time.fixedClock(NOON);
    engine.setEngineDepsForTests({ client: scriptedClient([silent('gap is small', 'nothing_useful')]).client, registry: [] });
    const r = await engine.evaluateWake(u.id, fresh(clock), clock);
    expect(r).toMatchObject({ outcome: 'silent', reason: 'nothing_useful' });
    expect(await prisma.proactiveShadowRun.findUnique({ where: { id: r.runId } })).toMatchObject({ decision: 'stay_silent', gateDecision: 'silent' });
  });

  it('a stale watch workout and quiet hours stop before the model, in the user\'s local time', async () => {
    const u = await mkUser('shadow', { timezone: 'America/Los_Angeles' });
    const model = scriptedClient([nudge()]);
    engine.setEngineDepsForTests({ client: model.client, registry: [] });
    const clock = time.fixedClock('2026-12-05T20:00:00Z'); // noon in Los Angeles
    const stale = [trigger('workout_ended', new Date(clock.now().getTime() - 50 * 60_000))];
    expect(await engine.evaluateWake(u.id, stale, clock)).toMatchObject({ outcome: 'prefiltered', reason: 'stale' });
    // 06:30 UTC is 10:30 pm the day before in Los Angeles: quiet. A UTC reading would call it morning.
    clock.set('2026-12-06T06:30:00Z');
    expect(await engine.evaluateWake(u.id, fresh(clock), clock)).toMatchObject({ outcome: 'prefiltered', reason: 'quiet_hours' });
    // 15:30 UTC is 7:30 am in Los Angeles: quiet hours have just ended.
    clock.set('2026-12-06T15:30:00Z');
    expect((await engine.evaluateWake(u.id, fresh(clock), clock)).outcome).toBe('rejected'); // sparse data: no history seeded
    expect(model.calls()).toBe(1);
  });

  it('a free account and a user the engine is off for never reach the model or the log', async () => {
    const free = await mkUser('shadow', { tier: 'free' });
    const off = await mkUser('off');
    const model = scriptedClient([nudge()]);
    engine.setEngineDepsForTests({ client: model.client, registry: [] });
    const clock = time.fixedClock(NOON);
    expect(await engine.evaluateWake(free.id, fresh(clock), clock)).toMatchObject({ outcome: 'dropped', reason: 'free_tier' });
    expect(await engine.evaluateWake(off.id, fresh(clock), clock)).toMatchObject({ outcome: 'dropped', reason: 'engine_off' });
    expect(model.calls()).toBe(0);
    expect(await prisma.proactiveShadowRun.count({ where: { userId: { in: [free.id, off.id] } } })).toBe(0);
  });

  it('holds the daily wake cap on the user\'s local day', async () => {
    const u = await mkUser('shadow');
    const clock = time.fixedClock(NOON);
    const model = scriptedClient([silent()]);
    engine.setEngineDepsForTests({ client: model.client, registry: [] });
    for (let i = 0; i < 5; i++) expect((await engine.evaluateWake(u.id, fresh(clock), clock)).outcome).toBe('silent');
    expect(await engine.evaluateWake(u.id, fresh(clock), clock)).toMatchObject({ outcome: 'prefiltered', reason: 'daily_wake_cap' });
    expect(model.calls()).toBe(5);
  });
});

describe('chat always comes first', () => {
  it('defers while a chat turn is running and never takes the chat lock', async () => {
    const u = await mkUser('shadow');
    await seedHistory(u.id);
    const clock = time.fixedClock(NOON);
    const model = scriptedClient([nudge()]);
    engine.setEngineDepsForTests({ client: model.client, registry: [] });
    const chat = turnRun.startRun(u.id, 'hello');
    expect(chat).not.toBeNull();
    expect(await engine.evaluateWake(u.id, fresh(clock), clock)).toMatchObject({ outcome: 'deferred', reason: 'user_active' });
    expect(model.calls()).toBe(0);
    turnRun.finishRun(chat!);
    // The engine's own run leaves the lock free: a chat turn starting during or after it is never refused.
    let lockedDuringRun = true;
    engine.setEngineDepsForTests({ client: model.client, registry: [], afterRun: () => { const r = turnRun.startRun(u.id, 'mid-run'); lockedDuringRun = r === null; if (r) turnRun.finishRun(r); } });
    await engine.evaluateWake(u.id, fresh(clock), clock);
    expect(lockedDuringRun).toBe(false);
    expect(turnRun.startRun(u.id, 'after')).not.toBeNull();
  });

  it('a deferred wake-up is re-queued once and dropped if the user is still there', async () => {
    const u = await mkUser('shadow');
    const clock = time.fixedClock(NOON);
    engine.setEngineDepsForTests({ client: scriptedClient([silent()]).client, registry: [], chatRunning: () => true });
    engine.registerEngineJobs();
    await events.emitEvent({ userId: u.id, type: 'meal_logged' }, clock);
    clock.advance(200_000);
    for (const j of await jobs.claimDueJobs(clock.now(), 5, ['proactive_eval'])) await jobs.runJob(j, clock);
    const requeued = await pendingEval(u.id);
    expect(requeued).toHaveLength(1);
    expect(JSON.parse(requeued[0].payloadJson).deferred).toBe(true);
    clock.advance(6 * 60_000);
    for (const j of await jobs.claimDueJobs(clock.now(), 5, ['proactive_eval'])) await jobs.runJob(j, clock);
    expect(await pendingEval(u.id)).toHaveLength(0);
    const last = await prisma.proactiveShadowRun.findFirst({ where: { userId: u.id }, orderBy: { createdAt: 'desc' } });
    expect(last).toMatchObject({ gateDecision: 'prefiltered', gateReason: 'user_active' });
  });

  it('a message from the user while the model is thinking throws the result away', async () => {
    const u = await mkUser('live');
    await seedHistory(u.id);
    const clock = time.fixedClock(NOON);
    const sink = delivery.memorySink();
    engine.setEngineDepsForTests({ client: scriptedClient([nudge()]).client, registry: [], sink, afterRun: async (userId) => { await prisma.agentMessage.create({ data: { userId, seq: 1, role: 'user', text: 'hey', at: new Date().toISOString() } }); } });
    // Their previous message was long ago, so the pre-filter lets the run start.
    const r = await engine.evaluateWake(u.id, fresh(clock), clock);
    expect(r).toMatchObject({ outcome: 'aborted_user_active' });
    expect(sink.sent).toHaveLength(0);
    expect(await prisma.proactiveShadowRun.findUnique({ where: { id: r.runId } })).toMatchObject({ gateDecision: 'aborted_user_active' });
  });
});

describe('live delivery and the shared caps', () => {
  it('live: posts the question as an Ask card in chat, recorded under engine v2 with its run', async () => {
    const u = await mkUser('live');
    await seedHistory(u.id);
    const clock = time.fixedClock(NOON);
    engine.setEngineDepsForTests({ client: scriptedClient([nudge()]).client, registry: [] });
    const r = await engine.evaluateWake(u.id, fresh(clock), clock);
    expect(r.outcome).toBe('sent');
    const ev = await prisma.proactiveEvent.findFirst({ where: { userId: u.id, channel: 'chat' } });
    expect(ev).toMatchObject({ engine: 'v2', runId: r.runId, topic: 'protein gap', kind: 'checkin', text: 'You have 180 g of protein left today. Want an idea for dinner?' });
    expect(ev.cardId).toBeTruthy();
    const msg = await prisma.agentMessage.findFirst({ where: { userId: u.id, role: 'assistant' } });
    expect(msg.text).toBe(ev.text);
    expect(msg.origin).toBe('anakin');
    const card = await prisma.agentCard.findUnique({ where: { id: ev.cardId } });
    expect(card.fn).toBe('PRO-01');
    expect(await prisma.proactiveEvent.count({ where: { userId: u.id, channel: 'push' } })).toBe(0);
  });

  it('the morning read\'s reach-outs count against the engine\'s cap, and the same topic is not raised twice in a day', async () => {
    const u = await mkUser('live');
    await seedHistory(u.id);
    const clock = time.fixedClock(NOON);
    const sink = delivery.memorySink();
    engine.setEngineDepsForTests({ client: scriptedClient([nudge()]).client, registry: [], sink });
    const at = new Date(clock.now().getTime() - 3 * 3_600_000);
    for (const topic of ['sleep', 'bench']) await prisma.proactiveEvent.create({ data: { userId: u.id, kind: 'checkin', topic, channel: 'chat', text: 'q?', createdAt: at } });
    expect((await engine.evaluateWake(u.id, fresh(clock), clock)).outcome).toBe('sent');
    await prisma.proactiveEvent.create({ data: { userId: u.id, kind: 'checkin', topic: 'protein gap', channel: 'chat', text: sink.sent[0].text, engine: 'v2', createdAt: clock.now() } });
    // Three sent today (two by the morning read, one by the engine): the cap of three is reached.
    expect(await engine.evaluateWake(u.id, fresh(clock), clock)).toMatchObject({ outcome: 'rejected', reason: 'recently_raised' });
    engine.setEngineDepsForTests({ client: scriptedClient([nudge({ topic: 'evening plan' })]).client, registry: [], sink });
    expect(await engine.evaluateWake(u.id, fresh(clock), clock)).toMatchObject({ outcome: 'rejected', reason: 'daily_cap' });
    expect(sink.sent).toHaveLength(1);
  });

  it('the morning read skips a user the engine delivers for, and still serves the others', async () => {
    const liveUser = await mkUser('live');
    const shadowUser = await mkUser('shadow');
    await engine.clearEngineHold();
    const sweep = await import('../proactive/sweep.js');
    sweep.resetSweepForTests();
    // 7 am in Toronto. The reasoner is stubbed: the sweep's count says who it looked at.
    const complete = async () => '{"candidates":[]}';
    const out = await sweep.runProactiveHour(new Date('2026-12-05T12:00:00Z'), { complete: complete as any });
    const flags = await import('../companion/flags.js');
    const pros = await prisma.user.findMany({ where: { tier: { in: ['pro', 'enterprise'] }, timezone: 'America/Toronto' }, select: { id: true, email: true, prefsJson: true } });
    const live = pros.filter((p: any) => flags.engineModeFor(p) === 'live');
    expect(live.map((p: any) => p.id)).toContain(liveUser.id);
    expect(pros.map((p: any) => p.id)).toContain(shadowUser.id);
    // Everyone due except the users the engine delivers for.
    expect(out.evaluated).toBe(pros.length - live.length);
    // Run again with the engine's lists cleared: the same hour would now include them.
    sweep.resetSweepForTests();
    const saved = process.env.COMPANION_LIVE_USERS;
    process.env.COMPANION_LIVE_USERS = '';
    const all = await sweep.runProactiveHour(new Date('2026-12-05T12:00:00Z'), { complete: complete as any });
    process.env.COMPANION_LIVE_USERS = saved;
    expect(all.evaluated).toBe(pros.length);
    // While live delivery is on hold the engine sends nothing, so its live users get the morning read back.
    await engine.setEngineHold('test');
    sweep.resetSweepForTests();
    const held = await sweep.runProactiveHour(new Date('2026-12-05T12:00:00Z'), { complete: complete as any });
    await engine.clearEngineHold();
    expect(held.evaluated).toBe(pros.length);
  });

  it('lock screen: a health or food detail never goes to push; it stays in the chat card', async () => {
    const u = await mkUser('live', { expoPushToken: 'ExponentPushToken[test]' });
    await seedHistory(u.id);
    const clock = time.fixedClock(NOON);
    const sink = delivery.memorySink();
    engine.setEngineDepsForTests({ client: scriptedClient([nudge({ valid_for_min: 60, push_line: 'You are short on protein, eat now' })]).client, registry: [], sink });
    const r = await engine.evaluateWake(u.id, fresh(clock), clock);
    expect(r.outcome).toBe('sent');
    // Whatever the model wrote, the lock screen gets the fixed line.
    expect(sink.sent[0].pushText).toBe('Your coach has a quick question for you.');
    expect(sink.sent[0].text).toContain('180 g of protein');
    engine.setEngineDepsForTests({ client: scriptedClient([nudge({ topic: 'tonight', valid_for_min: 60, push_line: 'Quick one before your evening gets going.' })]).client, registry: [], sink });
    await engine.evaluateWake(u.id, fresh(clock), clock);
    expect(sink.sent[1].pushText).toBe('Your coach has a quick question for you.');
  });

  it('food suggestions off: the message is rejected and nothing is sent', async () => {
    const u = await mkUser('live');
    await seedHistory(u.id);
    await consent.setCompanionConsent(u.id, 'proactive_food_nudges', false);
    const clock = time.fixedClock(NOON);
    const sink = delivery.memorySink();
    const model = scriptedClient([nudge()]);
    engine.setEngineDepsForTests({ client: model.client, registry: [], sink });
    expect(await engine.evaluateWake(u.id, fresh(clock), clock)).toMatchObject({ outcome: 'rejected', reason: 'food_nudges_off' });
    expect(model.requests[0].messages[0].content).toContain('FOOD SUGGESTIONS ARE OFF');
    expect(sink.sent).toHaveLength(0);
  });

  it('a made-up number, a foreign thread id and a model that asks for a safety send are all rejected', async () => {
    const u = await mkUser('live');
    const other = await mkUser('live');
    await seedHistory(u.id);
    const theirs = await prisma.agentThread.create({ data: { userId: other.id, kind: 'event', title: 'Their race', checkBackAt: '2026-12-05' } });
    const clock = time.fixedClock(NOON);
    const sink = delivery.memorySink();
    const run = async (call: any) => { engine.setEngineDepsForTests({ client: scriptedClient([call]).client, registry: [], sink }); return engine.evaluateWake(u.id, fresh(clock), clock); };
    expect(await run(nudge({ template: 'You have 40 g left. Want an idea?', slots: [] }))).toMatchObject({ outcome: 'rejected', reason: 'slot:raw_digit' });
    expect(await run(nudge({ kind: 'followup', thread_id: theirs.id }))).toMatchObject({ outcome: 'rejected', reason: 'proposal:unknown_thread' });
    expect(await run(nudge({ kind: 'safety' }))).toMatchObject({ outcome: 'rejected', reason: 'proposal:bad_kind' });
    expect(await run(nudge({ slots: [{ name: 'left', receipt: 'r9', field: 'x', format: 'grams' }] }))).toMatchObject({ outcome: 'rejected', reason: 'slot:no_receipt:r9' });
    expect(sink.sent).toHaveLength(0);
  });
});

describe('options: one record per option, joined in code', () => {
  it('finds a verified menu item near a saved place and the message can only quote that record', async () => {
    const u = await mkUser('live');
    await seedHistory(u.id);
    const chains = await import('../services/food/chainMenus.js');
    chains._setChainDataForTests(
      [{ id: 'grill-house', name: 'Grill House', countries: ['CA'] }],
      [{ chain: 'grill-house', country: 'CA', source: { url: 'https://grillhouse.example/nutrition', fetchedAt: '2026-11-01' }, items: [
        { id: 'bowl', name: 'Chicken bowl', sizes: [{ size: 'regular', calories: 610, proteinG: 46, carbsG: 60, fatG: 15 }] },
        { id: 'fries', name: 'Fries', sizes: [{ size: 'regular', calories: 400, proteinG: 4, carbsG: 50, fatG: 20 }] },
      ] }] as any,
    );
    const home = await prisma.userPlace.create({ data: { userId: u.id, label: 'home', lat: 43.5448, lng: -80.2482 } });
    const clock = time.fixedClock(NOON);
    const closes = new Date(clock.now().getTime() + 4 * 3_600_000).toISOString();
    const provider = places.fixtureProvider([
      { providerId: 'a', name: 'Grill House', address: '1 Main St', lat: 43.5460, lng: -80.2500, categories: ['restaurant'], openNow: true, closesAt: closes },
      { providerId: 'b', name: 'Corner Diner', address: null, lat: 43.5455, lng: -80.2490, categories: ['restaurant'], openNow: true, closesAt: null },
      { providerId: 'c', name: 'Closed Cafe', address: null, lat: 43.5450, lng: -80.2485, categories: ['restaurant'], openNow: false, closesAt: null },
    ]);
    const sink = delivery.memorySink();
    const slots = (rec: string, proteinRec = rec) => [
      { name: 'place', receipt: 'r1', record: rec, field: 'place_name', format: 'text' }, { name: 'mins', receipt: 'r1', record: rec, field: 'travel_min', format: 'duration_min' },
      { name: 'item', receipt: 'r1', record: rec, field: 'item_name', format: 'text' }, { name: 'protein', receipt: 'r1', record: proteinRec, field: 'item_protein_g', format: 'grams' },
    ];
    const template = '{{place}} is {{mins}} from home. The {{item}} has {{protein}} of protein. Want it?';
    const model = scriptedClient([{ name: 'find_options', input: { near_place_id: home.id, min_protein_g: 30 } }, nudge({ topic: 'dinner nearby', template, slots: slots('o1') })]);
    engine.setEngineDepsForTests({ client: model.client, registry: [], sink, provider });
    const r = await engine.evaluateWake(u.id, fresh(clock), clock);
    expect([r.outcome, r.reason]).toEqual(['sent', undefined]);
    expect(sink.sent[0].text).toBe('Grill House is 4 min (rough estimate) from home. The Chicken bowl has 46 g of protein. Want it?');
    // What the model saw: joined records, no coordinates, the closed place left out, and no nutrition for the unverified one.
    const seen = JSON.parse(model.requests[1].messages[2].content[0].content);
    expect(seen.receipt).toBe('r1');
    expect(seen.result.records.map((x: any) => [x.recordId, x.place_name, x.menu_verified])).toEqual([['o1', 'Grill House', true], ['o2', 'Corner Diner', false]]);
    expect(JSON.stringify(seen)).not.toMatch(/43\.5|80\.2|grillhouse\.example/);
    expect(seen.result.records[1].item_protein_g).toBeUndefined();
    // The tape holds the call, so the run can be replayed later.
    const run = await prisma.proactiveShadowRun.findUnique({ where: { id: r.runId } });
    expect(JSON.parse(run.toolTapeJson).map((t: any) => t.toolName)).toEqual(['find_options']);

    // Pairing one place's name with another record's numbers is refused.
    engine.setEngineDepsForTests({ client: scriptedClient([{ name: 'find_options', input: { near_place_id: home.id } }, nudge({ topic: 'dinner two', template, slots: slots('o2', 'o1') })]).client, registry: [], sink, provider });
    expect(await engine.evaluateWake(u.id, fresh(clock), clock)).toMatchObject({ outcome: 'rejected', reason: 'slot:mixed_records:main' });
    // Someone else's place id finds nothing.
    const other = await mkUser('live');
    const opts = await import('../companion/options.js');
    expect(await opts.findOptions(other.id, { near_place_id: home.id }, { provider, now: clock.now(), tz: 'America/Toronto' })).toMatchObject({ ok: false });
    chains._setChainDataForTests(null, null);
  });

  it('a proposal that cannot be rendered gets one chance to be corrected, and only one', async () => {
    const u = await mkUser('shadow');
    await seedHistory(u.id);
    const clock = time.fixedClock(NOON);
    const bad = nudge({ topic: 'evening plan', template: 'It is {{day}} and you have {{left}} of protein left. Want an idea?', slots: [{ name: 'day', receipt: 'p0', field: 'training.usual_days', format: 'text' }, { name: 'left', receipt: 'p0', field: 'fuel.remaining.protein_g', format: 'grams' }] });
    const good = nudge({ topic: 'evening plan' });
    const model = scriptedClient([bad, good]);
    engine.setEngineDepsForTests({ client: model.client, registry: [] });
    const r = await engine.evaluateWake(u.id, fresh(clock), clock);
    expect(r).toMatchObject({ outcome: 'would_send', text: 'You have 180 g of protein left today. Want an idea for dinner?' });
    // The correction turn told the model what was wrong and offered only the two endings.
    const second = model.requests[1];
    expect(second.messages[2].content[0]).toMatchObject({ type: 'tool_result', is_error: true });
    expect(second.messages[2].content[0].content).toContain('could not be rendered');
    expect(second.tools.map((t: any) => t.name)).toEqual(['stay_silent', 'propose_nudge']);
    // Still malformed after the correction: rejected, no third try.
    const stubborn = scriptedClient([bad, bad, good]);
    engine.setEngineDepsForTests({ client: stubborn.client, registry: [] });
    const again = await engine.evaluateWake(u.id, fresh(clock), clock);
    expect(again.outcome).toBe('rejected');
    expect(again.reason).toMatch(/^slot:/);
    expect(stubborn.calls()).toBe(2);
    // A policy rejection is never retried: the model is not told and gets no second attempt.
    await consent.setCompanionConsent(u.id, 'proactive_food_nudges', false);
    const policy = scriptedClient([good, nudge({ topic: 'something else', area: 'other' })]);
    engine.setEngineDepsForTests({ client: policy.client, registry: [] });
    expect(await engine.evaluateWake(u.id, fresh(clock), clock)).toMatchObject({ outcome: 'rejected', reason: 'food_nudges_off' });
    expect(policy.calls()).toBe(1);
  });

  it('a tool the run was not offered is refused, and the run still has to end', async () => {
    const u = await mkUser('shadow');
    const clock = time.fixedClock(NOON);
    const model = scriptedClient([{ name: 'search_web', input: { q: 'x' } }, { name: 'log_meal', input: {} }, silent()]);
    let executed = 0;
    engine.setEngineDepsForTests({ client: model.client, registry: [], executor: async () => { executed++; return {}; } });
    const r = await engine.evaluateWake(u.id, fresh(clock), clock);
    expect(r.outcome).toBe('silent');
    expect(executed).toBe(0);
    expect(model.requests[1].messages[2].content[0]).toMatchObject({ is_error: true });
  });

  it('a model that will not end is cut off: the last turn offers only the two endings', async () => {
    const u = await mkUser('shadow');
    const clock = time.fixedClock(NOON);
    const model = scriptedClient([{ text: 'thinking out loud' }, { text: 'still thinking' }]);
    engine.setEngineDepsForTests({ client: model.client, registry: [] });
    const r = await engine.evaluateWake(u.id, fresh(clock), clock);
    expect(r).toMatchObject({ outcome: 'silent', reason: 'no_terminal' });
    expect(model.requests[1].tools.map((t: any) => t.name)).toEqual(['stay_silent', 'propose_nudge']);
    expect(model.requests[1].tool_choice).toEqual({ type: 'any' });
  });
});

describe('clocked memory', () => {
  it('a supply schedules one wake-up at its lead time; an answer corrects the rate and moves it', async () => {
    const u = await mkUser('shadow');
    const now = new Date('2026-12-01T15:00:00Z');
    const s = await clocked.trackSupply(u.id, { name: 'Creatine', containerSize: 60, dailyDose: 1, unit: 'servings', sourceQuote: 'bought a tub of creatine' }, now);
    expect(s.estimatedRunoutAt!.toISOString()).toBe('2027-01-30T15:00:00.000Z');
    const key = `clocked:consumable:${s.id}`;
    let job = await jobs.pendingJob(key);
    expect(job!.runAt.toISOString()).toBe('2027-01-25T15:00:00.000Z');
    expect((await prisma.userConsumable.findUnique({ where: { id: s.id } })).confidence).toBe('estimated');

    const asked = new Date('2027-01-25T15:00:00Z');
    const a = await clocked.applySupplyAnswer(u.id, s.id, 'plenty', asked);
    expect(a!.rateMultiplier).toBe(0.8);
    job = await jobs.pendingJob(key);
    expect(job!.runAt.toISOString()).toBe('2027-02-09T15:00:00.000Z'); // new estimate 14 Feb, less five days
    expect(await prisma.scheduledJob.count({ where: { dedupeKey: key, status: 'pending' } })).toBe(1);

    // Buying it again restarts the clock and keeps what was learned.
    const again = await clocked.trackSupply(u.id, { name: 'creatine' }, new Date('2027-02-10T15:00:00Z'));
    expect(again.id).toBe(s.id);
    expect(again.estimatedRunoutAt!.toISOString()).toBe('2027-04-26T15:00:00.000Z'); // 75 days at the slower rate
    await clocked.applySupplyAnswer(u.id, s.id, 'stopped', new Date('2027-02-11T15:00:00Z'));
    expect(await jobs.pendingJob(key)).toBeNull();
    expect(await clocked.applySupplyAnswer((await mkUser('shadow')).id, s.id, 'low')).toBeNull();
  });

  it('when the wake-up fires it raises a due event that goes through the normal wake path, and asks at most twice', async () => {
    const u = await mkUser('shadow');
    const s = await clocked.trackSupply(u.id, { name: 'Whey', containerSize: 30, dailyDose: 1 }, new Date('2026-12-01T15:00:00Z'));
    clocked.registerClockedJobs();
    const clock = time.fixedClock('2026-12-26T15:00:00Z');
    for (const j of await jobs.claimDueJobs(clock.now(), 5, ['clocked_wakeup'])) await jobs.runJob(j, clock);
    const evalJob = (await pendingEval(u.id))[0];
    expect(JSON.parse(evalJob.payloadJson).triggers[0]).toMatchObject({ type: 'clocked_due', payload: { kind: 'consumable', id: s.id, title: 'Whey' } });
    expect(evalJob.runAt.toISOString()).toBe('2026-12-26T15:00:00.000Z');
    const retry = await jobs.pendingJob(`clocked:consumable:${s.id}`);
    expect(JSON.parse(retry!.payloadJson).attempt).toBe(2);
    clock.set(retry!.runAt);
    for (const j of await jobs.claimDueJobs(clock.now(), 5, ['clocked_wakeup'])) await jobs.runJob(j, clock);
    expect(await jobs.pendingJob(`clocked:consumable:${s.id}`)).toBeNull();
    // The picture tells the model the date is an estimate.
    const { compileLivingPicture } = await import('../companion/picture.js');
    const pic = await compileLivingPicture(u.id, new Date('2026-12-27T15:00:00Z'));
    expect(pic!.text).toMatch(/DUE.*consumable "Whey".*estimated: ask, do not assert/);
  });

  it('a thread\'s check-back date becomes a wake-up that morning, and closing the thread cancels it', async () => {
    const u = await mkUser('shadow');
    const t = await prisma.agentThread.create({ data: { userId: u.id, kind: 'event', title: 'Half marathon', status: 'open', checkBackAt: '2026-12-20' } });
    const now = new Date('2026-12-05T17:00:00Z');
    const at = await clocked.scheduleThreadWake(t, now);
    expect(at!.toISOString()).toBe('2026-12-20T15:00:00.000Z');
    await clocked.scheduleThreadWake({ ...t, checkBackAt: '2026-12-22' }, now);
    const jobsFor = await prisma.scheduledJob.findMany({ where: { dedupeKey: `clocked:thread:${t.id}`, status: 'pending' } });
    expect(jobsFor).toHaveLength(1);
    expect(jobsFor[0].runAt.toISOString()).toBe('2026-12-22T15:00:00.000Z');
    await clocked.scheduleThreadWake({ ...t, status: 'resolved' }, now);
    expect(await jobs.pendingJob(`clocked:thread:${t.id}`)).toBeNull();
  });

  it('finds a supply in the user\'s own words, ignores an invented quote, and skips the model when nothing could be a supply', async () => {
    const u = await mkUser('shadow');
    const say = (text: string, seq: number, at: string) => prisma.agentMessage.create({ data: { userId: u.id, seq, role: 'user', text, at } });
    await say('how was my squat today', 1, '2026-12-01T15:00:00.000Z');
    let called = 0;
    const extract = async () => { called++; return JSON.stringify({ supplies: [{ name: 'creatine', containerSize: 60, dailyDose: 1, sourceQuote: 'just bought a 60 serving tub of creatine' }, { name: 'ashwagandha', containerSize: 90, dailyDose: 1, sourceQuote: 'I take ashwagandha every night' }], updates: [] }); };
    expect(await clocked.extractSupplies(u.id, { extract, now: new Date('2026-12-01T15:01:00Z') })).toMatchObject({ created: 0, called: false });
    expect(called).toBe(0);
    await say('just bought a 60 serving tub of creatine, one scoop a day', 2, '2026-12-01T16:00:00.000Z');
    expect(await clocked.extractSupplies(u.id, { extract, now: new Date('2026-12-01T16:01:00Z') })).toMatchObject({ created: 1, called: true });
    const rows = await prisma.userConsumable.findMany({ where: { userId: u.id } });
    expect(rows.map((r: any) => r.name)).toEqual(['creatine']);
    // The same messages are not read twice.
    expect(await clocked.extractSupplies(u.id, { extract, now: new Date('2026-12-01T16:02:00Z') })).toMatchObject({ created: 0, called: false });
    await say('almost out of creatine already', 3, '2026-12-20T16:00:00.000Z');
    const update = async () => JSON.stringify({ supplies: [], updates: [{ id: rows[0].id, answer: 'low', sourceQuote: 'almost out of creatine' }] });
    expect(await clocked.extractSupplies(u.id, { extract: update, now: new Date('2026-12-20T16:01:00Z') })).toMatchObject({ updated: 1 });
    expect((await prisma.userConsumable.findUnique({ where: { id: rows[0].id } })).confidence).toBe('stated');
  });
});

describe('signals and consent', () => {
  it('a place crossing needs the location switch, a watched place and a recent time', async () => {
    const u = await mkUser('shadow');
    const clock = time.fixedClock(NOON);
    const gym = await prisma.userPlace.create({ data: { userId: u.id, label: 'gym', lat: 43.55, lng: -80.25, geofenceEnabled: true } });
    const sig = (over: Record<string, unknown> = {}) => ({ placeId: gym.id, transition: 'entered' as const, occurredAt: new Date(clock.now().getTime() - 60_000).toISOString(), ...over });
    expect(await signals.acceptPlaceSignal(u.id, sig(), clock)).toEqual({ accepted: false, reason: 'no_consent' });
    await consent.setCompanionConsent(u.id, 'location_geofence', true);
    expect(await signals.acceptPlaceSignal(u.id, sig({ placeId: 'nope' }), clock)).toEqual({ accepted: false, reason: 'unknown_place' });
    expect(await signals.acceptPlaceSignal((await mkUser('shadow')).id, sig(), clock)).toMatchObject({ accepted: false });
    // Late: where they were is remembered, but nothing wakes.
    expect(await signals.acceptPlaceSignal(u.id, sig({ occurredAt: new Date(clock.now().getTime() - 45 * 60_000).toISOString() }), clock)).toEqual({ accepted: false, reason: 'stale' });
    expect(await pendingEval(u.id)).toHaveLength(0);
    expect((await prisma.userPlace.findUnique({ where: { id: gym.id } })).lastTransition).toBe('entered');
    expect(await signals.acceptPlaceSignal(u.id, sig({ occurredAt: new Date(clock.now().getTime() + 3_600_000).toISOString() }), clock)).toEqual({ accepted: false, reason: 'future' });
    const ok = await signals.acceptPlaceSignal(u.id, sig({ eventId: 'e1' }), clock);
    expect(ok.accepted).toBe(true);
    expect(await signals.acceptPlaceSignal(u.id, sig({ eventId: 'e1' }), clock)).toEqual({ accepted: true, eventId: null }); // a retry from the phone
    expect(await pendingEval(u.id)).toHaveLength(1);
    const stored = await prisma.domainEvent.findFirst({ where: { userId: u.id, type: 'place_transition' } });
    expect(stored.payloadJson).not.toMatch(/43\.|80\./);
  });

  it('turning location off stops the tracking, deletes the crossings and cancels what was scheduled from it', async () => {
    const u = await mkUser('shadow');
    const clock = time.fixedClock(NOON);
    await consent.setCompanionConsent(u.id, 'location_geofence', true);
    const gym = await prisma.userPlace.create({ data: { userId: u.id, label: 'gym', lat: 43.55, lng: -80.25, geofenceEnabled: true } });
    await signals.acceptPlaceSignal(u.id, { placeId: gym.id, transition: 'entered', occurredAt: clock.now().toISOString() }, clock);
    await jobs.enqueueJob({ userId: u.id, type: 'clocked_wakeup', runAt: new Date('2027-01-01T00:00:00Z'), consentCategory: 'location_geofence' });
    const r = await consent.setCompanionConsent(u.id, 'location_geofence', false);
    // Two jobs: the one tagged with the category, and the queued wake-up whose only trigger was the crossing.
    expect(r.purged).toMatchObject({ places: 1, events: 1, jobs: 2 });
    expect(await pendingEval(u.id)).toHaveLength(0);
    expect(await prisma.userPlace.findUnique({ where: { id: gym.id } })).toMatchObject({ geofenceEnabled: false, lastTransition: null, lastTransitionAt: null });
    expect(await prisma.domainEvent.count({ where: { userId: u.id, type: 'place_transition' } })).toBe(0);
    // The saved place itself stays: they typed it in, and place search still works from it.
    expect(await prisma.userPlace.count({ where: { userId: u.id } })).toBe(1);
  });

  it('turning location off also reaches the copies: queued triggers, finished job payloads and recorded runs', async () => {
    const u = await mkUser('shadow');
    await seedHistory(u.id);
    const clock = time.fixedClock(NOON);
    await consent.setCompanionConsent(u.id, 'location_geofence', true);
    const gym = await prisma.userPlace.create({ data: { userId: u.id, label: 'gym', name: 'Iron Works', lat: 43.55, lng: -80.25, geofenceEnabled: true } });
    // A recorded run made from a crossing: its picture and triggers hold where they were.
    engine.setEngineDepsForTests({ client: scriptedClient([silent()]).client, registry: [] });
    const place = [trigger('place_transition', new Date(clock.now().getTime() - 60_000), { placeId: gym.id, placeLabel: 'gym', transition: 'entered' })];
    const first = await engine.evaluateWake(u.id, place, clock);
    const before = await prisma.proactiveShadowRun.findUnique({ where: { id: first.runId } });
    expect(before.triggerJson).toContain('place_transition');
    expect(before.pictureText.length).toBeGreaterThan(0);
    // A queued wake-up holding a crossing and a meal log.
    await signals.acceptPlaceSignal(u.id, { placeId: gym.id, transition: 'exited', occurredAt: clock.now().toISOString() }, clock);
    await events.emitEvent({ userId: u.id, type: 'meal_logged', payload: { name: 'Lunch' } }, clock);
    expect(JSON.parse((await pendingEval(u.id))[0].payloadJson).triggers.map((t: any) => t.type).sort()).toEqual(['meal_logged', 'place_transition']);

    const r = await consent.setCompanionConsent(u.id, 'location_geofence', false);
    expect(r.purged!.runsBlanked).toBeGreaterThanOrEqual(1);
    // The wake-up stays for the meal log, without the crossing.
    const left = await pendingEval(u.id);
    expect(left).toHaveLength(1);
    expect(JSON.parse(left[0].payloadJson).triggers.map((t: any) => t.type)).toEqual(['meal_logged']);
    // The recorded run keeps its decision and loses everything that could hold a place.
    const after = await prisma.proactiveShadowRun.findUnique({ where: { id: first.runId } });
    expect(after).toMatchObject({ triggerJson: '{}', pictureText: '', snapshotJson: '{}', toolTapeJson: '[]', modelOutputJson: '{}', renderedText: null, decision: before.decision, gateDecision: before.gateDecision });
    expect(await prisma.scheduledJob.count({ where: { userId: u.id, type: 'proactive_eval', status: { notIn: ['pending', 'running'] }, payloadJson: { contains: 'place_transition' } } })).toBe(0);
  });

  it('an event whose switch is off is neither recorded nor used', async () => {
    const u = await mkUser('shadow');
    await seedHistory(u.id);
    const clock = time.fixedClock(NOON);
    // Never recorded: location and calendar are off by default.
    expect(await events.emitEvent({ userId: u.id, type: 'place_transition', payload: { placeLabel: 'gym', transition: 'entered' } }, clock)).toBeNull();
    expect(await events.emitEvent({ userId: u.id, type: 'calendar_sync', payload: {} }, clock)).toBeNull();
    expect(await prisma.domainEvent.count({ where: { userId: u.id } })).toBe(0);
    expect(await pendingEval(u.id)).toHaveLength(0);
    // Never used: a crossing that was queued before the switch went off is dropped when the wake-up runs, with no model call.
    const model = scriptedClient([silent()]);
    engine.setEngineDepsForTests({ client: model.client, registry: [] });
    const stale = [trigger('place_transition', new Date(clock.now().getTime() - 60_000), { placeLabel: 'gym', transition: 'entered' })];
    expect(await engine.evaluateWake(u.id, stale, clock)).toMatchObject({ outcome: 'dropped', reason: 'consent_off' });
    expect(model.calls()).toBe(0);
    // Wearable events follow the existing health switch.
    expect(await events.emitEvent({ userId: u.id, type: 'wearable_sync', payload: { provider: 'apple' } }, clock)).not.toBeNull();
    const off = await mkUser('shadow', { coachProfile: JSON.stringify({ nutritionTargets: { calories: 2600, proteinG: 180 }, consent: { health: false } }) });
    expect(await events.emitEvent({ userId: off.id, type: 'workout_ended', payload: { provider: 'apple' } }, clock)).toBeNull();
    expect(await prisma.domainEvent.count({ where: { userId: off.id } })).toBe(0);
  });

  it('a switch turned off and back on while the model is thinking still stops the run', async () => {
    const u = await mkUser('live');
    await seedHistory(u.id);
    const clock = time.fixedClock(NOON);
    await consent.setCompanionConsent(u.id, 'location_geofence', true);
    const gym = await prisma.userPlace.create({ data: { userId: u.id, label: 'gym', lat: 43.55, lng: -80.25, geofenceEnabled: true } });
    const sink = delivery.memorySink();
    const model = scriptedClient([nudge({ topic: 'at the gym' })]);
    const client = { messages: { create: async (a: any) => { await consent.setCompanionConsent(u.id, 'location_geofence', false); await new Promise((r) => setTimeout(r, 5)); await consent.setCompanionConsent(u.id, 'location_geofence', true); return (model.client as any).messages.create(a); } } };
    engine.setEngineDepsForTests({ client: client as any, registry: [], sink });
    const place = [trigger('place_transition', new Date(clock.now().getTime() - 60_000), { placeId: gym.id, placeLabel: 'gym', transition: 'entered' })];
    const r = await engine.evaluateWake(u.id, place, clock);
    expect(r).toMatchObject({ outcome: 'dropped', reason: 'consent_off' });
    expect(sink.sent).toHaveLength(0);
    expect(await prisma.proactiveShadowRun.findUnique({ where: { id: r.runId } })).toMatchObject({ gateReason: 'consent_off', pictureText: '', toolTapeJson: '[]', renderedText: null });
  });

  it('a purge that fails leaves the switch on, so the retry blanks the recorded runs', async () => {
    const u = await mkUser('shadow');
    await consent.setCompanionConsent(u.id, 'location_geofence', true);
    await new Promise((r) => setTimeout(r, 5));
    const run = await prisma.proactiveShadowRun.create({ data: { userId: u.id, mode: 'shadow', triggerJson: '{"triggers":[{"type":"place_transition"}]}', pictureText: 'at the gym', pictureHash: 'h', decision: 'stay_silent', gateDecision: 'silent', reviewNote: 'mentions the gym' } as any });
    // Make the purge fail part-way: the database refuses to delete this user's crossing.
    await prisma.domainEvent.create({ data: { userId: u.id, type: 'place_transition', payloadJson: '{}', occurredAt: new Date(), receivedAt: new Date() } });
    await prisma.$executeRawUnsafe(`CREATE TRIGGER purge_fails BEFORE DELETE ON DomainEvent BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    try { await expect(consent.setCompanionConsent(u.id, 'location_geofence', false)).rejects.toThrow(); }
    finally { await prisma.$executeRawUnsafe('DROP TRIGGER purge_fails'); }
    expect((await consent.readCompanionConsent(u.id)).location_geofence).toBe(true);
    const off = await consent.setCompanionConsent(u.id, 'location_geofence', false);
    expect(off.consent.location_geofence).toBe(false);
    expect(off.purged!.runsBlanked).toBeGreaterThanOrEqual(1);
    expect(await prisma.proactiveShadowRun.findUnique({ where: { id: run.id } })).toMatchObject({ pictureText: '', triggerJson: '{}', reviewNote: null });
  });

  it('logged sessions and meals follow the coach switches for logs and nutrition', async () => {
    const u = await mkUser('shadow');
    const clock = time.fixedClock(NOON);
    await prisma.user.update({ where: { id: u.id }, data: { coachProfile: JSON.stringify({ consent: { logs: false, nutrition: false } }) } });
    const a = await (await import('../agent/consent.js')).readConsent(u.id);
    if (a.logs || a.nutrition) throw new Error('test setup: the coach switches did not read as off');
    expect(await events.emitEvent({ userId: u.id, type: 'workout_logged', payload: { title: 'Secret leg day' } }, clock)).toBeNull();
    expect(await events.emitEvent({ userId: u.id, type: 'meal_logged', payload: { name: 'Lunch' } }, clock)).toBeNull();
    expect(await prisma.domainEvent.count({ where: { userId: u.id } })).toBe(0);
    expect(await consent.consentedTriggers(u.id, [{ type: 'workout_logged' }, { type: 'time_boundary' }])).toEqual([{ type: 'time_boundary' }]);
  });

  it('a switch turned off while the model is thinking: the run is neither recorded nor sent', async () => {
    const u = await mkUser('live');
    await seedHistory(u.id);
    const clock = time.fixedClock(NOON);
    await consent.setCompanionConsent(u.id, 'location_geofence', true);
    const gym = await prisma.userPlace.create({ data: { userId: u.id, label: 'gym', lat: 43.55, lng: -80.25, geofenceEnabled: true } });
    const sink = delivery.memorySink();
    const model = scriptedClient([nudge({ topic: 'at the gym' })]);
    // The user flips the switch between the wake-up starting and the model answering.
    const client = { messages: { create: async (a: any) => { await consent.setCompanionConsent(u.id, 'location_geofence', false); return (model.client as any).messages.create(a); } } };
    engine.setEngineDepsForTests({ client: client as any, registry: [], sink });
    const runsBefore = await prisma.proactiveShadowRun.count({ where: { userId: u.id } });
    const place = [trigger('place_transition', new Date(clock.now().getTime() - 60_000), { placeId: gym.id, placeLabel: 'gym', transition: 'entered' })];
    expect(await engine.evaluateWake(u.id, place, clock)).toMatchObject({ outcome: 'dropped', reason: 'consent_off' });
    expect(sink.sent).toHaveLength(0);
    // The model call is counted (cost, daily cap) in a row that holds nothing the run saw or wrote.
    const rows = await prisma.proactiveShadowRun.findMany({ where: { userId: u.id }, orderBy: { createdAt: 'desc' } });
    expect(rows).toHaveLength(runsBefore + 1);
    expect(rows[0]).toMatchObject({ gateDecision: 'rejected', gateReason: 'consent_off', pictureText: '', toolTapeJson: '[]', modelOutputJson: '{}', renderedText: null });
    expect(rows[0].triggerJson).not.toContain('place_transition');
    // The same for food suggestions: switched off mid-run, the food message does not go out.
    const food = scriptedClient([nudge({ topic: 'dinner' })]);
    const client2 = { messages: { create: async (a: any) => { await consent.setCompanionConsent(u.id, 'proactive_food_nudges', false); return (food.client as any).messages.create(a); } } };
    engine.setEngineDepsForTests({ client: client2 as any, registry: [], sink });
    expect(await engine.evaluateWake(u.id, fresh(clock), clock)).toMatchObject({ outcome: 'dropped', reason: 'consent_off' });
    expect(sink.sent).toHaveLength(0);
  });

  it('shadow rows get the same treatment, and the coach\'s own switches count: health turned off mid-run leaves a blank row', async () => {
    const u = await mkUser('shadow');
    await seedHistory(u.id);
    const clock = time.fixedClock(NOON);
    const model = scriptedClient([nudge({ topic: 'recovery check', area: 'recovery' })]);
    const client = { messages: { create: async (a: any) => {
      await prisma.user.update({ where: { id: u.id }, data: { coachProfile: JSON.stringify({ nutritionTargets: { calories: 2600, proteinG: 180 }, consent: { health: false } }) } });
      return (model.client as any).messages.create(a);
    } } };
    engine.setEngineDepsForTests({ client: client as any, registry: [] });
    const r = await engine.evaluateWake(u.id, fresh(clock), clock);
    expect(r).toMatchObject({ outcome: 'dropped', reason: 'consent_off' });
    expect(await prisma.proactiveShadowRun.findUnique({ where: { id: r.runId } })).toMatchObject({ gateDecision: 'rejected', gateReason: 'consent_off', pictureText: '', pictureHash: '', toolTapeJson: '[]', modelOutputJson: '{}', renderedText: null });
  });

  it('saving the same "on" twice does not move the start of what a later "off" blanks', async () => {
    const u = await mkUser('shadow');
    await seedHistory(u.id);
    const clock = time.fixedClock(NOON);
    await consent.setCompanionConsent(u.id, 'location_geofence', true);
    engine.setEngineDepsForTests({ client: scriptedClient([silent()]).client, registry: [] });
    const first = await engine.evaluateWake(u.id, fresh(clock), clock);
    await new Promise((r) => setTimeout(r, 15));
    await consent.setCompanionConsent(u.id, 'location_geofence', true); // a retry, or a second device
    const off = await consent.setCompanionConsent(u.id, 'location_geofence', false);
    expect(off.purged!.runsBlanked).toBeGreaterThanOrEqual(1);
    expect((await prisma.proactiveShadowRun.findUnique({ where: { id: first.runId } })).pictureText).toBe('');
  });

  it('revoking reaches a job that is already running, and a deferred wake-up is not re-queued with a revoked event', async () => {
    const u = await mkUser('shadow');
    await seedHistory(u.id);
    const clock = time.fixedClock(NOON);
    await consent.setCompanionConsent(u.id, 'location_geofence', true);
    const gym = await prisma.userPlace.create({ data: { userId: u.id, label: 'gym', lat: 43.55, lng: -80.25, geofenceEnabled: true } });
    await signals.acceptPlaceSignal(u.id, { placeId: gym.id, transition: 'entered', occurredAt: clock.now().toISOString() }, clock);
    clock.advance(4 * 60_000);
    // Earlier tests may have left their own due jobs; this user's is the one that matters.
    const job = (await jobs.claimDueJobs(clock.now(), 50, ['proactive_eval'])).find((j) => j.userId === u.id)!; // now "running"
    expect(job.payloadJson).toContain('place_transition');
    await consent.setCompanionConsent(u.id, 'location_geofence', false);
    expect((await prisma.scheduledJob.findUnique({ where: { id: job.id } })).payloadJson).not.toContain('place_transition');
    // The handler works from what it claimed; it filters before evaluating or re-queuing. No model call, nothing queued.
    const model = scriptedClient([silent()]);
    engine.setEngineDepsForTests({ client: model.client, registry: [], chatRunning: () => true });
    engine.registerEngineJobs();
    await jobs.runJob(job, clock);
    expect(model.calls()).toBe(0);
    expect(await pendingEval(u.id)).toHaveLength(0);
    expect(await prisma.scheduledJob.count({ where: { userId: u.id, payloadJson: { contains: 'place_transition' } } })).toBe(0);
  });

  it('a wearable event queued before the health switch went off is not used; an "off" that was never on blanks nothing', async () => {
    const u = await mkUser('shadow', { coachProfile: JSON.stringify({ nutritionTargets: { calories: 2600, proteinG: 180 }, consent: { health: false } }) });
    await seedHistory(u.id);
    const clock = time.fixedClock(NOON);
    const model = scriptedClient([silent(), silent()]);
    engine.setEngineDepsForTests({ client: model.client, registry: [] });
    const watch = [trigger('workout_ended', new Date(clock.now().getTime() - 60_000), { provider: 'apple', activityType: 'run', durationMin: 40 })];
    expect(await engine.evaluateWake(u.id, watch, clock)).toMatchObject({ outcome: 'dropped', reason: 'consent_off' });
    expect(model.calls()).toBe(0);
    // A recorded run, then a redundant "off" for a switch this person never turned on: the run is left alone.
    const r = await engine.evaluateWake(u.id, fresh(clock), clock);
    const off = await consent.setCompanionConsent(u.id, 'calendar_read', false);
    expect(off.purged!.runsBlanked).toBe(0);
    expect((await prisma.proactiveShadowRun.findUnique({ where: { id: r.runId } })).pictureText.length).toBeGreaterThan(0);
  });

  it('a job whose run never finishes is given up on after the attempt limit', async () => {
    const clock = time.fixedClock(NOON);
    jobs.registerJobHandler('test_poison', async () => 'ok');
    await jobs.enqueueJob({ type: 'test_poison', runAt: clock.now(), payload: {} });
    for (let i = 0; i < jobs.MAX_ATTEMPTS; i++) {
      expect(await jobs.claimDueJobs(clock.now(), 1, ['test_poison'])).toHaveLength(1); // claimed, then the process "dies"
      clock.advance(jobs.LOCK_MS + 1000);
    }
    expect(await jobs.claimDueJobs(clock.now(), 1, ['test_poison'])).toHaveLength(0);
    expect(await prisma.scheduledJob.findFirst({ where: { type: 'test_poison' } })).toMatchObject({ status: 'failed', lastError: 'abandoned: the run never finished' });
  });

  it('calendar: needs its switch, replaces the last sync, stores no titles, and revoking deletes it', async () => {
    const u = await mkUser('shadow');
    const clock = time.fixedClock(NOON);
    const windows = [{ start: '2026-12-05T19:00:00Z', end: '2026-12-05T20:00:00Z', status: 'busy' as const, label: 'work' }, { start: '2026-12-05T22:00:00Z', end: '2026-12-05T23:00:00Z', status: 'busy' as const, label: 'Dentist with Dr Shah' }];
    expect(await signals.acceptCalendarSync(u.id, windows, clock)).toMatchObject({ accepted: false, reason: 'no_consent' });
    await consent.setCompanionConsent(u.id, 'calendar_read', true);
    expect(await signals.acceptCalendarSync(u.id, windows, clock)).toMatchObject({ accepted: true, stored: 2 });
    expect(await signals.acceptCalendarSync(u.id, windows.slice(0, 1), clock)).toMatchObject({ stored: 1 });
    expect(await prisma.userCalendarWindow.count({ where: { userId: u.id } })).toBe(1);
    await signals.acceptCalendarSync(u.id, windows, clock);
    expect((await prisma.userCalendarWindow.findMany({ where: { userId: u.id } })).map((w: any) => w.coarseLabel)).toEqual(['work', null]);
    const { compileLivingPicture } = await import('../companion/picture.js');
    const pic = await compileLivingPicture(u.id, clock.now());
    expect(pic!.text).toContain('CALENDAR (synced 0 min ago');
    expect(pic!.text).toContain('Free for the next 120 min');
    expect(pic!.text).not.toContain('Dentist');
    await consent.setCompanionConsent(u.id, 'calendar_read', false);
    expect(await prisma.userCalendarWindow.count({ where: { userId: u.id } })).toBe(0);
    expect((await compileLivingPicture(u.id, clock.now()))!.text).not.toContain('CALENDAR');
  });
});

describe('replay: a recorded run against a changed prompt, from the tape alone', () => {
  it('replays cleanly, reports a flip, and marks a call the tape does not hold as diverged instead of going live', async () => {
    const u = await mkUser('shadow');
    await seedHistory(u.id);
    const home = await prisma.userPlace.create({ data: { userId: u.id, label: 'home', lat: 43.5448, lng: -80.2482 } });
    const clock = time.fixedClock(NOON);
    const provider = places.fixtureProvider([{ providerId: 'a', name: 'Corner Diner', address: null, lat: 43.5455, lng: -80.2490, categories: ['restaurant'], openNow: true, closesAt: null }]);
    const template = 'You have {{left}} of protein left and {{place}} is {{mins}} away. Want to stop there?';
    const slots = [{ name: 'left', receipt: 'p0', field: 'fuel.remaining.protein_g', format: 'grams' }, { name: 'place', receipt: 'r1', record: 'o1', field: 'place_name', format: 'text' }, { name: 'mins', receipt: 'r1', record: 'o1', field: 'travel_min', format: 'duration_min' }];
    const original = [{ name: 'find_options', input: { near_place_id: home.id } }, nudge({ topic: 'dinner stop', template, slots })];
    engine.setEngineDepsForTests({ client: scriptedClient(original).client, registry: [], provider });
    const r = await engine.evaluateWake(u.id, fresh(clock), clock);
    expect(r.outcome).toBe('would_send');
    const row = await prisma.proactiveShadowRun.findUnique({ where: { id: r.runId } });
    expect(JSON.parse(row.snapshotJson)).toMatchObject({ tz: 'America/Toronto', tier: 'pro', sessions: 7, mealDays: 4 });

    const replay = await import('../companion/replay.js');
    const config = { model: 'test', maxIterations: 5, maxToolCalls: 8, runTimeoutMs: 30_000 };
    let liveCalls = 0;
    provider.search = async () => { liveCalls++; return []; };
    // Same behaviour: same message, from the tape.
    const same = await replay.replayRun(row, { client: scriptedClient(original).client, config, registry: [] });
    expect(same).toMatchObject({ status: 'clean', flipped: false, after: { outcome: 'send', text: r.text } });
    // A prompt change that makes it stay silent: a flip.
    const quiet = await replay.replayRun(row, { client: scriptedClient([silent()]).client, config, registry: [] });
    expect(quiet).toMatchObject({ status: 'clean', flipped: true, before: { outcome: 'send' }, after: { outcome: 'silent' } });
    // A prompt change that asks for something the tape never recorded: diverged, and no live call.
    const other = await replay.replayRun(row, { client: scriptedClient([{ name: 'find_options', input: { near_place_id: home.id, min_protein_g: 50 } }, silent()]).client, config, registry: [] });
    expect(other).toMatchObject({ status: 'diverged', note: 'tape_miss:find_options' });
    expect(liveCalls).toBe(0);
    const rep = replay.summariseReplay([same, quiet, other]);
    expect(rep).toMatchObject({ runs: 3, clean: 2, diverged: 1 });
    expect(rep.flips).toHaveLength(1);
    // A run recorded before snapshots existed cannot be replayed, and says so.
    expect(await replay.replayRun({ ...row, snapshotJson: '{}' }, { client: scriptedClient([silent()]).client, config, registry: [] })).toMatchObject({ status: 'unreplayable' });
  });
});

describe('the real write paths raise events', () => {
  const settle = () => new Promise((r) => setTimeout(r, 150));
  it('a watch workout that just ended raises workout_ended once; an older sync raises a plain sync', async () => {
    const u = await mkUser('shadow');
    const { ingest } = await import('../services/wearables/ingest.js');
    const end = new Date(Date.now() - 10 * 60_000), start = new Date(end.getTime() - 50 * 60_000);
    const workout = { id: 'hk-1', start: start.toISOString(), end: end.toISOString(), activityType: 'TraditionalStrengthTraining' };
    await ingest(u.id, 'apple' as any, { workouts: [workout] });
    await ingest(u.id, 'apple' as any, { workouts: [workout] }); // the phone syncs the same workout again
    await settle();
    const ended = await prisma.domainEvent.findMany({ where: { userId: u.id, type: 'workout_ended' } });
    expect(ended).toHaveLength(1);
    expect(ended[0].occurredAt.toISOString()).toBe(end.toISOString());
    const old = { id: 'hk-0', start: new Date(Date.now() - 5 * 3_600_000).toISOString(), end: new Date(Date.now() - 4 * 3_600_000).toISOString(), activityType: 'Running' };
    const v = await mkUser('shadow');
    await ingest(v.id, 'apple' as any, { workouts: [old] });
    await settle();
    expect((await prisma.domainEvent.findMany({ where: { userId: v.id } })).map((e: any) => e.type)).toEqual(['wearable_sync']);
  });

  it('logging a meal raises meal_logged; with the engine off for the user it raises nothing', async () => {
    const on = await mkUser('shadow');
    const off = await mkUser('off');
    const { createMealEntry } = await import('../services/mealLogService.js');
    const meal = { date: '2026-12-05', name: 'Chicken and rice', mealType: 'lunch' as const, calories: 640, proteinG: 48, carbsG: 70, fatG: 14 };
    await createMealEntry(on.id, meal as any);
    await createMealEntry(off.id, meal as any);
    await settle();
    const ev = await prisma.domainEvent.findMany({ where: { userId: on.id, type: 'meal_logged' } });
    expect(ev).toHaveLength(1);
    expect(JSON.parse(ev[0].payloadJson)).toMatchObject({ date: '2026-12-05' });
    expect(await pendingEval(on.id)).toHaveLength(1);
    expect(await prisma.domainEvent.count({ where: { userId: off.id } })).toBe(0);
    expect(await prisma.mealEntry.count({ where: { userId: off.id } })).toBe(1);
  });
});

describe('rollout guard', () => {
  it('too many mutes among the first sends puts every live user back in shadow until the hold is cleared', async () => {
    const u = await mkUser('live');
    await seedHistory(u.id);
    const clock = time.fixedClock('2026-12-07T17:00:00Z');
    const old = new Date('2026-11-01T12:00:00Z');
    await prisma.proactiveEvent.deleteMany({ where: { engine: 'v2' } });
    for (let i = 0; i < 8; i++) await prisma.proactiveEvent.create({ data: { userId: u.id, kind: 'checkin', topic: `old ${i}`, channel: 'chat', text: 'q?', engine: 'v2', outcome: 'muted', createdAt: new Date(old.getTime() + i * 1000) } });
    expect(await engine.checkRollback(clock.now())).toBe(true);
    expect((await engine.engineHold())!.reason).toContain('8 of the first 8');
    const sink = delivery.memorySink();
    engine.setEngineDepsForTests({ client: scriptedClient([nudge()]).client, registry: [], sink });
    const r = await engine.evaluateWake(u.id, fresh(clock), clock);
    expect(r.outcome).toBe('would_send');
    expect(sink.sent).toHaveLength(0);
    expect((await prisma.proactiveShadowRun.findUnique({ where: { id: r.runId } })).mode).toBe('shadow');
    await engine.clearEngineHold();
    expect(await engine.engineHold()).toBeNull();
  });

  it('summarises the shadow log: silence rate, would-send, rejections by reason, cost', async () => {
    const s = await shadow.shadowSummary(new Date('2026-01-01T00:00:00Z'));
    expect(s.runs).toBeGreaterThan(10);
    expect(s.silenceRate).toBeGreaterThan(0);
    expect(s.wouldSend).toBeGreaterThan(0);
    expect(Object.keys(s.rejectReasons)).toEqual(expect.arrayContaining(['food_nudges_off', 'daily_cap', 'slot:raw_digit']));
    expect(s.costUsd).toBeGreaterThanOrEqual(0);
  });
});
