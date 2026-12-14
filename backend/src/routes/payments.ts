import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { stripe } from '../services/stripeService.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { invalidateAuthCache } from '../middleware/authSessionCache.js';
import { recordCommission, getOrCreateAffiliateCoupon, renewalCommissionBaseCents } from '../services/affiliateService.js';
import posthog from '../services/posthogClient.js';
import { safeReturnPath } from '../services/checkoutReturn.js';
import { REFERRAL_TRIAL_DAYS } from '../services/referralOffer.js';
import { packCheckoutGrant, refundedPaymentIntent, stripePackPriceId, stripePackTxId, PACK_KIND, STRIPE_PACK_PRODUCT } from '../services/credits/stripePack.js';
import { grantPack, revokePack } from '../services/credits/ledger.js';
import { creditsAvailableFor, isProTier } from '../services/credits/config.js';

const FRONTEND_URL = process.env.FRONTEND_URL || 'https://axiomtraining.io';

const router = Router();
const prisma = new PrismaClient();

// ─── Webhook hardening ───────────────────────────────────────────────────────

/** Price ids a completed Checkout may be for: STRIPE_PRO_PRICE_ID plus any in STRIPE_EXTRA_PRICE_IDS (comma-separated, e.g. a Payment Link's price). */
export function allowedPriceIds(): Set<string> {
  return new Set(
    [process.env.STRIPE_PRO_PRICE_ID, ...(process.env.STRIPE_EXTRA_PRICE_IDS || '').split(',')]
      .map((p) => (p || '').trim())
      .filter(Boolean),
  );
}

/**
 * Should a completed Checkout Session grant Pro? Paid, or legitimately free
 * (trial / 100% coupon → 'no_payment_required'), and for our Pro price.
 * 'unpaid' (delayed methods that haven't cleared) waits for a later event.
 * Exported for tests.
 */
export function checkoutGrantsPro(session: any): { ok: true } | { ok: false; reason: string } {
  const status = session?.payment_status;
  if (status !== 'paid' && status !== 'no_payment_required') return { ok: false, reason: `payment_status=${status}` };
  const allowed = allowedPriceIds();
  if (allowed.size === 0) return { ok: false, reason: 'no price configured' };
  const items: any[] = session?.line_items?.data ?? [];
  if (!items.length) return { ok: false, reason: 'no line items' };
  const priceIds = items.map((li) => li?.price?.id).filter(Boolean);
  if (!priceIds.length || !priceIds.every((id) => allowed.has(id))) return { ok: false, reason: `unexpected price ${priceIds.join(',') || 'none'}` };
  return { ok: true };
}

// Stripe retries for up to 3 days and may deliver the same event more than
// once; replaying checkout.session.completed re-granted Pro and re-recorded
// commission. Remember handled ids (single process; see rateLimiter.ts).
const EVENT_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const handledEvents = new Map<string, number>();
const inFlightEvents = new Set<string>();
function seenEvent(id: string, now = Date.now()): boolean {
  for (const [k, exp] of handledEvents) { if (exp < now) handledEvents.delete(k); else break; }
  return handledEvents.has(id) || inFlightEvents.has(id);
}
/** Test hook. */
export function __resetWebhookDedupeForTests() { handledEvents.clear(); inFlightEvents.clear(); }

// GET /api/payments/referral-code/:code — validate a referral code before
// checkout so the paywall can show real feedback instead of a silent no-op.
// Public by design: codes are meant to be shared (?ref= links); this returns
// only that the code exists and the generic discount — never affiliate PII.
router.get('/payments/referral-code/:code', async (req, res) => {
  try {
    const code = String(req.params.code ?? '').trim().toUpperCase();
    if (!code || code.length > 32) return res.json({ valid: false });
    const affiliate = await prisma.affiliate.findUnique({ where: { referralCode: code } });
    if (!affiliate) return res.json({ valid: false });
    res.json({ valid: true, code, discountPercent: Math.round((affiliate.discountRate ?? 0.2) * 100) });
  } catch (err) {
    console.error('Referral code check error:', err);
    res.status(500).json({ error: 'Failed to check code' });
  }
});

// GET /api/payments/return?status=success|cancelled — Checkout's success/
// cancel URLs must be https, so mobile sessions land here and get bounced
// into the app's custom scheme. The in-app browser tab (ASWebAuthentication
// Session / Chrome Custom Tabs) intercepts the axiom:// navigation, closes
// itself, and hands the URL back to the upgrade sheet.
router.get('/payments/return', (req, res) => {
  const status = req.query.status === 'success' ? 'success' : 'cancelled';
  res.redirect(302, `axiom://checkout?status=${status}`);
});

// GET /api/payments/status
router.get('/payments/status', requireAuth, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { tier: true, stripeSubStatus: true, stripeCustomerId: true }
    });
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ tier: user.tier, subStatus: user.stripeSubStatus });
  } catch (err) {
    console.error('Payments status error:', err);
    res.status(500).json({ error: 'Failed to fetch payment status' });
  }
});

// POST /api/payments/portal — Stripe billing portal session
router.post('/payments/portal', requireAuth, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { stripeCustomerId: true, email: true },
    });

    let customerId = user?.stripeCustomerId;

    // Fallback: look up Stripe customer by email if no customerId stored locally.
    // This handles users who subscribed via the direct Stripe checkout link before
    // the webhook was configured to save stripeCustomerId.
    if (!customerId && user?.email) {
      const customers = await stripe.customers.list({ email: user.email, limit: 1 });
      if (customers.data.length > 0) {
        customerId = customers.data[0].id;
        // Persist for future requests
        await prisma.user.update({
          where: { id: req.user!.id },
          data: { stripeCustomerId: customerId },
        });
      }
    }

    if (!customerId) {
      return res.status(400).json({ error: 'No billing account found. Please subscribe first.' });
    }

    // Try to create portal session; if customer ID is stale, clear it and re-lookup by email
    let portalSession;
    try {
      portalSession = await stripe.billingPortal.sessions.create({
        customer: customerId,
        return_url: `${FRONTEND_URL}/settings`,
      });
    } catch (stripeErr: any) {
      if (stripeErr?.code === 'resource_missing' && user?.email) {
        // Stale customer ID — clear it, then try email lookup
        await prisma.user.update({ where: { id: req.user!.id }, data: { stripeCustomerId: null } });

        const customers = await stripe.customers.list({ email: user.email, limit: 1 });
        if (customers.data.length === 0) {
          return res.status(400).json({ error: 'No active subscription found. Please subscribe first.' });
        }
        const freshCustomerId = customers.data[0].id;
        await prisma.user.update({ where: { id: req.user!.id }, data: { stripeCustomerId: freshCustomerId } });

        portalSession = await stripe.billingPortal.sessions.create({
          customer: freshCustomerId,
          return_url: `${FRONTEND_URL}/settings`,
        });
      } else {
        throw stripeErr;
      }
    }

    res.json({ url: portalSession.url });
  } catch (err: any) {
    console.error('Portal session error:', err);
    res.status(500).json({ error: 'Failed to create portal session' });
  }
});

// POST /api/payments/webhook — raw body
router.post('/payments/webhook', async (req, res) => {
  const sig = req.headers['stripe-signature'] as string;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!webhookSecret) {
    console.error('STRIPE_WEBHOOK_SECRET not set');
    return res.status(500).json({ error: 'Webhook secret not configured' });
  }

  const rawBody = (req as any).rawBody ?? req.body;

  let event: any;
  try {
    event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret);
  } catch (err: any) {
    console.error('Webhook signature verification failed:', err.message);
    return res.status(400).json({ error: 'Invalid webhook signature' });
  }

  const eventId: string | undefined = event?.id;
  if (eventId && seenEvent(eventId)) {
    console.log(`[stripe] duplicate event ${eventId} (${event.type}) ignored`);
    return res.json({ received: true, duplicate: true });
  }
  if (eventId) inFlightEvents.add(eventId);

  try {
    if (event.type === 'checkout.session.completed') {
      // Re-fetch with expansion so we can read the promo code and line items
      const session = await stripe.checkout.sessions.retrieve(
        (event.data.object as any).id,
        { expand: ['total_details.breakdown', 'line_items'] }
      ) as any;
      // Credit pack (Stripe Checkout, mode=payment): grant into the wallet and
      // stop. Never touches the tier, so it can't create or change Pro.
      if ((session.metadata as any)?.kind === PACK_KIND) {
        const pack = packCheckoutGrant(session);
        if (!pack.ok) {
          console.error(`[stripe] credit pack checkout ${session.id} NOT granted: ${pack.reason}`);
        } else {
          const u = await prisma.user.findUnique({ where: { id: pack.userId }, select: { tier: true } });
          const { granted, credits } = await grantPack(pack.userId, pack.productId, stripePackTxId(pack.paymentIntent), u?.tier ?? 'free');
          console.log(`[stripe] credit pack ${granted ? 'granted' : 'already granted'}: ${credits} credits to ${pack.userId} (${pack.paymentIntent})`);
          if (granted) posthog.capture({ distinctId: pack.userId, event: 'credit_pack_purchased', properties: { product_id: pack.productId, credits, provider: 'stripe' } });
        }
        if (eventId) { inFlightEvents.delete(eventId); handledEvents.set(eventId, Date.now() + EVENT_TTL_MS); }
        return res.json({ received: true });
      }
      // Our own sessions carry metadata.userId (set server-side);
      // client_reference_id can also arrive from a public Payment Link URL.
      const userId = (session.metadata as any)?.userId || session.client_reference_id;
      const customerId = session.customer as string | null;
      const grant = checkoutGrantsPro(session);
      if (userId && !grant.ok) {
        console.error(`[stripe] checkout ${session.id} for ${userId} NOT granting Pro: ${grant.reason}`);
      }

      if (userId && grant.ok) {
        await prisma.user.update({
          where: { id: userId },
          data: {
            tier: 'pro',
            stripeCustomerId: customerId,
            stripeSubStatus: 'active'
          }
        });
        invalidateAuthCache(userId);
        console.log(`✓ User ${userId} upgraded to pro`);
        posthog.capture({
          distinctId: userId,
          event: 'subscription_checkout_completed',
          properties: {
            provider: 'stripe',
            subscription_id: session.subscription ?? null,
            customer_id: customerId ?? null,
          },
        });
      }

      // ── Record affiliate commission on initial purchase ───────────────────
      // affiliateId is set in session.metadata when checkout was created via /create-checkout
      const affiliateId = (session.metadata as any)?.affiliateId as string | undefined;
      if (affiliateId && session.subscription && grant.ok) {
        // Trialing referrals complete checkout with amount_total 0 — no money
        // moved, so no commission yet. Record a 0¢ marker anyway: renewals
        // attribute by looking up prior commission rows for the subscription,
        // and the first PAID invoice (subscription_cycle) then records the
        // real commission on the pre-discount price.
        const sub = await stripe.subscriptions.retrieve(session.subscription as string);
        const originalAmountCents = session.amount_total
          ? (sub.items.data[0]?.price?.unit_amount ?? session.amount_total)
          : 0;
        await recordCommission({
          affiliateId,
          stripeSubscriptionId: session.subscription as string,
          stripeInvoiceId: `checkout_${session.id}`,
          stripeCustomerId: session.customer as string,
          originalAmountCents,
        });
      }
    } else if (event.type === 'invoice.payment_succeeded') {
      const invoice = event.data.object as any;
      // Only fire on renewals (subscription_cycle), not the initial invoice
      if (invoice.billing_reason === 'subscription_cycle' && invoice.subscription) {
        // Look up which affiliate owns this subscription via commission history
        const existing = await prisma.affiliateCommission.findFirst({
          where: { stripeSubscriptionId: invoice.subscription },
          orderBy: { createdAt: 'asc' },
        });
        if (existing) {
          await recordCommission({
            affiliateId: existing.affiliateId,
            stripeSubscriptionId: invoice.subscription,
            stripeInvoiceId: invoice.id,
            stripeCustomerId: invoice.customer,
            // Pre-discount basis — the affiliate's commissionRate applies to
            // the original price, not what the discounted user actually paid.
            originalAmountCents: renewalCommissionBaseCents(invoice),
          });
        }
      }
    } else if (event.type === 'customer.subscription.updated') {
      const subscription = event.data.object;
      const customerId = subscription.customer;
      const status = subscription.status; // active, past_due, canceled, unpaid, etc.

      const user = await prisma.user.findFirst({ where: { stripeCustomerId: customerId } });
      if (user) {
        const newTier = status === 'active' ? 'pro' : user.tier;
        await prisma.user.update({
          where: { id: user.id },
          data: { stripeSubStatus: status, tier: newTier }
        });
        invalidateAuthCache(user.id);
        console.log(`✓ User ${user.id} subscription updated: ${status}`);
      }
    } else if (event.type === 'customer.subscription.deleted') {
      const subscription = event.data.object;
      const customerId = subscription.customer;

      const user = await prisma.user.findFirst({ where: { stripeCustomerId: customerId } });
      if (user) {
        await prisma.user.update({
          where: { id: user.id },
          data: { tier: 'free', stripeSubStatus: 'canceled' }
        });
        invalidateAuthCache(user.id);
        console.log(`✓ User ${user.id} downgraded to free`);
        posthog.capture({
          distinctId: user.id,
          event: 'subscription_canceled',
          properties: { provider: 'stripe' },
        });
      }
    } else if (event.type === 'charge.refunded') {
      // A fully refunded credit-pack payment takes its credits back (no-op
      // for anything that wasn't a pack: revokePack finds no grant).
      const pi = refundedPaymentIntent(event.data.object);
      if (pi) {
        const revoked = await revokePack(stripePackTxId(pi));
        if (revoked) console.log(`[stripe] credit pack refunded, credits revoked (${pi})`);
      }
    } else if (event.type === 'invoice.payment_failed') {
      const invoice = event.data.object;
      const customerId = invoice.customer;

      const user = await prisma.user.findFirst({ where: { stripeCustomerId: customerId } });
      if (user) {
        await prisma.user.update({
          where: { id: user.id },
          data: { stripeSubStatus: 'past_due' }
        });
        console.log(`⚠ User ${user.id} payment failed — marked past_due`);
        posthog.capture({
          distinctId: user.id,
          event: 'subscription_payment_failed',
          properties: { provider: 'stripe' },
        });
      }
    }
  } catch (err) {
    // Not marked handled: Stripe's retry gets another go.
    if (eventId) inFlightEvents.delete(eventId);
    posthog.captureException(err);
    console.error('Webhook handler error:', err);
    return res.status(500).json({ error: 'Webhook processing failed' });
  }

  if (eventId) {
    inFlightEvents.delete(eventId);
    handledEvents.set(eventId, Date.now() + EVENT_TTL_MS);
  }
  res.json({ received: true });
});

// GET /api/payments/config — returns publishable key (safe for clients)
router.get('/payments/config', (_req, res) => {
  const publishableKey = process.env.STRIPE_PUBLISHABLE_KEY;
  if (!publishableKey) {
    return res.status(500).json({ error: 'Stripe not configured' });
  }
  res.json({ publishableKey });
});

// POST /api/payments/create-subscription-intent
// Creates (or retrieves) a Stripe Customer, creates a Subscription with
// payment_behavior: 'default_incomplete', and returns the client_secret of
// the first invoice's PaymentIntent. The mobile SDK uses this to confirm.
// Accepts optional `promoCode` (Stripe Promotion Code string) for discounts.
router.post('/payments/create-subscription-intent', requireAuth, async (req, res) => {
  try {
    const { promoCode } = req.body as { promoCode?: string };

    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { stripeCustomerId: true, email: true, name: true, tier: true },
    });

    if (user?.tier === 'pro' || user?.tier === 'enterprise') {
      return res.status(400).json({ error: 'Already subscribed to Pro' });
    }

    const priceId = process.env.STRIPE_PRO_PRICE_ID;
    if (!priceId) {
      return res.status(500).json({ error: 'Pro plan price not configured on server' });
    }

    // Get or create Stripe customer
    let customerId = user?.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user?.email ?? undefined,
        name: user?.name ?? undefined,
        metadata: { userId: req.user!.id },
      });
      customerId = customer.id;
      await prisma.user.update({
        where: { id: req.user!.id },
        data: { stripeCustomerId: customerId },
      });
    }

    // Resolve promo code → promotion_code ID (server-side validated)
    let promotionCodeId: string | undefined;
    let discountPercent: number | undefined;
    if (promoCode?.trim()) {
      const codes = await stripe.promotionCodes.list({ code: promoCode.trim(), active: true, limit: 1 });
      if (codes.data.length === 0) {
        return res.status(400).json({ error: 'Invalid or expired promo code.' });
      }
      promotionCodeId = codes.data[0].id;
      const coupon = (codes.data[0] as any).coupon;
      if (coupon?.percent_off) discountPercent = coupon.percent_off;
    }

    // Create incomplete subscription so we get a PaymentIntent client_secret
    const subscription = await stripe.subscriptions.create({
      customer: customerId,
      items: [{ price: priceId }],
      payment_behavior: 'default_incomplete',
      payment_settings: { save_default_payment_method: 'on_subscription' },
      expand: ['latest_invoice.payment_intent'],
      ...(promotionCodeId ? { promotion_code: promotionCodeId } : {}),
    });

    const invoice = subscription.latest_invoice as any;
    const paymentIntent = invoice?.payment_intent as any;

    // When a 100% discount is applied the subscription activates immediately
    // (amount_due = 0) and no PaymentIntent is created. Upgrade the user now.
    if (!paymentIntent?.client_secret) {
      if (invoice?.amount_due === 0 || subscription.status === 'active') {
        await prisma.user.update({
          where: { id: req.user!.id },
          data: { tier: 'pro', stripeSubStatus: 'active', stripeCustomerId: customerId },
        });
        invalidateAuthCache(req.user!.id);
        return res.json({
          alreadyActivated: true,
          subscriptionId: subscription.id,
          discountPercent: discountPercent ?? null,
        });
      }
      return res.status(500).json({ error: 'Failed to get payment intent from subscription' });
    }

    res.json({
      clientSecret: paymentIntent.client_secret,
      subscriptionId: subscription.id,
      discountPercent: discountPercent ?? null,
    });
  } catch (err: any) {
    console.error('Create subscription intent error:', err);
    res.status(500).json({ error: 'Failed to create subscription' });
  }
});

// POST /api/payments/create-checkout — dynamic Stripe Checkout Session (web + mobile)
// Supports optional referral code (affiliate discount coupon applied automatically)
// POST /api/payments/credits/checkout — a 100-credit pack through Stripe
// Checkout (card, Apple Pay, Google Pay). The iPhone app offers it on the US
// storefront only; credits land in the same wallet as an App Store pack.
router.post('/payments/credits/checkout', requireAuth, async (req, res) => {
  try {
    const priceId = stripePackPriceId();
    if (!priceId) return res.status(503).json({ error: 'Card payments for credits aren’t available yet', code: 'pack_unavailable' });
    const { platform } = req.body as { platform?: string };
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { email: true, name: true, tier: true, stripeCustomerId: true },
    });
    if (!user) return res.status(404).json({ error: 'Not found' });
    if (isProTier(user.tier)) return res.status(400).json({ error: 'Pro already includes unlimited use', code: 'already_pro' });
    if (!creditsAvailableFor(req.user!.id, user.email)) return res.status(400).json({ error: 'Credits aren’t on for this account', code: 'credits_off' });

    let customerId = user.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create({ email: user.email ?? undefined, name: user.name ?? undefined, metadata: { userId: req.user!.id } });
      customerId = customer.id;
      await prisma.user.update({ where: { id: req.user!.id }, data: { stripeCustomerId: customerId } });
    }
    const publicApi = process.env.PUBLIC_API_URL || 'https://api.airthreads.ai/api';
    const returnUrls = platform === 'mobile'
      ? { success_url: `${publicApi}/payments/return?status=success`, cancel_url: `${publicApi}/payments/return?status=cancelled` }
      : { success_url: `${FRONTEND_URL}/?credits=success`, cancel_url: `${FRONTEND_URL}/?credits=cancelled` };
    const metadata = { userId: req.user!.id, kind: PACK_KIND, productId: STRIPE_PACK_PRODUCT };
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      customer: customerId,
      line_items: [{ price: priceId, quantity: 1 }],
      client_reference_id: req.user!.id,
      metadata,
      payment_intent_data: { metadata },
      ...returnUrls,
    });
    posthog.capture({ distinctId: req.user!.id, event: 'credit_pack_checkout_started', properties: { provider: 'stripe', platform: platform ?? 'web' } });
    res.json({ url: session.url });
  } catch (err: any) {
    console.error('Credit pack checkout error:', err);
    res.status(500).json({ error: 'Couldn’t start checkout' });
  }
});

router.post('/payments/create-checkout', requireAuth, async (req, res) => {
  try {
    const { referralCode, platform, returnPath } = req.body as { referralCode?: string; platform?: string; returnPath?: string };
    // Mobile opens Checkout in an in-app browser tab and needs to be sent back
    // into the app on completion; web keeps the site redirect.
    const publicApi = process.env.PUBLIC_API_URL || 'https://api.airthreads.ai/api';
    const webReturn = safeReturnPath(returnPath);
    const returnUrls = platform === 'mobile'
      ? { success_url: `${publicApi}/payments/return?status=success`, cancel_url: `${publicApi}/payments/return?status=cancelled` }
      : { success_url: `${FRONTEND_URL}${webReturn}?checkout=success`, cancel_url: `${FRONTEND_URL}${webReturn}?checkout=cancelled` };

    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { email: true, name: true, tier: true, stripeCustomerId: true },
    });

    if (user?.tier === 'pro' || user?.tier === 'enterprise') {
      return res.status(400).json({ error: 'Already subscribed to Pro' });
    }

    const priceId = process.env.STRIPE_PRO_PRICE_ID;
    if (!priceId) return res.status(500).json({ error: 'Pro plan price not configured' });

    // Get or create Stripe customer
    let customerId = user?.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user?.email ?? undefined,
        name: user?.name ?? undefined,
        metadata: { userId: req.user!.id },
      });
      customerId = customer.id;
      await prisma.user.update({ where: { id: req.user!.id }, data: { stripeCustomerId: customerId } });
    }

    // Resolve referral code → affiliate → coupon
    let discounts: { coupon: string }[] | undefined;
    let affiliateId: string | undefined;

    if (referralCode?.trim()) {
      const affiliate = await prisma.affiliate.findUnique({
        where: { referralCode: referralCode.trim().toUpperCase() },
      });
      // The user's discount applies for ANY real code — a referred customer
      // shouldn't lose 20% because their affiliate hasn't finished Stripe
      // onboarding yet. Commission stays gated on affiliate.active inside
      // recordCommission; the attribution metadata is set either way.
      if (affiliate) {
        const couponId = await getOrCreateAffiliateCoupon();
        discounts = [{ coupon: couponId }];
        affiliateId = affiliate.id;
      }
    }

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      line_items: [{ price: priceId, quantity: 1 }],
      client_reference_id: req.user!.id,
      ...returnUrls,
      metadata: {
        userId: req.user!.id,
        ...(affiliateId ? { affiliateId } : {}),
        ...(referralCode ? { referralCode: referralCode.trim().toUpperCase() } : {}),
      },
      // A referral stacks BOTH perks: 30-day trial (what AXIOMTRIAL grants)
      // plus the 20% coupon on every invoice after it. Stripe forbids
      // combining `discounts` with user-typed promo codes, so the trial is
      // set server-side instead of asking the user to also enter AXIOMTRIAL.
      ...(discounts
        ? { discounts, subscription_data: { trial_period_days: REFERRAL_TRIAL_DAYS } }
        : { allow_promotion_codes: true }),
    });

    res.json({ url: session.url });
  } catch (err: any) {
    console.error('Create checkout error:', err);
    res.status(500).json({ error: 'Failed to create checkout session' });
  }
});

export default router;
