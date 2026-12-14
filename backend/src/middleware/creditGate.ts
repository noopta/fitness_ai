// Express gate for a credit-metered AI endpoint (services/credits).
//
//   router.post('/x', requireAuth, creditGate('food_photo'), handler)
//
// Flag off for the user → next(), nothing else happens (identical behaviour).
// Free user short of credits → 402 { code: 'out_of_credits', balance, cost, resetsAt }.
// Otherwise the check rides on res.locals.credits and the charge is written
// when the response finishes with a 2xx/3xx — a 4xx/5xx (failed LLM call,
// bad input, quota) burns nothing. Routes whose success isn't the status code
// (SSE streams, 202 + background jobs) pass { manual: true } and call
// chargeCredits themselves once the work succeeded.

import type { Request, Response, NextFunction } from 'express';
import { checkCredits, chargeCredits, type CreditCheck } from '../services/credits/ledger.js';
import type { CreditFeature } from '../services/credits/config.js';

export interface CreditGateOpts {
  /** Stable idempotency key (charge at most once per key), e.g. one per diagnostic run. */
  key?: (req: Request) => string | undefined;
  /** Return true to let this request through uncharged (e.g. the first program build). */
  skip?: (req: Request) => boolean | Promise<boolean>;
  /** Don't charge on finish; the handler calls chargeCredits(req.user, res.locals.credits). */
  manual?: boolean;
}

export function creditGate(feature: CreditFeature, opts: CreditGateOpts = {}) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const user = req.user;
    if (!user) return next();
    let check: CreditCheck;
    try {
      if (opts.skip && (await opts.skip(req))) return next();
      check = await checkCredits(user, feature, { key: opts.key?.(req) });
    } catch (err: any) {
      // Fail open on a ledger read error: the per-day caps still bound cost.
      console.error(`[credits] check failed feature=${feature}:`, err?.message ?? err);
      return next();
    }
    if (check.kind === 'off') return next();
    if (check.kind === 'insufficient') return res.status(402).json(check.body);
    res.locals.credits = check;
    if (!opts.manual) {
      res.on('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 400) void chargeCredits(user, check);
      });
    }
    next();
  };
}

/** For routes that gate inside the handler: write the 402 and return true when refused. */
export function sendOutOfCredits(res: Response, check: CreditCheck): boolean {
  if (check.kind !== 'insufficient') return false;
  res.status(402).json(check.body);
  return true;
}
