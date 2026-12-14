// Buy a 100-credit pack with Stripe Checkout (card, Apple Pay, Google Pay).
// Shown only on the US App Store storefront (Guideline 3.1.1(a)); everywhere
// else the App Store pack is the only in-app option.
//
// Checkout opens in an in-app browser tab (SFSafariViewController), where
// Apple Pay works, and bounces back via axiom://checkout. The credits are
// granted by the Stripe webhook, which can land a beat after the redirect, so
// we poll the balance briefly before giving up.

import * as WebBrowser from 'expo-web-browser';
import { apiFetch } from './api';

export type CardPackResult = 'granted' | 'pending' | 'cancelled';

async function balance(): Promise<number | null> {
  try { const c: any = await apiFetch('/credits'); return typeof c?.balance === 'number' ? c.balance : null; } catch { return null; }
}

export async function buyCreditsWithCard(): Promise<CardPackResult> {
  const before = await balance();
  const d: any = await apiFetch('/payments/credits/checkout', { method: 'POST', body: JSON.stringify({ platform: 'mobile' }) });
  if (!d?.url) throw new Error(d?.error ?? 'Couldn’t start checkout');
  const result = await WebBrowser.openAuthSessionAsync(d.url, 'axiom://checkout');
  // Regex, not URLSearchParams (not implemented in React Native without a polyfill).
  const status = result.type === 'success' ? (/[?&]status=([^&#]+)/.exec(result.url)?.[1] ?? 'cancelled') : null;
  if (status === 'cancelled') return 'cancelled';
  // Success, or the user closed the tab (maybe after paying): wait for the webhook.
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const now = await balance();
    if (now !== null && (before === null || now > before)) return 'granted';
  }
  return status === 'success' ? 'pending' : 'cancelled';
}
