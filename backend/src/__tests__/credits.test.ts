// Credit metering (feature/credits-2026-12): cycle + balance math, the ledger
// (check → charge on success, idempotency, Pro unlimited + soft cap), the
// Express gate (402, no charge on 4xx/5xx, flag off = no-op) and the weekly
// morning read for free users (proactive gate G5).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('@prisma/client', async () => ({ PrismaClient: (await import('./helpers/memPrisma.js')).PrismaClient }));

const { cycleWindow, computeBalance, bonusExpiresAt } = await import('../services/credits/math.js');
const { CREDIT_PRICES, FREE_ALLOWANCE, WELCOME_BONUS, creditsAvailableFor } = await import('../services/credits/config.js');
const ledger = await import('../services/credits/ledger.js');
const { creditGate } = await import('../middleware/creditGate.js');
const { gateCandidate } = await import('../proactive/gate.js');
const { DEFAULT_PROACTIVE_PREFS } = await import('../proactive/prefs.js');

const D = (s: string) => new Date(s);
const day = (d: Date) => d.toISOString().slice(0, 10);

// ── In-memory ledger + users ─────────────────────────────────────────────────
type Row = { id: string; userId: string; delta: number; cost: number; feature: string; tier: string; cycleKey: string; idempotencyKey: string; createdAt: Date };
function fakeDb(users: Record<string, { id: string; email: string; tier: string; createdAt: Date }>) {
  const rows: Row[] = [];
  return {
    rows,
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
    user: { findUnique: async ({ where }: any) => users[where.id] ?? null },
    creditLedger: {
      findMany: async ({ where }: any) => rows.filter((r) => r.userId === where.userId && r.cycleKey === where.cycleKey),
      count: async ({ where }: any) => rows.filter((r) => Object.entries(where).every(([k, v]) => (r as any)[k] === v)).length,
      findFirst: async ({ where }: any) => rows.find((r) => Object.entries(where).every(([k, v]) => (r as any)[k] === v)) ?? null,
      aggregate: async ({ where }: any) => ({ _sum: { delta: rows.filter((r) => r.userId === where.userId && r.cycleKey === where.cycleKey).reduce((a, r) => a + r.delta, 0) } }),
      create: async ({ data }: any) => {
        if (rows.some((r) => r.userId === data.userId && r.idempotencyKey === data.idempotencyKey)) throw Object.assign(new Error('unique'), { code: 'P2002' });
        const row = { id: String(rows.length + 1), ...data };
        rows.push(row);
        return row;
      },
    },
  };
}

const ENV = ['CREDITS_ENABLED', 'CREDITS_USERS', 'CREDITS_PRO_SOFTCAP', 'CREDITS_SOFTCAP_MODEL'];
const saved: Record<string, string | undefined> = {};
beforeEach(() => { for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; } });
afterEach(() => { for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } vi.useRealTimers(); });

// ── Cycle math ───────────────────────────────────────────────────────────────
describe('cycleWindow — resets on the signup anniversary day', () => {
  it('first cycle starts at signup and ends on the next anniversary', () => {
    const signup = D('2026-03-14T15:30:00Z');
    const w = cycleWindow(signup, D('2026-03-20T00:00:00Z'));
    expect(w.start).toEqual(signup);
    expect(day(w.end)).toBe('2026-04-14');
    expect(w.key).toBe('2026-03-14');
  });

  it('later cycles run anniversary → anniversary (not the calendar 1st)', () => {
    const signup = D('2026-03-14T15:30:00Z');
    const w = cycleWindow(signup, D('2026-06-02T10:00:00Z'));
    expect(day(w.start)).toBe('2026-05-14');
    expect(day(w.end)).toBe('2026-06-14');
    expect(w.key).toBe('2026-05-14');
    // Exactly at the boundary the new cycle has begun.
    expect(cycleWindow(signup, D('2026-06-14T00:00:00Z')).key).toBe('2026-06-14');
  });

  it('Jan 31 signup: resets Feb 28, then Mar 31, then Apr 30', () => {
    const signup = D('2026-01-31T09:00:00Z');
    const first = cycleWindow(signup, D('2026-02-10T00:00:00Z'));
    expect(first.key).toBe('2026-01-31');
    expect(day(first.end)).toBe('2026-02-28');
    const feb = cycleWindow(signup, D('2026-03-05T00:00:00Z'));
    expect(feb.key).toBe('2026-02-28');
    expect(day(feb.end)).toBe('2026-03-31');
    const apr = cycleWindow(signup, D('2026-05-01T00:00:00Z'));
    expect(apr.key).toBe('2026-04-30');
    expect(day(apr.end)).toBe('2026-05-31');
  });

  it('leap year: Jan 31 → Feb 29; Feb 29 signup → Feb 28 the next year', () => {
    expect(day(cycleWindow(D('2028-01-31T00:00:00Z'), D('2028-02-01T00:00:00Z')).end)).toBe('2028-02-29');
    expect(cycleWindow(D('2028-02-29T12:00:00Z'), D('2029-03-01T00:00:00Z')).key).toBe('2029-02-28');
  });

  it('crosses the year boundary', () => {
    const w = cycleWindow(D('2025-06-20T00:00:00Z'), D('2027-01-05T00:00:00Z'));
    expect(w.key).toBe('2026-12-20');
    expect(day(w.end)).toBe('2027-01-20');
  });
});

describe('computeBalance — allowance, welcome bonus, expiry', () => {
  const signup = D('2026-12-01T10:00:00Z');
  const charge = (n: number, at: string) => ({ delta: -n, cost: n, createdAt: D(at) });

  it('a new user has allowance + welcome bonus', () => {
    const v = computeBalance(signup, D('2026-12-02T00:00:00Z'), []);
    expect(v.balance).toBe(FREE_ALLOWANCE + WELCOME_BONUS);
    expect(v.bonus).toBe(WELCOME_BONUS);
    expect(v.bonusExpiresAt?.toISOString()).toBe(bonusExpiresAt(signup).toISOString());
    expect(v.allowance).toBe(40);
  });

  it('spends the bonus first', () => {
    const v = computeBalance(signup, D('2026-12-03T00:00:00Z'), [charge(10, '2026-12-02T00:00:00Z')]);
    expect(v.bonus).toBe(20);
    expect(v.allowanceLeft).toBe(40);
    expect(v.balance).toBe(60);
  });

  it('unused bonus expires after day 7; the allowance stays', () => {
    const v = computeBalance(signup, D('2026-12-08T10:00:01Z'), [charge(10, '2026-12-02T00:00:00Z')]);
    expect(v.bonus).toBe(0);
    expect(v.bonusExpiresAt).toBeNull();
    expect(v.balance).toBe(40);
  });

  it('spending past the bonus inside the window draws the allowance; after expiry only the allowance is left', () => {
    const entries = [charge(36, '2026-12-03T00:00:00Z'), charge(5, '2026-12-20T00:00:00Z')];
    // 30 from bonus, 6 from allowance, then 5 more from allowance.
    expect(computeBalance(signup, D('2026-12-04T00:00:00Z'), entries.slice(0, 1)).balance).toBe(34);
    expect(computeBalance(signup, D('2026-12-21T00:00:00Z'), entries).balance).toBe(29);
  });

  it('never goes below zero; grants top up', () => {
    expect(computeBalance(signup, D('2026-12-20T00:00:00Z'), [charge(45, '2026-12-19T00:00:00Z')]).balance).toBe(0);
    expect(computeBalance(signup, D('2026-12-20T00:00:00Z'), [charge(40, '2026-12-19T00:00:00Z'), { delta: 10, cost: 0, createdAt: D('2026-12-19T01:00:00Z') }]).balance).toBe(10);
  });

  it('a later cycle has the full allowance and no bonus', () => {
    const v = computeBalance(signup, D('2027-01-02T00:00:00Z'), []);
    expect(v.cycleKey).toBe('2027-01-01');
    expect(v.balance).toBe(40);
    expect(v.bonus).toBe(0);
  });
});

// ── Ledger ───────────────────────────────────────────────────────────────────
const FREE = { id: 'u-free', email: 'free@x.io', tier: 'free', createdAt: D('2026-10-05T08:00:00Z') };
const PRO = { id: 'u-pro', email: 'pro@x.io', tier: 'pro', createdAt: D('2026-10-05T08:00:00Z') };
const NOW = D('2026-12-13T12:00:00Z'); // cycle 2026-12-05 → 2027-01-05, no bonus

describe('ledger — flag, check, charge on success', () => {
  let db: ReturnType<typeof fakeDb>;
  beforeEach(() => { db = fakeDb({ [FREE.id]: FREE, [PRO.id]: PRO }); ledger.setCreditsPrismaForTests(db); });

  it('flag off ⇒ no-op: nothing checked, nothing written', async () => {
    const c = await ledger.checkCredits(FREE, 'coach_chat', { now: NOW });
    expect(c.kind).toBe('off');
    expect(await ledger.chargeCredits(FREE, c, NOW)).toBe(false);
    expect(db.rows).toHaveLength(0);
    expect((await ledger.creditsView(FREE, NOW)).enabled).toBe(false);
  });

  it('allowlist by email or id', () => {
    process.env.CREDITS_USERS = 'Free@X.io, someone-else';
    expect(creditsAvailableFor(FREE.id, FREE.email)).toBe(true);
    expect(creditsAvailableFor(PRO.id, PRO.email)).toBe(false);
    process.env.CREDITS_USERS = 'u-pro';
    expect(creditsAvailableFor(PRO.id, null)).toBe(true);
  });

  it('free: charge writes -price into the current cycle; balance drops', async () => {
    process.env.CREDITS_ENABLED = '1';
    const c = await ledger.checkCredits(FREE, 'coach_chat', { now: NOW });
    expect(c).toMatchObject({ kind: 'charge', cost: CREDIT_PRICES.coach_chat });
    expect(await ledger.chargeCredits(FREE, c, NOW)).toBe(true);
    expect(db.rows[0]).toMatchObject({ delta: -2, cost: 2, feature: 'coach_chat', cycleKey: '2026-12-05', tier: 'free' });
    const view = await ledger.creditsView(FREE, NOW);
    expect(view).toMatchObject({ enabled: true, tier: 'free', balance: 38, allowance: 40, bonus: 0, resetsAt: '2027-01-05T00:00:00.000Z' });
    expect(view.prices).toEqual(CREDIT_PRICES);
  });

  it('insufficient ⇒ out_of_credits body with balance, cost, resetsAt', async () => {
    process.env.CREDITS_ENABLED = '1';
    for (let i = 0; i < 4; i++) await ledger.chargeCredits(FREE, await ledger.checkCredits(FREE, 'program_rebuild', { now: NOW }), NOW);
    const c = await ledger.checkCredits(FREE, 'food_photo', { now: NOW });
    expect(c).toEqual({ kind: 'insufficient', body: { code: 'out_of_credits', error: expect.any(String), balance: 0, cost: 1, resetsAt: '2027-01-05T00:00:00.000Z' } });
  });

  it('the anniversary resets the balance (old cycle rows no longer count)', async () => {
    process.env.CREDITS_ENABLED = '1';
    for (let i = 0; i < 4; i++) await ledger.chargeCredits(FREE, await ledger.checkCredits(FREE, 'program_rebuild', { now: NOW }), NOW);
    expect((await ledger.balanceFor(FREE.id, NOW)).balance).toBe(0);
    expect((await ledger.balanceFor(FREE.id, D('2027-01-05T00:00:00Z'))).balance).toBe(40);
  });

  it('a stable key charges once (one lift diagnostic per run)', async () => {
    process.env.CREDITS_ENABLED = '1';
    const key = 'lift_diagnostic:s1';
    await ledger.chargeCredits(FREE, await ledger.checkCredits(FREE, 'lift_diagnostic', { key, now: NOW }), NOW);
    const again = await ledger.checkCredits(FREE, 'lift_diagnostic', { key, now: NOW });
    expect(again).toMatchObject({ kind: 'charge', alreadyCharged: true });
    expect(await ledger.chargeCredits(FREE, again, NOW)).toBe(false);
    expect(db.rows).toHaveLength(1);
    expect((await ledger.balanceFor(FREE.id, NOW)).balance).toBe(30);
  });

  it('Pro is unlimited: never refused, usage recorded at delta 0', async () => {
    process.env.CREDITS_ENABLED = '1';
    for (let i = 0; i < 10; i++) {
      const c = await ledger.checkCredits(PRO, 'program_rebuild', { now: NOW });
      expect(c.kind).toBe('pro');
      await ledger.chargeCredits(PRO, c, NOW);
    }
    expect(db.rows.every((r) => r.delta === 0 && r.cost === 10)).toBe(true);
    const view = await ledger.creditsView(PRO, NOW);
    expect(view).toMatchObject({ enabled: true, balance: null, used: 100 });
  });

  it('Pro past the soft cap → cheaper coach model (or unchanged when unset)', async () => {
    process.env.CREDITS_ENABLED = '1';
    process.env.CREDITS_PRO_SOFTCAP = '20';
    let c = await ledger.checkCredits(PRO, 'coach_chat', { now: NOW });
    expect(ledger.softCapModelFor(PRO, c)).toBeNull();
    await ledger.chargeCredits(PRO, await ledger.checkCredits(PRO, 'program_rebuild', { now: NOW }), NOW);
    await ledger.chargeCredits(PRO, await ledger.checkCredits(PRO, 'program_rebuild', { now: NOW }), NOW);
    c = await ledger.checkCredits(PRO, 'coach_chat', { now: NOW });
    expect(c).toMatchObject({ kind: 'pro', overSoftCap: true });
    expect(ledger.softCapModelFor(PRO, c)).toBeNull();
    process.env.CREDITS_SOFTCAP_MODEL = 'claude-haiku-cheap';
    expect(ledger.softCapModelFor(PRO, c)).toBe('claude-haiku-cheap');
  });
});

// ── Express gate ─────────────────────────────────────────────────────────────
describe('creditGate — 402, charge on success only', () => {
  let db: ReturnType<typeof fakeDb>;
  beforeEach(() => {
    db = fakeDb({ [FREE.id]: FREE, [PRO.id]: PRO });
    ledger.setCreditsPrismaForTests(db);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  function app(user: any, status: number) {
    const a = express();
    a.use((req, _res, next) => { (req as any).user = { id: user.id, email: user.email, tier: user.tier }; next(); });
    a.post('/x', creditGate('form_video'), (_req, res) => { res.status(status).json({ ok: status < 400 }); });
    return a;
  }
  const settle = () => new Promise((r) => setImmediate(r));

  it('flag off: handler runs, nothing charged', async () => {
    const r = await request(app(FREE, 200)).post('/x');
    expect(r.status).toBe(200);
    await settle();
    expect(db.rows).toHaveLength(0);
  });

  it('2xx charges the price', async () => {
    process.env.CREDITS_ENABLED = '1';
    expect((await request(app(FREE, 200)).post('/x')).status).toBe(200);
    await settle(); await settle();
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0]).toMatchObject({ delta: -5, feature: 'form_video' });
  });

  it('a failed call (5xx) or a 4xx burns nothing', async () => {
    process.env.CREDITS_ENABLED = '1';
    expect((await request(app(FREE, 502)).post('/x')).status).toBe(502);
    expect((await request(app(FREE, 400)).post('/x')).status).toBe(400);
    await settle(); await settle();
    expect(db.rows).toHaveLength(0);
  });

  it('insufficient → 402 out_of_credits and the handler never runs', async () => {
    process.env.CREDITS_ENABLED = '1';
    for (let i = 0; i < 8; i++) await ledger.chargeCredits(FREE, await ledger.checkCredits(FREE, 'form_video', { now: NOW }), NOW);
    const r = await request(app(FREE, 200)).post('/x');
    expect(r.status).toBe(402);
    expect(r.body).toEqual({ code: 'out_of_credits', error: expect.any(String), balance: 0, cost: 5, resetsAt: '2027-01-05T00:00:00.000Z' });
  });

  it('Pro passes with zero balance impact', async () => {
    process.env.CREDITS_ENABLED = '1';
    for (let i = 0; i < 20; i++) expect((await request(app(PRO, 200)).post('/x')).status).toBe(200);
    await settle(); await settle();
    expect(db.rows.every((r) => r.delta === 0)).toBe(true);
  });
});

// ── Proactive: weekly morning read for free users with credits (G5) ──────────
describe('G5 · free users with credits get the morning read once a week', () => {
  const now = new Date('2026-10-30T11:02:00Z');
  const base = () => ({
    kind: 'checkin' as const, topic: 'recovery', threadId: null, thread: null, prefs: { ...DEFAULT_PROACTIVE_PREFS }, tier: 'free',
    localHour: 7, localDate: '2026-10-30', tz: 'UTC', recent: [] as any[], sessions: 20, mealDays: 10, creditsChat: true,
  });
  const sent = (when: string, kind = 'checkin') => ({ kind, topic: 'x', channel: 'chat', createdAt: when, outcome: null });

  it('without credits a free user still gets nothing (flag off = unchanged)', () => {
    expect(gateCandidate({ ...base(), creditsChat: false }, now)).toMatchObject({ allow: false, reason: 'free_tier' });
  });
  it('first morning of the week is allowed, the rest of that read too', () => {
    expect(gateCandidate(base(), now).allow).toBe(true);
    expect(gateCandidate({ ...base(), recent: [sent('2026-10-30T07:00:00Z')] }, now).allow).toBe(true);
  });
  it('another morning inside 7 days is refused', () => {
    expect(gateCandidate({ ...base(), recent: [sent('2026-10-26T07:00:00Z')] }, now)).toMatchObject({ allow: false, reason: 'free_weekly' });
    expect(gateCandidate({ ...base(), recent: [sent('2026-10-22T07:00:00Z')] }, now).allow).toBe(true);
  });
  it('safety stays a screen line for free users', () => {
    expect(gateCandidate({ ...base(), kind: 'safety' }, now)).toMatchObject({ allow: true, reason: 'safety: screen line for a free user' });
  });
  it('Pro is untouched by G5', () => {
    expect(gateCandidate({ ...base(), tier: 'pro', recent: [sent('2026-10-29T07:00:00Z')] }, now).reason).not.toBe('free_weekly');
  });
});


// ── Credit packs (App Store consumables) ─────────────────────────────────────
describe('credit packs — wallet never resets, spent last, refundable', () => {
  let db: ReturnType<typeof fakeDb>;
  const PACK = 'io.axiomtraining.app.credits.100';
  beforeEach(() => { db = fakeDb({ [FREE.id]: FREE, [PRO.id]: PRO }); ledger.setCreditsPrismaForTests(db); process.env.CREDITS_ENABLED = '1'; });

  it('grants once per App Store transaction (retries and restores never double-grant)', async () => {
    expect(await ledger.grantPack(FREE.id, PACK, 'tx-1', 'free')).toEqual({ granted: true, credits: 100 });
    expect(await ledger.grantPack(FREE.id, PACK, 'tx-1', 'free')).toEqual({ granted: false, credits: 100 });
    expect(await ledger.grantPack(FREE.id, 'io.axiomtraining.app.pro.monthly', 'tx-2', 'free')).toEqual({ granted: false, credits: 0 });
    const view = await ledger.creditsView(FREE, NOW);
    expect(view).toMatchObject({ balance: 140, purchased: 100 });
    expect(view.packs).toEqual({ [PACK]: 100 });
  });

  it('monthly allowance pays first; the wallet covers only what it cannot', async () => {
    await ledger.grantPack(FREE.id, PACK, 'tx-1', 'free');
    for (let i = 0; i < 19; i++) await ledger.chargeCredits(FREE, await ledger.checkCredits(FREE, 'coach_chat', { now: NOW }), NOW);
    expect(await ledger.creditsView(FREE, NOW)).toMatchObject({ balance: 102, purchased: 100 });
    // 2 allowance credits left; a 5-credit form video takes 2 from the month and 3 from the wallet.
    await ledger.chargeCredits(FREE, await ledger.checkCredits(FREE, 'form_video', { now: NOW }), NOW);
    expect(await ledger.creditsView(FREE, NOW)).toMatchObject({ balance: 97, purchased: 97 });
    const walletRow = db.rows.find((r) => r.cycleKey === 'wallet' && r.delta < 0)!;
    expect(walletRow).toMatchObject({ delta: -3, cost: 0, feature: 'form_video' });
  });

  it('bought credits survive the monthly reset', async () => {
    await ledger.grantPack(FREE.id, PACK, 'tx-1', 'free');
    for (let i = 0; i < 25; i++) await ledger.chargeCredits(FREE, await ledger.checkCredits(FREE, 'coach_chat', { now: NOW }), NOW);
    expect(await ledger.creditsView(FREE, NOW)).toMatchObject({ purchased: 90, balance: 90 });
    const nextCycle = new Date(NOW.getTime() + 40 * 86_400_000);
    expect(await ledger.creditsView(FREE, nextCycle)).toMatchObject({ purchased: 90, balance: 130 });
  });

  it('with an empty month, a free user with a pack is not refused', async () => {
    for (let i = 0; i < 20; i++) await ledger.chargeCredits(FREE, await ledger.checkCredits(FREE, 'coach_chat', { now: NOW }), NOW);
    expect((await ledger.checkCredits(FREE, 'coach_chat', { now: NOW })).kind).toBe('insufficient');
    await ledger.grantPack(FREE.id, PACK, 'tx-1', 'free');
    expect((await ledger.checkCredits(FREE, 'coach_chat', { now: NOW })).kind).toBe('charge');
  });

  it('a refund takes the credits back once; the shown balance never goes below 0', async () => {
    await ledger.grantPack(FREE.id, PACK, 'tx-1', 'free');
    for (let i = 0; i < 70; i++) await ledger.chargeCredits(FREE, await ledger.checkCredits(FREE, 'coach_chat', { now: NOW }), NOW);
    expect(await ledger.revokePack('tx-1')).toBe(true);
    expect(await ledger.revokePack('tx-1')).toBe(false);
    expect(await ledger.revokePack('unknown')).toBe(false);
    expect(await ledger.creditsView(FREE, NOW)).toMatchObject({ purchased: 0, balance: 0 });
  });
});

describe('packRejection — only real, live, in-app packs grant', async () => {
  vi.mock('../services/posthogClient.js', () => ({ default: { capture: () => {}, captureException: () => {} } }));
  const { packRejection } = await import('../routes/appleIap.js');
  const ok = { productId: 'io.axiomtraining.app.credits.100', bundleId: 'io.axiomtraining.app', environment: 'Production' };
  it('accepts a production pack, refuses everything else', () => {
    expect(packRejection(ok, true)).toBeNull();
    expect(packRejection({ ...ok, productId: 'io.axiomtraining.app.pro.monthly' }, true)?.code).toBe('not_a_pack');
    expect(packRejection({ ...ok, bundleId: 'com.other' }, true)?.code).toBe('wrong_app');
    expect(packRejection({ ...ok, revocationDate: 1 }, true)?.code).toBe('revoked');
    expect(packRejection({ ...ok, environment: 'Sandbox' }, true)?.code).toBe('sandbox_purchase');
    expect(packRejection({ ...ok, environment: 'Sandbox' }, false)).toBeNull();
  });
});

// ── Credits are the only limit ───────────────────────────────────────────────
describe('credits on ⇒ no daily caps for a free account', () => {
  let db: ReturnType<typeof fakeDb>;
  beforeEach(() => { db = fakeDb({ [FREE.id]: FREE, [PRO.id]: PRO }); ledger.setCreditsPrismaForTests(db); process.env.CREDITS_ENABLED = '1'; });
  const res = () => { const r: any = { statusCode: 200, locals: {}, status(c: number) { this.statusCode = c; return this; }, json(b: any) { this.body = b; return this; } }; return r; };

  it('coach chat: the daily turn cap stands down (no counter touched)', async () => {
    const { checkAgentRateLimit } = await import('../middleware/checkAgentRateLimit.js');
    let nexted = false;
    const r = res();
    await checkAgentRateLimit({ user: { id: FREE.id, email: FREE.email, tier: 'free' } } as any, r, () => { nexted = true; });
    expect(nexted).toBe(true);
    expect(r.statusCode).toBe(200);
  });

  it('AI meal logs: the 7-a-day cap stands down', async () => {
    const { consumeMealLoggingQuota } = await import('../services/nutritionShared.js');
    const untouched: any = { user: { updateMany: () => { throw new Error('daily counter touched'); }, findUnique: () => { throw new Error('daily counter touched'); } } };
    const r = res();
    expect(await consumeMealLoggingQuota(untouched, FREE.id, 'free', r)).toBe(true);
    expect(r.statusCode).toBe(200);
  });

  it('form checks and lift diagnostics: no daily quota', async () => {
    const { peekDailyQuota, consumeDailyQuota, FEATURE } = await import('../services/featureUsageService.js');
    for (const f of [FEATURE.FORM_VIDEO, FEATURE.LIFT_DIAGNOSTIC]) {
      expect(await peekDailyQuota(FREE.id, 'free', f)).toMatchObject({ allowed: true, limit: null, remaining: null });
      expect(await consumeDailyQuota(FREE.id, 'free', f)).toMatchObject({ allowed: true, limit: null });
    }
  });

  it('a credit-priced analysis request skips the daily analysis cap', async () => {
    const { checkAnalysisRateLimit } = await import('../middleware/rateLimit.js');
    let nexted = false;
    const r = res();
    r.locals.credits = { kind: 'charge' };
    r.setHeader = () => {};
    await checkAnalysisRateLimit({ user: { id: FREE.id, email: FREE.email, tier: 'free' }, ip: '10.0.0.9', headers: {}, get: () => undefined } as any, r, () => { nexted = true; });
    expect(nexted).toBe(true);
  });

  it('creditsOnFor matches an allowlisted email from the user row', async () => {
    delete process.env.CREDITS_ENABLED;
    expect(await ledger.creditsOnFor(FREE.id)).toBe(false);
    process.env.CREDITS_USERS = FREE.email;
    expect(await ledger.creditsOnFor(FREE.id)).toBe(true);
    expect(await ledger.creditsOnFor(PRO.id)).toBe(false);
  });
});

describe('chargeCoachTurn — program-intake turns are free', () => {
  let db: ReturnType<typeof fakeDb>;
  beforeEach(() => { db = fakeDb({ [FREE.id]: FREE, [PRO.id]: PRO }); ledger.setCreditsPrismaForTests(db); process.env.CREDITS_ENABLED = '1'; });
  const turn = async (user: any, tools: string[]) => {
    const c = await ledger.checkCredits(user, 'coach_chat', { now: NOW });
    await ledger.chargeCoachTurn(user, c, tools, NOW);
  };

  it('an intake question costs nothing and is recorded', async () => {
    const before = (await ledger.balanceFor(FREE.id, NOW)).balance;
    await turn(FREE, ['update_coaching_profile', 'next_intake_question']);
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0]).toMatchObject({ delta: 0, cost: 0, feature: 'coach_intake' });
    expect((await ledger.balanceFor(FREE.id, NOW)).balance).toBe(before);
  });

  it('any other reply costs 2', async () => {
    await turn(FREE, ['read_program']);
    await turn(FREE, []);
    expect(db.rows.map((r) => r.delta)).toEqual([-2, -2]);
  });

  it('the free intake allowance runs out after 12 turns', async () => {
    for (let i = 0; i < 13; i++) await turn(FREE, ['next_intake_question']);
    expect(db.rows.filter((r) => r.feature === 'coach_intake')).toHaveLength(12);
    expect(db.rows[12]).toMatchObject({ delta: -2, feature: 'coach_chat' });
  });

  it('Pro usage is still recorded at cost', async () => {
    await turn(PRO, ['next_intake_question']);
    expect(db.rows[0]).toMatchObject({ delta: 0, cost: 2, feature: 'coach_chat', tier: 'pro' });
  });
});
