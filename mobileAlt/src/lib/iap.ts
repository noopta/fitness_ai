/**
 * Apple In-App Purchase service (react-native-iap v14 / StoreKit 2)
 *
 * v14 breaking changes:
 *  - getSubscriptions()   → fetchProducts({ skus, type: 'subs' })
 *  - requestSubscription()→ requestPurchase({ type: 'subs', request: { apple: { sku } } })
 *  - Subscription type    → ProductSubscription
 *  - product.localizedPrice → product.displayPrice (iOS)
 *  - purchase.transactionId → purchase.id
 */
import {
  initConnection,
  endConnection,
  fetchProducts,
  requestPurchase,
  getAvailablePurchases,
  finishTransaction,
  getStorefrontIOS,
  purchaseUpdatedListener,
  purchaseErrorListener,
  type ProductSubscription,
  type Purchase,
  type PurchaseError,
} from 'react-native-iap';
import { Platform } from 'react-native';
import { apiFetch } from './api';
import { iapLog, iapWarn, iapError } from './debugLog';

// ─── Product IDs ──────────────────────────────────────────────────────────────
export const APPLE_PRODUCT_IDS = ['io.axiomtraining.app.pro.monthly'];
export const PRO_MONTHLY_ID = 'io.axiomtraining.app.pro.monthly';
/** One-time credit pack (consumable). Credits granted are decided server-side. */
export const CREDIT_PACK_ID = 'io.axiomtraining.app.credits.100';
const isCreditPack = (productId?: string | null) => productId === CREDIT_PACK_ID;

// ─── Types ────────────────────────────────────────────────────────────────────
export interface IAPProduct {
  productId: string;
  localizedPrice: string;
  title: string;
  description: string;
}

// ─── Connection ───────────────────────────────────────────────────────────────
let connectionInitialised = false;

export async function initIAP(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  try {
    iapLog('initConnection — start');
    await initConnection();
    connectionInitialised = true;
    // Brief pause — Nitro/StoreKit bridge needs a tick to fully settle
    // before product fetches will succeed on first launch.
    await new Promise<void>(r => setTimeout(r, 800));
    iapLog('initConnection — ready');
    return true;
  } catch (err: any) {
    iapError('initConnection failed:', err?.message ?? String(err));
    return false;
  }
}

export function teardownIAP() {
  if (connectionInitialised) {
    endConnection();
    connectionInitialised = false;
  }
}

// ─── Fetch Products ───────────────────────────────────────────────────────────
/**
 * Fetches the Pro subscription product from StoreKit.
 *
 * Strategy:
 *  1. Try type:'subs' (correct v14 API for subscriptions).
 *  2. If that returns empty, fall back to type:'all' — a known workaround for
 *     the Nitro bridge warm-up race condition in react-native-iap v14.
 *  3. Match by product ID; accept the first result if exact match not found.
 */
export async function fetchProProduct(): Promise<{ product: ProductSubscription | null; error: string | null }> {
  try {
    iapLog('fetchProducts(subs) — skus:', APPLE_PRODUCT_IDS);
    let products = (await fetchProducts({ skus: APPLE_PRODUCT_IDS, type: 'subs' })) ?? [];
    iapLog(`fetchProducts(subs) — returned ${products.length} item(s):`, products.map((p: any) => p.id ?? p.productId));

    // Fallback: if subs type returns empty, try fetching all types
    if (products.length === 0) {
      iapWarn('subs fetch empty — retrying with type:all after 500ms');
      await new Promise<void>(r => setTimeout(r, 500));
      products = (await fetchProducts({ skus: APPLE_PRODUCT_IDS, type: 'all' })) ?? [];
      iapLog(`fetchProducts(all) — returned ${products.length} item(s):`, products.map((p: any) => p.id ?? p.productId));
    }

    const subs = products as ProductSubscription[];
    const match = subs.find(p => p.id === PRO_MONTHLY_ID) ?? subs[0] ?? null;
    if (match) {
      const m = match as any;
      // Confirm whether the StoreKit introductory offer (1-month free trial) is
      // live + propagating. react-native-iap's exact field name varies across
      // versions, so discover any offer/intro/trial field dynamically and log it.
      // "NONE" means the product has no trial (not configured/propagated, or the
      // Apple ID is ineligible); a populated object means the trial is present.
      const offerKeys = Object.keys(m).filter(k => /offer|intro|trial|promo/i.test(k));
      iapLog(
        'intro offer:',
        offerKeys.length ? offerKeys.join(', ') : 'NONE — no trial on product',
        offerKeys.length ? JSON.stringify(offerKeys.reduce((o, k) => ((o[k] = m[k]), o), {} as Record<string, any>)) : '',
      );
      iapLog('product found:', match.id, 'price:', m.displayPrice ?? m.localizedPrice);
      return { product: match, error: null };
    }
    // No product came back. Surface an error so the paywall shows a Retry
    // instead of silently hiding the App Store option entirely.
    iapWarn('product NOT found after both attempts. Wanted:', PRO_MONTHLY_ID, '— got IDs:', subs.map(p => p.id));
    return {
      product: null,
      error: 'App Store subscription unavailable right now. Tap Retry, or pay with card below.',
    };
  } catch (err: any) {
    const msg = err?.message ?? err?.code ?? String(err);
    iapError('fetchProducts threw:', msg, 'code:', err?.code, 'full:', JSON.stringify(err));
    return { product: null, error: msg };
  }
}

// ─── Purchase ─────────────────────────────────────────────────────────────────
/**
 * Initiates a StoreKit 2 subscription purchase.
 * Receipt delivery is handled by the purchaseUpdatedListener in UpgradeSheet.
 */
export async function purchaseProMonthly(): Promise<void> {
  iapLog('requestPurchase — sku:', PRO_MONTHLY_ID);
  await requestPurchase({
    type: 'subs',
    request: {
      apple: { sku: PRO_MONTHLY_ID },
    },
  });
}

// ─── Verify with backend ──────────────────────────────────────────────────────
/**
 * Sends the StoreKit 2 transaction ID to our backend for App Store Server API
 * verification and tier upgrade. No receipt blob needed.
 */
export async function verifyAppleReceipt(purchase: Purchase): Promise<void> {
  // A credit pack can reach any purchase listener (including the Pro paywall's)
  // — route it to its own verify so it's granted and consumed, never sent to
  // the Pro route.
  if (isCreditPack(purchase.productId)) { await verifyCreditPack(purchase); return; }
  const transactionId = purchase.id ?? (purchase as any).transactionId;
  iapLog('verifyAppleReceipt — transactionId:', transactionId, 'productId:', purchase.productId);

  if (!transactionId) {
    iapError('verifyAppleReceipt — no transactionId on purchase object:', JSON.stringify(purchase));
    throw new Error('No transactionId on purchase');
  }

  try {
    await apiFetch('/payments/apple-iap/verify', {
      method: 'POST',
      body: JSON.stringify({ transactionId, productId: purchase.productId }),
    });
    iapLog('verifyAppleReceipt — backend verified OK');
  } catch (err: any) {
    iapError('verifyAppleReceipt — backend error:', err?.message ?? String(err));
    throw err;
  }

  await finishTransaction({ purchase, isConsumable: false });
  iapLog('finishTransaction — done');
}

// ─── Storefront ──────────────────────────────────────────────────────────────
/**
 * True on the United States App Store storefront, where Guideline 3.1.1(a)
 * lets an app link out to a web checkout. Any error reads as false, so the
 * card option stays hidden everywhere we can't confirm the storefront.
 */
export async function isUSAppStore(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  try {
    if (!(await initIAP())) return false;
    const cc = String((await getStorefrontIOS()) ?? '').trim().toUpperCase();
    return cc === 'USA' || cc === 'US';
  } catch (err: any) {
    iapWarn('isUSAppStore failed:', err?.message ?? String(err));
    return false;
  }
}

// ─── Credit packs (consumable) ─────────────────────────────────────────────────
/** The pack's App Store price string (e.g. "$4.99"), or null if the store can't load it. */
export async function fetchCreditPackPrice(): Promise<string | null> {
  if (Platform.OS !== 'ios') return null;
  try {
    if (!(await initIAP())) return null;
    const products: any[] = (await fetchProducts({ skus: [CREDIT_PACK_ID], type: 'in-app' } as any)) ?? [];
    const p = products.find((x) => (x.id ?? x.productId) === CREDIT_PACK_ID);
    return p?.displayPrice ?? p?.localizedPrice ?? null;
  } catch (err: any) {
    iapWarn('fetchCreditPackPrice failed:', err?.message ?? String(err));
    return null;
  }
}

/**
 * Grant a pack purchase on the server, then consume it. The transaction is
 * finished only after the server said OK, so a failure is redelivered later
 * and never loses credits. Returns the new balance when the server sent one.
 */
export async function verifyCreditPack(purchase: Purchase): Promise<{ balance?: number; credits?: number }> {
  const transactionId = purchase.id ?? (purchase as any).transactionId;
  if (!transactionId) throw new Error('No transactionId on purchase');
  const res: any = await apiFetch('/payments/apple-iap/credits', {
    method: 'POST',
    body: JSON.stringify({ transactionId }),
  });
  await finishTransaction({ purchase, isConsumable: true });
  iapLog('credit pack granted + consumed — tx:', transactionId);
  return { balance: res?.balance, credits: res?.credits };
}

let packInFlight: Promise<{ balance?: number; credits?: number }> | null = null;

/**
 * Buy one credit pack. Resolves once the server granted it; rejects if the
 * user cancelled or the store / server failed.
 */
export function buyCreditPack(): Promise<{ balance?: number; credits?: number }> {
  if (packInFlight) return packInFlight;
  packInFlight = new Promise<{ balance?: number; credits?: number }>((resolve, reject) => {
    let done = false;
    const finish = (fn: () => void) => { if (done) return; done = true; unsubscribe(); fn(); };
    const unsubscribe = addPurchaseListener(
      (purchase) => {
        if (!isCreditPack(purchase.productId)) return;
        verifyCreditPack(purchase).then((r) => finish(() => resolve(r)), (err) => finish(() => reject(err)));
      },
      (error) => finish(() => reject(error)),
    );
    (async () => {
      if (!(await initIAP())) throw new Error('The App Store is not available right now.');
      iapLog('requestPurchase — sku:', CREDIT_PACK_ID);
      await requestPurchase({ type: 'in-app', request: { apple: { sku: CREDIT_PACK_ID } } } as any);
    })().catch((err) => finish(() => reject(err)));
  }).finally(() => { packInFlight = null; });
  return packInFlight;
}

/** Grant any pack purchase that was paid but never granted (app killed mid-purchase, network down). */
export async function settlePendingCreditPacks(): Promise<number> {
  if (Platform.OS !== 'ios') return 0;
  try {
    if (!(await initIAP())) return 0;
    const pending = (await getAvailablePurchases()).filter((p) => isCreditPack(p.productId));
    let n = 0;
    for (const p of pending) { try { await verifyCreditPack(p); n++; } catch (err: any) { iapWarn('settle pack failed:', err?.message ?? String(err)); } }
    return n;
  } catch {
    return 0;
  }
}

// ─── Restore ──────────────────────────────────────────────────────────────────
/**
 * Restores previously completed purchases and re-verifies with the backend.
 * Apple requires this to be available in the UI.
 */
export async function restorePurchases(): Promise<boolean> {
  const purchases = await getAvailablePurchases();
  const proPurchases = purchases.filter(p => APPLE_PRODUCT_IDS.includes(p.productId));

  if (proPurchases.length === 0) return false;

  await verifyAppleReceipt(proPurchases[0]);
  return true;
}

/** Pro purchases the store says this device currently holds (no sign-in prompt). */
export async function activeProPurchases(): Promise<Purchase[]> {
  const purchases = await getAvailablePurchases();
  return purchases.filter(p => APPLE_PRODUCT_IDS.includes(p.productId));
}

// ─── Listener helpers ─────────────────────────────────────────────────────────
export function addPurchaseListener(
  onSuccess: (purchase: Purchase) => void,
  onError: (error: PurchaseError) => void,
) {
  const successSub = purchaseUpdatedListener(onSuccess);
  const errorSub = purchaseErrorListener(onError);
  return () => {
    successSub.remove();
    errorSub.remove();
  };
}
