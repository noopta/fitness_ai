// Credit ledger — DB side. Reads the current cycle's rows and derives the
// balance (math.ts); writes one append-only row per metered action.
//
// Charge-on-success: callers check first (`checkCredits`), run the AI call,
// and only then `chargeCredits`. The idempotency key is unique per user, so a
// retried request (or a second verdict in the same lift diagnostic) never
// charges twice. Two requests racing past the check can overdraw by one
// action; the balance view clamps at 0 and the next check refuses.

import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { CREDIT_PRICES, type CreditFeature, creditsAvailableFor, isProTier, proSoftCap, softCapModel } from './config.js';
import { computeBalance, type BalanceView } from './math.js';

let prisma: any = new PrismaClient();
/** Tests swap in an in-memory client. */
export function setCreditsPrismaForTests(client: any) { prisma = client; }

export interface CreditUser { id: string; email?: string | null; tier: string }

/** The user's signup instant (cycle anchor). Falls back to now for a missing row. */
async function signupAt(userId: string): Promise<Date> {
  const row = await prisma.user.findUnique({ where: { id: userId }, select: { createdAt: true } });
  return row?.createdAt ? new Date(row.createdAt) : new Date();
}

export async function balanceFor(userId: string, now: Date = new Date()): Promise<BalanceView> {
  const anchor = await signupAt(userId);
  const key = computeBalance(anchor, now, []).cycleKey;
  const rows = await prisma.creditLedger.findMany({
    where: { userId, cycleKey: key },
    select: { delta: true, cost: true, createdAt: true },
  });
  return computeBalance(anchor, now, rows.map((r: any) => ({ delta: r.delta, cost: r.cost, createdAt: new Date(r.createdAt) })));
}

export interface OutOfCredits {
  code: 'out_of_credits';
  error: string;
  balance: number;
  cost: number;
  resetsAt: string;
}

export type CreditCheck =
  /** Metering doesn't apply (flag off for this user, or a free action): proceed, charge nothing. */
  | { kind: 'off' }
  /** Pro: proceed; usage is recorded at cost with delta 0. */
  | { kind: 'pro'; feature: CreditFeature; cost: number; key: string; overSoftCap: boolean }
  /** Free with enough credits (or this key was already charged): proceed, charge on success. */
  | { kind: 'charge'; feature: CreditFeature; cost: number; key: string; alreadyCharged: boolean }
  /** Free without enough credits: answer 402 with `body`. */
  | { kind: 'insufficient'; body: OutOfCredits };

async function alreadyCharged(userId: string, key: string): Promise<boolean> {
  const row = await prisma.creditLedger.findFirst({ where: { userId, idempotencyKey: key }, select: { id: true } });
  return !!row;
}

/**
 * Before an AI call. `key` makes the charge idempotent (pass a stable one when
 * an action must be charged at most once, e.g. one per lift-diagnostic run).
 */
export async function checkCredits(user: CreditUser, feature: CreditFeature, opts: { key?: string; now?: Date } = {}): Promise<CreditCheck> {
  if (!creditsAvailableFor(user.id, user.email)) return { kind: 'off' };
  const cost = CREDIT_PRICES[feature];
  const key = opts.key ?? `${feature}:${randomUUID()}`;
  const now = opts.now ?? new Date();
  if (isProTier(user.tier)) {
    const view = await balanceFor(user.id, now).catch(() => null);
    return { kind: 'pro', feature, cost, key, overSoftCap: !!view && view.used >= proSoftCap() };
  }
  if (opts.key && (await alreadyCharged(user.id, opts.key))) return { kind: 'charge', feature, cost, key, alreadyCharged: true };
  const view = await balanceFor(user.id, now);
  if (view.balance < cost) {
    return {
      kind: 'insufficient',
      body: { code: 'out_of_credits', error: 'You\'re out of credits', balance: view.balance, cost, resetsAt: view.resetsAt.toISOString() },
    };
  }
  return { kind: 'charge', feature, cost, key, alreadyCharged: false };
}

/**
 * After the AI call succeeded. Writes the ledger row (free: delta -cost; Pro:
 * delta 0, cost recorded). Never throws — a failed write is logged, the user
 * keeps the result.
 */
export async function chargeCredits(user: CreditUser, check: CreditCheck, now: Date = new Date()): Promise<boolean> {
  if (check.kind !== 'pro' && check.kind !== 'charge') return false;
  if (check.kind === 'charge' && check.alreadyCharged) return false;
  try {
    const anchor = await signupAt(user.id);
    const cycleKey = computeBalance(anchor, now, []).cycleKey;
    const pro = check.kind === 'pro';
    await prisma.creditLedger.create({
      data: {
        userId: user.id,
        delta: pro ? 0 : -check.cost,
        cost: check.cost,
        feature: check.feature,
        tier: user.tier,
        cycleKey,
        idempotencyKey: check.key,
        createdAt: now,
      },
    });
    return true;
  } catch (err: any) {
    // Unique violation = this key was charged by a concurrent request: fine.
    if (err?.code === 'P2002') return false;
    console.error(`[credits] charge failed user=${user.id.slice(0, 8)} feature=${check.feature}:`, err?.message ?? err);
    return false;
  }
}

/** The coach model for a Pro user past the fair-use soft cap (null = keep the default). Logged. */
export function softCapModelFor(user: CreditUser, check: CreditCheck): string | null {
  if (check.kind !== 'pro' || !check.overSoftCap) return null;
  const model = softCapModel();
  console.log(`[credits] pro soft cap reached user=${user.id.slice(0, 8)} cap=${proSoftCap()} model=${model ?? '(unchanged)'}`);
  return model;
}

export interface CreditsView {
  enabled: boolean;
  tier: string;
  balance: number | null;
  allowance: number;
  bonus: number;
  bonusExpiresAt: string | null;
  resetsAt: string | null;
  prices: Record<CreditFeature, number>;
  /** Pro only: credit-equivalents used this cycle (fair-use meter). */
  used?: number;
}

/** GET /api/credits payload. */
export async function creditsView(user: CreditUser, now: Date = new Date()): Promise<CreditsView> {
  const prices = { ...CREDIT_PRICES };
  if (!creditsAvailableFor(user.id, user.email)) {
    return { enabled: false, tier: user.tier, balance: null, allowance: 0, bonus: 0, bonusExpiresAt: null, resetsAt: null, prices };
  }
  const view = await balanceFor(user.id, now);
  if (isProTier(user.tier)) {
    return { enabled: true, tier: user.tier, balance: null, allowance: 0, bonus: 0, bonusExpiresAt: null, resetsAt: view.resetsAt.toISOString(), prices, used: view.used };
  }
  return {
    enabled: true,
    tier: user.tier,
    balance: view.balance,
    allowance: view.allowance,
    bonus: view.bonus,
    bonusExpiresAt: view.bonusExpiresAt?.toISOString() ?? null,
    resetsAt: view.resetsAt.toISOString(),
    prices,
  };
}

/** id + email + fresh tier, for code paths that only have a userId. */
export async function creditUserFor(userId: string): Promise<CreditUser | null> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, tier: true } });
  return u ? { id: u.id, email: u.email, tier: u.tier } : null;
}
