// Credits meter state for the v2 shell. One shared GET /credits read, re-read
// when the app comes back, after a metered call, and on a 402. Credit UI
// renders only when the server says `enabled` — flag off = no UI at all.

import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { apiFetch } from '../lib/api';
import { onCreditsChanged } from '../lib/creditEvents';

export type CreditFeature = 'coach_chat' | 'food_photo' | 'food_parse' | 'form_video' | 'program_rebuild' | 'lift_diagnostic';

export interface CreditsState {
  enabled: boolean;
  tier: string;
  /** null = unlimited (Pro). */
  balance: number | null;
  allowance: number;
  bonus: number;
  bonusExpiresAt: string | null;
  resetsAt: string | null;
  prices: Record<CreditFeature, number>;
  /** A Stripe card pack is configured on the server (shown on the US App Store only). */
  cardPack?: boolean;
  cardPackPrice?: string;
}

let current: CreditsState | null = null;
let inFlight: Promise<void> | null = null;
const subs = new Set<(s: CreditsState | null) => void>();

export function refreshCredits(): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const s = (await apiFetch('/credits')) as CreditsState;
      current = s && typeof s.enabled === 'boolean' ? s : null;
    } catch {
      /* keep the last value; an older server 404s and the UI stays hidden */
    } finally {
      inFlight = null;
      subs.forEach((f) => f(current));
    }
  })();
  return inFlight;
}

onCreditsChanged(() => { void refreshCredits(); });

/** The meter state; null until the first read (render nothing). */
export function useCredits(): CreditsState | null {
  const [s, setS] = useState<CreditsState | null>(current);
  useEffect(() => {
    subs.add(setS);
    if (!current) void refreshCredits();
    const app = AppState.addEventListener('change', (st) => { if (st === 'active') void refreshCredits(); });
    return () => { subs.delete(setS); app.remove(); };
  }, []);
  return s;
}

/** "2 credits" for a free user with credits on; null otherwise (Pro, flag off, not loaded). */
export function useCostHint(feature: CreditFeature): string | null {
  const s = useCredits();
  if (!s?.enabled || s.balance === null) return null;
  const n = s.prices?.[feature];
  if (!n) return null;
  return `${n} credit${n === 1 ? '' : 's'}`;
}

export function resetsLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
