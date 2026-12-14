// Stripe credit packs: a pack Checkout grants credits once and never touches
// the tier; a full refund takes them back; the checkout route only sells to
// free users with credits on.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const m = vi.hoisted(() => ({
  userUpdate: vi.fn(async (_a?: any) => ({})),
  userFindUnique: vi.fn(async (_a?: any): Promise<any> => ({ tier: 'free', email: 'a@b.co', name: 'A', stripeCustomerId: 'cus_1' })),
  retrieve: vi.fn(),
  create: vi.fn(async (_a?: any) => ({ url: 'https://checkout.stripe.com/c/pay/cs_x' })),
  grantPack: vi.fn(async (..._a: any[]) => ({ granted: true, credits: 100 })),
  revokePack: vi.fn(async (_a?: any) => true),
  creditsOn: { v: true },
}));

vi.mock('@prisma/client', () => ({
  PrismaClient: vi.fn(function (this: any) {
    this.user = { update: m.userUpdate, findFirst: vi.fn(async () => null), findUnique: m.userFindUnique };
    this.affiliate = { findUnique: vi.fn() };
    this.affiliateCommission = { findFirst: vi.fn() };
  }),
}));
vi.mock('../services/stripeService.js', () => ({
  stripe: {
    webhooks: { constructEvent: (raw: any) => (typeof raw === 'string' ? JSON.parse(raw) : raw) },
    checkout: { sessions: { retrieve: m.retrieve, create: m.create } },
    customers: { create: vi.fn(async () => ({ id: 'cus_new' })) },
    subscriptions: { retrieve: vi.fn() },
  },
}));
vi.mock('../services/affiliateService.js', () => ({ recordCommission: vi.fn(), getOrCreateAffiliateCoupon: vi.fn(), renewalCommissionBaseCents: () => 0 }));
vi.mock('../middleware/requireAuth.js', () => ({ requireAuth: (req: any, _s: any, n: any) => { req.user = { id: 'u1', email: 'a@b.co', tier: 'free' }; n(); } }));
vi.mock('../services/posthogClient.js', () => ({ default: { capture: vi.fn(), captureException: vi.fn() } }));
vi.mock('../services/credits/ledger.js', () => ({ grantPack: m.grantPack, revokePack: m.revokePack }));
vi.mock('../services/credits/config.js', async (orig) => ({ ...(await orig<any>()), creditsAvailableFor: () => m.creditsOn.v }));

process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
process.env.STRIPE_PRO_PRICE_ID = 'price_pro';
process.env.STRIPE_CREDIT_PACK_PRICE_ID = 'price_pack';

const pack = await import('../services/credits/stripePack.js');
const { default: paymentsRouter, __resetWebhookDedupeForTests } = await import('../routes/payments.js');
const app = express();
app.use(express.json());
app.use('/api', paymentsRouter);

const packSession = (over: any = {}) => ({
  id: 'cs_pack', mode: 'payment', payment_status: 'paid', payment_intent: 'pi_1', customer: 'cus_1',
  metadata: { userId: 'u1', kind: 'credit_pack', productId: 'io.axiomtraining.app.credits.100' },
  line_items: { data: [{ price: { id: 'price_pack' }, quantity: 1 }] }, ...over,
});
const hook = (id: string, type: string, object: any) =>
  request(app).post('/api/payments/webhook').set('stripe-signature', 'sig').send({ id, type, data: { object } });

beforeEach(() => {
  __resetWebhookDedupeForTests();
  vi.clearAllMocks();
  m.creditsOn.v = true;
  process.env.STRIPE_CREDIT_PACK_PRICE_ID = 'price_pack';
});

describe('packCheckoutGrant', () => {
  it('accepts our paid pack session', () => {
    expect(pack.packCheckoutGrant(packSession(), 'price_pack')).toEqual({ ok: true, userId: 'u1', productId: 'io.axiomtraining.app.credits.100', paymentIntent: 'pi_1', credits: 100 });
  });
  it('refuses unpaid, wrong price, quantity > 1, subscriptions, foreign sessions and no price configured', () => {
    expect(pack.packCheckoutGrant(packSession({ payment_status: 'unpaid' }), 'price_pack').ok).toBe(false);
    expect(pack.packCheckoutGrant(packSession({ line_items: { data: [{ price: { id: 'price_pro' }, quantity: 1 }] } }), 'price_pack').ok).toBe(false);
    expect(pack.packCheckoutGrant(packSession({ line_items: { data: [{ price: { id: 'price_pack' }, quantity: 3 }] } }), 'price_pack').ok).toBe(false);
    expect(pack.packCheckoutGrant(packSession({ mode: 'subscription' }), 'price_pack').ok).toBe(false);
    expect(pack.packCheckoutGrant(packSession({ metadata: { userId: 'u1' } }), 'price_pack').ok).toBe(false);
    expect(pack.packCheckoutGrant(packSession(), null).ok).toBe(false);
  });
  it('only full refunds reverse a pack', () => {
    expect(pack.refundedPaymentIntent({ refunded: true, payment_intent: 'pi_1' })).toBe('pi_1');
    expect(pack.refundedPaymentIntent({ refunded: false, payment_intent: 'pi_1' })).toBeNull();
  });
});

describe('webhook', () => {
  it('a pack checkout grants 100 credits keyed on the payment, and never changes the tier', async () => {
    m.retrieve.mockResolvedValue(packSession());
    const r = await hook('evt_p1', 'checkout.session.completed', { id: 'cs_pack' });
    expect(r.status).toBe(200);
    expect(m.grantPack).toHaveBeenCalledWith('u1', 'io.axiomtraining.app.credits.100', 'stripe:pi_1', 'free');
    expect(m.userUpdate).not.toHaveBeenCalled();
  });
  it('a replayed event grants once', async () => {
    m.retrieve.mockResolvedValue(packSession());
    await hook('evt_p2', 'checkout.session.completed', { id: 'cs_pack' });
    await hook('evt_p2', 'checkout.session.completed', { id: 'cs_pack' });
    expect(m.grantPack).toHaveBeenCalledTimes(1);
  });
  it('a pack session for the wrong price grants nothing (and no Pro)', async () => {
    m.retrieve.mockResolvedValue(packSession({ line_items: { data: [{ price: { id: 'price_other' }, quantity: 1 }] } }));
    await hook('evt_p3', 'checkout.session.completed', { id: 'cs_pack' });
    expect(m.grantPack).not.toHaveBeenCalled();
    expect(m.userUpdate).not.toHaveBeenCalled();
  });
  it('a Pro checkout still upgrades as before', async () => {
    m.retrieve.mockResolvedValue({ id: 'cs_pro', client_reference_id: 'u1', metadata: {}, customer: 'cus_1', subscription: null, payment_status: 'paid', line_items: { data: [{ price: { id: 'price_pro' } }] } });
    await hook('evt_p4', 'checkout.session.completed', { id: 'cs_pro' });
    expect(m.grantPack).not.toHaveBeenCalled();
    expect(m.userUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ tier: 'pro' }) }));
  });
  it('a full refund revokes; a partial one does not', async () => {
    await hook('evt_r1', 'charge.refunded', { refunded: true, payment_intent: 'pi_1' });
    expect(m.revokePack).toHaveBeenCalledWith('stripe:pi_1');
    m.revokePack.mockClear();
    await hook('evt_r2', 'charge.refunded', { refunded: false, payment_intent: 'pi_1' });
    expect(m.revokePack).not.toHaveBeenCalled();
  });
});

describe('POST /payments/credits/checkout', () => {
  it('creates a one-time Checkout for the pack with server-side metadata', async () => {
    const r = await request(app).post('/api/payments/credits/checkout').send({ platform: 'mobile' });
    expect(r.status).toBe(200);
    expect(r.body.url).toContain('checkout.stripe.com');
    const args = (m.create.mock.calls[0] as any)[0];
    expect(args.mode).toBe('payment');
    expect(args.line_items).toEqual([{ price: 'price_pack', quantity: 1 }]);
    expect(args.metadata).toEqual({ userId: 'u1', kind: 'credit_pack', productId: 'io.axiomtraining.app.credits.100' });
    expect(args.payment_intent_data.metadata.kind).toBe('credit_pack');
    expect(args.success_url).toContain('/payments/return?status=success');
  });
  it('503 when no pack price is configured', async () => {
    delete process.env.STRIPE_CREDIT_PACK_PRICE_ID;
    const r = await request(app).post('/api/payments/credits/checkout').send({});
    expect(r.status).toBe(503);
  });
  it('refuses Pro users and accounts with credits off', async () => {
    m.userFindUnique.mockResolvedValueOnce({ tier: 'pro', email: 'a@b.co', name: 'A', stripeCustomerId: 'cus_1' });
    expect((await request(app).post('/api/payments/credits/checkout').send({})).body.code).toBe('already_pro');
    m.creditsOn.v = false;
    expect((await request(app).post('/api/payments/credits/checkout').send({})).body.code).toBe('credits_off');
    expect(m.create).not.toHaveBeenCalled();
  });
});
