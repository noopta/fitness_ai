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
import { CREDIT_PRICES, type CreditFeature, creditsAvailableFor, creditsOnAnywhere, isProTier, proSoftCap, softCapModel, WALLET_KEY, CREDIT_PACKS, FREE_INTAKE_TURNS, INTAKE_FEATURE, INTAKE_TOOL } from './config.js';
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

/** Bought credits left (sum of wallet rows; refunds can push it below 0, shown as 0). */
export async function walletBalance(userId: string): Promise<number> {
  const agg = await prisma.creditLedger.aggregate({ where: { userId, cycleKey: WALLET_KEY }, _sum: { delta: true } });
  return agg?._sum?.delta ?? 0;
}

export interface FullBalance extends BalanceView {
  /** Bought credits left in the wallet (never resets). Included in `balance`. */
  purchased: number;
  /** The monthly part alone (bonus + allowance + grants), spent before the wallet. */
  cycleBalance: number;
}

export async function balanceFor(userId: string, now: Date = new Date()): Promise<FullBalance> {
  const anchor = await signupAt(userId);
  const key = computeBalance(anchor, now, []).cycleKey;
  const [rows, wallet] = await Promise.all([
    prisma.creditLedger.findMany({
      where: { userId, cycleKey: key },
      select: { delta: true, cost: true, createdAt: true },
    }),
    walletBalance(userId),
  ]);
  const view = computeBalance(anchor, now, rows.map((r: any) => ({ delta: r.delta, cost: r.cost, createdAt: new Date(r.createdAt) })));
  const purchased = Math.max(0, wallet);
  return { ...view, cycleBalance: view.balance, purchased, balance: view.balance + purchased };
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
    const pro = check.kind === 'pro';
    const view = await balanceFor(user.id, now);
    const cycleKey = view.cycleKey;
    // The monthly part pays first; whatever it can't cover comes out of the wallet.
    const fromCycle = pro ? 0 : Math.min(check.cost, view.cycleBalance);
    const fromWallet = pro ? 0 : check.cost - fromCycle;
    const rows: any[] = [{
      userId: user.id,
      delta: pro ? 0 : -fromCycle,
      cost: check.cost,
      feature: check.feature,
      tier: user.tier,
      cycleKey,
      idempotencyKey: check.key,
      createdAt: now,
    }];
    if (fromWallet > 0) {
      rows.push({
        userId: user.id,
        delta: -fromWallet,
        cost: 0,
        feature: check.feature,
        tier: user.tier,
        cycleKey: WALLET_KEY,
        idempotencyKey: `${check.key}:wallet`,
        createdAt: now,
      });
    }
    await prisma.$transaction(rows.map((data) => prisma.creditLedger.create({ data })));
    return true;
  } catch (err: any) {
    // Unique violation = this key was charged by a concurrent request: fine.
    if (err?.code === 'P2002') return false;
    console.error(`[credits] charge failed user=${user.id.slice(0, 8)} feature=${check.feature}:`, err?.message ?? err);
    return false;
  }
}

/**
 * Is metering on for this account? For code that only has a user id. With
 * credits on, credits are the ONLY usage limit: the old free-tier daily caps
 * (chat turns, AI meal logs, form checks, lift diagnostics) stand down. No DB
 * read unless an allowlist has to be matched by email.
 */
export async function creditsOnFor(userId: string, email?: string | null): Promise<boolean> {
  if (!creditsOnAnywhere()) return false;
  if (creditsAvailableFor(userId, email)) return true;
  if (email !== undefined) return false;
  try {
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    return creditsAvailableFor(userId, u?.email);
  } catch {
    return false; // can't tell → keep the daily caps
  }
}

/**
 * Charge a finished coach turn. A free account's program-intake turns (the
 * turn put up the next intake question) cost nothing, up to FREE_INTAKE_TURNS
 * per account; each is recorded as a zero row so the allowance can't be
 * replayed. Everything else is a normal chargeCredits.
 */
export async function chargeCoachTurn(user: CreditUser, check: CreditCheck, toolsUsed: readonly string[] = [], now: Date = new Date()): Promise<boolean> {
  if (check.kind === 'charge' && !check.alreadyCharged && toolsUsed.includes(INTAKE_TOOL)) {
    try {
      const used = await prisma.creditLedger.count({ where: { userId: user.id, feature: INTAKE_FEATURE } });
      if (used < FREE_INTAKE_TURNS) {
        const view = await balanceFor(user.id, now);
        await prisma.creditLedger.create({
          data: { userId: user.id, delta: 0, cost: 0, feature: INTAKE_FEATURE, tier: user.tier, cycleKey: view.cycleKey, idempotencyKey: check.key, createdAt: now },
        });
        return false;
      }
    } catch (err: any) {
      if (err?.code === 'P2002') return false;
      console.error(`[credits] intake turn not recorded user=${user.id.slice(0, 8)}:`, err?.message ?? err);
      return false; // the turn stays free; a failed write must not charge an intake answer
    }
  }
  return chargeCredits(user, check, now);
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
  /** Bought credits left (included in balance). */
  purchased: number;
  /** One-time packs on sale: App Store product id → credits. */
  packs: Record<string, number>;
}

/** GET /api/credits payload. */
export async function creditsView(user: CreditUser, now: Date = new Date()): Promise<CreditsView> {
  const prices = { ...CREDIT_PRICES };
  if (!creditsAvailableFor(user.id, user.email)) {
    return { enabled: false, tier: user.tier, balance: null, allowance: 0, bonus: 0, bonusExpiresAt: null, resetsAt: null, prices, purchased: 0, packs: {} };
  }
  const view = await balanceFor(user.id, now);
  if (isProTier(user.tier)) {
    return { enabled: true, tier: user.tier, balance: null, allowance: 0, bonus: 0, bonusExpiresAt: null, resetsAt: view.resetsAt.toISOString(), prices, used: view.used, purchased: view.purchased, packs: {} };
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
    purchased: view.purchased,
    packs: { ...CREDIT_PACKS },
  };
}

/**
 * Grant a verified pack purchase into the wallet. Idempotent per App Store
 * transaction: a retried verify (or a restore) never grants twice.
 */
export async function grantPack(userId: string, productId: string, transactionId: string, tier: string): Promise<{ granted: boolean; credits: number }> {
  const credits = CREDIT_PACKS[productId];
  if (!credits) return { granted: false, credits: 0 };
  try {
    await prisma.creditLedger.create({
      data: { userId, delta: credits, cost: 0, feature: 'purchase', tier, cycleKey: WALLET_KEY, idempotencyKey: `iap:${transactionId}` },
    });
    return { granted: true, credits };
  } catch (err: any) {
    if (err?.code === 'P2002') return { granted: false, credits };
    throw err;
  }
}

/**
 * Apple refunded or revoked a pack: take the credits back out of the wallet
 * (the wallet may go below 0 if they were already spent; it shows as 0).
 */
export async function revokePack(transactionId: string): Promise<boolean> {
  const grant = await prisma.creditLedger.findFirst({ where: { idempotencyKey: `iap:${transactionId}`, cycleKey: WALLET_KEY } });
  if (!grant) return false;
  try {
    await prisma.creditLedger.create({
      data: { userId: grant.userId, delta: -grant.delta, cost: 0, feature: 'refund', tier: grant.tier, cycleKey: WALLET_KEY, idempotencyKey: `iap-refund:${transactionId}` },
    });
    return true;
  } catch (err: any) {
    if (err?.code === 'P2002') return false;
    throw err;
  }
}

/** id + email + fresh tier, for code paths that only have a userId. */
export async function creditUserFor(userId: string): Promise<CreditUser | null> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, tier: true } });
  return u ? { id: u.id, email: u.email, tier: u.tier } : null;
}
