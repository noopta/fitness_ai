// Credit metering — flag, prices and allowances (founder-approved design,
// Dec 2026). Everything here is read from env on each call so a test (or an
// ops flip + restart) sees the current value.
//
//   CREDITS_ENABLED=1            on for everyone
//   CREDITS_USERS=a@b.com,uid    allowlist (ids and/or emails)
//   CREDITS_PRO_SOFTCAP=1500     Pro fair use: credit-equivalents per cycle
//                                before coach chat moves to CREDITS_SOFTCAP_MODEL
//   CREDITS_SOFTCAP_MODEL=       cheaper coach model past the soft cap
//                                (unset = keep the current model, just log)
//
// Flag off ⇒ every gate is a no-op and behaviour is identical to before.

export type CreditFeature =
  | 'coach_chat'
  | 'food_photo'
  | 'food_parse'
  | 'form_video'
  | 'program_rebuild'
  | 'lift_diagnostic';

/** Price per action, in credits. Manual logging, barcode scans, workout logging, charts and the first program build are free. */
export const CREDIT_PRICES: Readonly<Record<CreditFeature, number>> = Object.freeze({
  coach_chat: 2,
  food_photo: 1,
  food_parse: 1,
  form_video: 5,
  program_rebuild: 10,
  lift_diagnostic: 10,
});

/** Free allowance per cycle (the cycle resets on the signup anniversary day). */
export const FREE_ALLOWANCE = 40;
/** One-time welcome bonus, spent first, gone after BONUS_DAYS from signup. */
export const WELCOME_BONUS = 30;
export const BONUS_DAYS = 7;
/**
 * Coach turns that ask the next program-intake question in chat are free, up
 * to this many per account (the intake is 7 questions; the rest is slack for
 * a typed answer that needs a second pass). Past it they cost a normal reply.
 */
export const FREE_INTAKE_TURNS = 12;
/** Ledger feature of a free intake turn (delta 0, cost 0). */
export const INTAKE_FEATURE = 'coach_intake';
/** The tool a turn calls to put up the next intake question. */
export const INTAKE_TOOL = 'next_intake_question';

function allowSet(): Set<string> {
  return new Set((process.env.CREDITS_USERS ?? '').split(',').map((v) => v.trim().toLowerCase()).filter(Boolean));
}

/** Is metering on for this user? Same shape as the other (id, email) flags. */
export function creditsAvailableFor(userId: string, email?: string | null): boolean {
  if (process.env.CREDITS_ENABLED === '1') return true;
  const allow = allowSet();
  if (!allow.size) return false;
  if (allow.has(userId.toLowerCase())) return true;
  return !!email && allow.has(email.toLowerCase());
}

/** True when the flag could be on for anyone (cheap pre-check for sweeps). */
export function creditsOnAnywhere(): boolean {
  return process.env.CREDITS_ENABLED === '1' || allowSet().size > 0;
}

/** Allowlisted emails (for the proactive sweep's user query). */
export function creditsAllowlist(): string[] {
  return [...allowSet()];
}

export function isProTier(tier: string | null | undefined): boolean {
  return tier === 'pro' || tier === 'enterprise';
}

export function proSoftCap(): number {
  const n = parseInt(process.env.CREDITS_PRO_SOFTCAP ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : 1500;
}

export function softCapModel(): string | null {
  const m = (process.env.CREDITS_SOFTCAP_MODEL ?? '').trim();
  return m || null;
}

/**
 * One-time credit packs (App Store consumables). Bought credits live in a
 * wallet that never resets and is spent LAST — after the welcome bonus and the
 * monthly allowance. Product id → credits granted.
 */
export const CREDIT_PACKS: Readonly<Record<string, number>> = Object.freeze({
  'io.axiomtraining.app.credits.100': 100,
});
/** cycleKey of wallet rows (purchases, refunds, and the part of a charge the wallet paid). */
export const WALLET_KEY = 'wallet';
