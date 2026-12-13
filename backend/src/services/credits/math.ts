// Pure credit math: the user's cycle window and the balance derived from the
// cycle's ledger rows. No DB, no clock — every edge has a test
// (src/__tests__/credits.test.ts).
//
// Cycle: resets on the signup anniversary DAY of each month, at 00:00 UTC.
// A day the month doesn't have clamps to the month's last day (signed up
// Jan 31 → resets Feb 28/29, Mar 31, Apr 30 …). The first cycle starts at the
// signup instant itself.
//
// Welcome bonus: WELCOME_BONUS credits, valid until signup + BONUS_DAYS.
// Charges made inside that window spend the bonus first; whatever is left of
// it disappears when the window closes. The window is always inside the first
// cycle (a cycle is at least 28 days).

import { FREE_ALLOWANCE, WELCOME_BONUS, BONUS_DAYS } from './config.js';

const DAY_MS = 86_400_000;

function daysInMonth(year: number, month0: number): number {
  return new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
}

/** 00:00 UTC on `day` of the month, clamped to the month's length. */
function anniversary(year: number, month0: number, day: number): Date {
  // Normalise month overflow (month0 may be -1 or 12).
  const y = year + Math.floor(month0 / 12);
  const m = ((month0 % 12) + 12) % 12;
  return new Date(Date.UTC(y, m, Math.min(day, daysInMonth(y, m))));
}

export interface CycleWindow {
  /** When this cycle started (signup instant for the first cycle). */
  start: Date;
  /** When the next cycle starts — the allowance resets then. */
  end: Date;
  /** Stable key for ledger rows: YYYY-MM-DD of the cycle's anniversary date. */
  key: string;
}

export function cycleWindow(signupAt: Date, now: Date): CycleWindow {
  const day = signupAt.getUTCDate();
  let start = anniversary(now.getUTCFullYear(), now.getUTCMonth(), day);
  if (start.getTime() > now.getTime()) start = anniversary(now.getUTCFullYear(), now.getUTCMonth() - 1, day);
  const end = anniversary(start.getUTCFullYear(), start.getUTCMonth() + 1, day);
  const signupDay = new Date(Date.UTC(signupAt.getUTCFullYear(), signupAt.getUTCMonth(), signupAt.getUTCDate()));
  // Before (or on) the first anniversary boundary: the first cycle, from signup.
  if (start.getTime() <= signupDay.getTime()) {
    return { start: signupAt, end: anniversary(signupAt.getUTCFullYear(), signupAt.getUTCMonth() + 1, day), key: isoDay(signupDay) };
  }
  return { start, end, key: isoDay(start) };
}

export function bonusExpiresAt(signupAt: Date): Date {
  return new Date(signupAt.getTime() + BONUS_DAYS * DAY_MS);
}

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export interface LedgerEntry { delta: number; cost: number; createdAt: Date }

export interface BalanceView {
  /** Spendable now: bonus left (if still valid) + allowance left + grants. Never below 0. */
  balance: number;
  allowance: number;
  /** Allowance not yet spent this cycle. */
  allowanceLeft: number;
  /** Welcome bonus still spendable (0 once expired). */
  bonus: number;
  bonusExpiresAt: Date | null;
  resetsAt: Date;
  cycleKey: string;
  /** Credit-equivalent usage this cycle (Pro rows included) — fair-use meter. */
  used: number;
}

/**
 * Balance from the current cycle's ledger rows. Charges (negative delta) made
 * before the bonus expires spend the bonus first; the rest comes out of the
 * allowance. Positive deltas (grants) top the balance up for this cycle.
 */
export function computeBalance(signupAt: Date, now: Date, entries: LedgerEntry[]): BalanceView {
  const cycle = cycleWindow(signupAt, now);
  const bonusEnd = bonusExpiresAt(signupAt);
  const inFirstCycle = cycle.start.getTime() <= signupAt.getTime();
  const bonusLive = inFirstCycle && now.getTime() < bonusEnd.getTime();

  let spentInBonusWindow = 0;
  let spentAfter = 0;
  let grants = 0;
  let used = 0;
  for (const e of entries) {
    used += Math.max(0, e.cost);
    if (e.delta > 0) { grants += e.delta; continue; }
    if (e.delta === 0) continue;
    const spent = -e.delta;
    if (inFirstCycle && e.createdAt.getTime() < bonusEnd.getTime()) spentInBonusWindow += spent;
    else spentAfter += spent;
  }
  const bonusGranted = inFirstCycle ? WELCOME_BONUS : 0;
  const bonusUsed = Math.min(bonusGranted, spentInBonusWindow);
  const allowanceUsed = (spentInBonusWindow - bonusUsed) + spentAfter;
  const bonusLeft = bonusLive ? bonusGranted - bonusUsed : 0;
  const allowanceLeft = FREE_ALLOWANCE - allowanceUsed;
  const balance = Math.max(0, bonusLeft + allowanceLeft + grants);
  return {
    balance,
    allowance: FREE_ALLOWANCE,
    allowanceLeft: Math.max(0, allowanceLeft),
    bonus: bonusLeft,
    bonusExpiresAt: bonusLive ? bonusEnd : null,
    resetsAt: cycle.end,
    cycleKey: cycle.key,
    used,
  };
}
