// Credit packs paid with Stripe (card, Apple Pay, Google Pay in Stripe
// Checkout). Same pack and same wallet as the App Store pack: 100 credits,
// spent after the monthly allowance, never expiring. Offered in the iPhone app
// only on the US storefront (App Store Review Guideline 3.1.1(a)).
//
// Grants are keyed on the PaymentIntent, so a replayed webhook never grants
// twice, and a refund of that PaymentIntent takes the credits back.

import { CREDIT_PACKS } from './config.js';

/** The pack sold through Stripe (same product id as the App Store pack). */
export const STRIPE_PACK_PRODUCT = 'io.axiomtraining.app.credits.100';
/** Display price of the Stripe pack; must match the Stripe Price (one-time, USD). */
export const STRIPE_PACK_PRICE_LABEL = '$4.99';
/** Checkout metadata kind that marks a credit-pack session. */
export const PACK_KIND = 'credit_pack';

/** STRIPE_CREDIT_PACK_PRICE_ID, or null when Stripe packs aren't configured. */
export function stripePackPriceId(): string | null {
  const id = (process.env.STRIPE_CREDIT_PACK_PRICE_ID ?? '').trim();
  return id || null;
}

/** Ledger transaction id for a Stripe payment (grant + refund share it). */
export function stripePackTxId(paymentIntentId: string): string {
  return `stripe:${paymentIntentId}`;
}

export type PackGrant =
  | { ok: true; userId: string; productId: string; paymentIntent: string; credits: number }
  | { ok: false; reason: string };

/**
 * Should this completed Checkout Session grant a credit pack? Only our own
 * pack sessions (metadata set server-side), fully paid, for exactly the pack
 * price. Pro sessions never reach here (they carry no pack kind).
 */
export function packCheckoutGrant(session: any, priceId = stripePackPriceId()): PackGrant {
  const meta = session?.metadata ?? {};
  if (meta.kind !== PACK_KIND) return { ok: false, reason: 'not a pack session' };
  if (!priceId) return { ok: false, reason: 'pack price not configured' };
  if (session?.mode !== 'payment') return { ok: false, reason: `mode=${session?.mode}` };
  if (session?.payment_status !== 'paid') return { ok: false, reason: `payment_status=${session?.payment_status}` };
  const userId = typeof meta.userId === 'string' ? meta.userId : '';
  if (!userId) return { ok: false, reason: 'no user' };
  const productId = typeof meta.productId === 'string' ? meta.productId : STRIPE_PACK_PRODUCT;
  const credits = CREDIT_PACKS[productId];
  if (!credits) return { ok: false, reason: `unknown product ${productId}` };
  const items: any[] = session?.line_items?.data ?? [];
  if (!items.length) return { ok: false, reason: 'no line items' };
  if (!items.every((li) => li?.price?.id === priceId && (li?.quantity ?? 1) === 1)) return { ok: false, reason: 'unexpected line items' };
  const pi = typeof session.payment_intent === 'string' ? session.payment_intent : session?.payment_intent?.id;
  if (!pi) return { ok: false, reason: 'no payment intent' };
  return { ok: true, userId, productId, paymentIntent: pi, credits };
}

/** Is this refunded charge a full refund we should reverse? Returns the PaymentIntent id or null. */
export function refundedPaymentIntent(charge: any): string | null {
  if (!charge?.refunded) return null; // partial refunds keep the credits
  const pi = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge?.payment_intent?.id;
  return pi || null;
}
