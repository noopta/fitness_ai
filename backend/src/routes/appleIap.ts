/**
 * Apple In-App Purchase — StoreKit 2 / App Store Server API
 *
 * No shared secret needed. Uses a private key (.p8) from App Store Connect.
 *
 * Setup (one-time):
 *   App Store Connect → Users and Access → Integrations → In-App Purchase
 *   → Generate a key → download .p8 → copy contents to APPLE_IAP_PRIVATE_KEY env var
 *   Also set APPLE_IAP_KEY_ID, APPLE_IAP_ISSUER_ID, APPLE_IAP_BUNDLE_ID
 *
 * Purchase flow:
 *   Mobile sends transactionId (string) from StoreKit 2 purchase object.
 *   Backend signs a JWT, calls App Store Server API to verify the transaction,
 *   confirms it's an active Pro subscription, upgrades user tier.
 *
 * Lifecycle:
 *   POST /api/payments/apple-iap/notifications handles App Store Server Notifications V2.
 *   Configure URL in App Store Connect → Apps → Axiom → Subscriptions →
 *   App Store Server Notifications → Production URL:
 *   https://api.airthreads.ai:4009/api/payments/apple-iap/notifications
 */
import { Router } from 'express';
import { createSign, createVerify, X509Certificate } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { requireAuth } from '../middleware/requireAuth.js';
import { invalidateAuthCache } from '../middleware/authSessionCache.js';
import posthog from '../services/posthogClient.js';
import { CREDIT_PACKS } from '../services/credits/config.js';
import { grantPack, revokePack, balanceFor } from '../services/credits/ledger.js';

const router = Router();
const prisma = new PrismaClient();

const PRO_PRODUCT_IDS = ['io.axiomtraining.app.pro.monthly'];
const IS_PROD = process.env.NODE_ENV === 'production';
/** Our App Store bundle id. Signed payloads for any other app are refused. */
export const APPLE_BUNDLE_ID = process.env.APPLE_IAP_BUNDLE_ID ?? 'io.axiomtraining.app';
/** Replay window for signed notifications (Apple's signedDate). */
export const APPLE_NOTIFICATION_MAX_AGE_MS = 24 * 60 * 60 * 1000;

// ─── JWT for App Store Server API ────────────────────────────────────────────

function makeAppStoreJWT(): string {
  const keyId     = process.env.APPLE_IAP_KEY_ID     ?? '';
  const issuerId  = process.env.APPLE_IAP_ISSUER_ID  ?? '';
  const privateKey = process.env.APPLE_IAP_PRIVATE_KEY ?? '';

  if (!keyId || !issuerId || !privateKey) {
    throw new Error('Missing Apple IAP env vars (APPLE_IAP_KEY_ID, APPLE_IAP_ISSUER_ID, APPLE_IAP_PRIVATE_KEY)');
  }

  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: issuerId,
    iat: now,
    exp: now + 3600,
    aud: 'appstoreconnect-v1',
    bid: process.env.APPLE_IAP_BUNDLE_ID ?? 'io.axiomtraining.app',
  })).toString('base64url');

  const sign = createSign('SHA256');
  sign.update(`${header}.${payload}`);
  // JWT ES256 requires IEEE P1363 (raw R||S), not DER — Node v15+ defaults to DER
  const signature = sign.sign({ key: privateKey, dsaEncoding: 'ieee-p1363' }, 'base64url');

  return `${header}.${payload}.${signature}`;
}

// ─── App Store Server API lookup ──────────────────────────────────────────────

interface ASAPITransaction {
  transactionId: string;
  originalTransactionId: string;
  productId: string;
  expiresDate?: number;       // ms epoch
  revocationDate?: number;
  type: string;               // 'Auto-Renewable Subscription' | 'Non-Consumable' etc.
  environment: string;        // 'Production' | 'Sandbox'
  bundleId?: string;
}

/**
 * Fetch transaction info from App Store Server API.
 * Automatically handles Sandbox vs Production by trying production first,
 * then falling back to sandbox on 4040 (transaction not found in production).
 */
async function fetchTransaction(transactionId: string): Promise<ASAPITransaction> {
  const jwt = makeAppStoreJWT();

  async function tryEnv(baseUrl: string): Promise<ASAPITransaction | null> {
    const res = await fetch(`${baseUrl}/inApps/v1/transactions/${encodeURIComponent(transactionId)}`, {
      headers: { Authorization: `Bearer ${jwt}` },
    });
    if (res.status === 404) return null; // not found in this environment
    if (!res.ok) throw new Error(`App Store API ${res.status}: ${await res.text()}`);
    const json = await res.json() as { signedTransactionInfo?: string };
    if (!json.signedTransactionInfo) throw new Error('No signedTransactionInfo in response');

    // Decode the JWS payload (no sig verification needed — Apple signed it)
    const parts = json.signedTransactionInfo.split('.');
    if (parts.length !== 3) throw new Error('Invalid JWS from Apple');
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as ASAPITransaction;
  }

  // Production first
  const prod = await tryEnv('https://api.storekit.itunes.apple.com');
  if (prod) return prod;

  // Sandbox fallback (TestFlight, sandbox testers)
  const sandbox = await tryEnv('https://api.storekit-sandbox.itunes.apple.com');
  if (sandbox) return sandbox;

  throw new Error(`Transaction ${transactionId} not found in production or sandbox`);
}

/** A TestFlight / sandbox-tester purchase reaching the live server: free to make, so never Pro. */
export function isSandboxInProduction(tx: Pick<ASAPITransaction, 'environment'>, isProd = IS_PROD): boolean {
  return isProd && !!tx.environment && tx.environment !== 'Production';
}

/** The message the app shows when a purchase cannot be turned into Pro. */
export function verifyFailure(tx: Pick<ASAPITransaction, 'environment'>, isProd = IS_PROD): { error: string; code: string } {
  return isSandboxInProduction(tx, isProd)
    ? { error: 'This was an App Store test purchase (TestFlight or a sandbox account), so no money was charged and it cannot unlock Pro in the live app.', code: 'sandbox_purchase' }
    : { error: 'No active Pro subscription found for this transaction', code: 'inactive' };
}

function isActiveProTransaction(tx: ASAPITransaction): boolean {
  if (!PRO_PRODUCT_IDS.includes(tx.productId)) return false;
  // A transaction from some other app (same developer account or not) never
  // unlocks Axiom.
  if (tx.bundleId && tx.bundleId !== APPLE_BUNDLE_ID) return false;
  if (tx.revocationDate) return false;
  if (tx.expiresDate && tx.expiresDate < Date.now()) return false;
  // Reject sandbox transactions in production. fetchTransaction falls back to
  // the sandbox App Store API when a transaction isn't found in production —
  // which is correct for TestFlight, but without this check a StoreKit sandbox
  // purchase (free, and creatable at will by anyone with a sandbox tester
  // account) verified as a real Pro subscription against the live app.
  if (isSandboxInProduction(tx)) {
    console.warn(`Apple IAP: rejecting ${tx.environment} transaction ${tx.transactionId} in production`);
    return false;
  }
  return true;
}

// ─── App Store Server Notification verification ──────────────────────────────
//
// The notification endpoint previously decoded the JWS without verifying it —
// the code said so outright. Since the endpoint is unauthenticated, anyone could
// POST a hand-built payload: `EXPIRED` with a known originalTransactionId
// downgraded a paying customer, `SUBSCRIBED` re-granted Pro. (And the
// originalTransactionId was itself obtainable from the unauthenticated
// GET /sessions/:id user-record leak fixed in this same pass.)
//
// Apple signs these with an x5c certificate chain in the JWS header, rooted in
// the Apple Root CA - G3. Verifying means: check the chain links to that root,
// then check the payload signature against the leaf's public key.

/**
 * Apple Root CA - G3, the trust anchor for App Store Server Notifications V2.
 * Distributed by Apple at https://www.apple.com/certificateauthority/
 * Overridable via APPLE_ROOT_CA_G3_B64 so the cert can be rotated without a
 * code change.
 */
const APPLE_ROOT_CA_G3_B64 =
  process.env.APPLE_ROOT_CA_G3_B64 ??
  'MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwSQXBwbGUgUm9v' +
  'dCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9uIEF1dGhvcml0eTETMBEGA1UE' +
  'CgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcNMTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2' +
  'WjBnMRswGQYDVQQDDBJBcHBsZSBSb290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmlj' +
  'YXRpb24gQXV0aG9yaXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqG' +
  'SM49AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtfTjjTuxxE' +
  'tX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517IDvYuVTZXpmkOlEKMaNC' +
  'MEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySrMA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0P' +
  'AQH/BAQDAgEGMAoGCCqGSM49BAMDA2gAMGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3m' +
  'eoyhpmvOwgPUnPWTxnS4at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkL' +
  'F1vLUagM6BgD56KyKA==';

// ─── Certificate role checks ─────────────────────────────────────────────────
//
// Chaining to Apple Root CA - G3 is not enough on its own: other Apple-issued
// certificates whose private keys belong to developers chain to the same
// root. Apple's own library also requires the App Store marker extensions —
// the receipt-signing OID on the leaf and the WWDR intermediate OID — which is
// what makes a certificate an App Store signing certificate. We read the
// extension list straight out of the DER (node's X509Certificate doesn't
// expose arbitrary extensions).

/** 1.2.840.113635.100.6.11.1 — Mac App Store receipt signing (the JWS leaf). */
export const APPLE_LEAF_OID = '1.2.840.113635.100.6.11.1';
/** 1.2.840.113635.100.6.2.1 — Apple WWDR intermediate. */
export const APPLE_INTERMEDIATE_OID = '1.2.840.113635.100.6.2.1';

interface Tlv { tag: number; start: number; len: number; end: number }

function readTlv(buf: Buffer, off: number): Tlv {
  const tag = buf[off];
  let lenByte = buf[off + 1];
  let p = off + 2;
  let len = lenByte;
  if (lenByte & 0x80) {
    const n = lenByte & 0x7f;
    if (n < 1 || n > 4) throw new Error('bad DER length');
    len = 0;
    for (let i = 0; i < n; i++) len = (len << 8) | buf[p + i];
    p += n;
  }
  const end = p + len;
  if (end > buf.length) throw new Error('DER overrun');
  return { tag, start: p, len, end };
}

function children(buf: Buffer, parent: Tlv): Tlv[] {
  const out: Tlv[] = [];
  let off = parent.start;
  while (off < parent.end) {
    const t = readTlv(buf, off);
    out.push(t);
    off = t.end;
  }
  return out;
}

function decodeOid(bytes: Buffer): string {
  const parts: number[] = [];
  let v = 0;
  for (let i = 0; i < bytes.length; i++) {
    v = (v * 128) + (bytes[i] & 0x7f);
    if (!(bytes[i] & 0x80)) {
      if (parts.length === 0) {
        const first = v < 80 ? Math.floor(v / 40) : 2;
        parts.push(first, v - first * 40);
      } else parts.push(v);
      v = 0;
    }
  }
  return parts.join('.');
}

/** The extension OIDs present in a DER certificate. Exported for tests. */
export function certExtensionOids(der: Buffer): string[] {
  const cert = readTlv(der, 0);
  const tbs = children(der, cert)[0];
  const ext = children(der, tbs).find((t) => t.tag === 0xa3); // [3] extensions
  if (!ext) return [];
  const seq = children(der, ext)[0];
  if (!seq) return [];
  return children(der, seq).map((e) => {
    const oid = children(der, e)[0];
    return oid && oid.tag === 0x06 ? decodeOid(der.subarray(oid.start, oid.end)) : '';
  }).filter(Boolean);
}

/** True when the presented chain is an App Store signing chain (not just any Apple cert). */
export function hasAppStoreCertRoles(certs: X509Certificate[]): boolean {
  if (certs.length < 3) return false; // leaf, WWDR intermediate, root
  const leaf = certs[0];
  const intermediate = certs[1];
  if (leaf.ca) return false;
  if (!intermediate.ca) return false;
  if (!certExtensionOids(leaf.raw).includes(APPLE_LEAF_OID)) return false;
  if (!certExtensionOids(intermediate.raw).includes(APPLE_INTERMEDIATE_OID)) return false;
  return true;
}

/** Decode a JWS segment as UTF-8 JSON. */
function decodeSegment<T>(segment: string): T {
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as T;
}

/** Convert an ECDSA signature from JOSE (raw r||s) to DER, which crypto expects. */
function joseToDer(sig: Buffer): Buffer {
  const half = sig.length / 2;
  const trim = (b: Buffer) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    const v = b.subarray(i);
    // Prepend 0x00 when the high bit is set, so DER reads it as positive.
    return v[0] & 0x80 ? Buffer.concat([Buffer.from([0]), v]) : v;
  };
  const r = trim(sig.subarray(0, half));
  const s = trim(sig.subarray(half));
  const body = Buffer.concat([
    Buffer.from([0x02, r.length]), r,
    Buffer.from([0x02, s.length]), s,
  ]);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
}

/**
 * Verify an Apple-signed JWS and return its decoded payload, or null if the
 * signature, chain, or validity window doesn't hold up.
 *
 * Exported for tests.
 */
export function verifyAppleJWS<T>(jws: string): T | null {
  try {
    const parts = jws.split('.');
    if (parts.length !== 3) return null;

    const header = decodeSegment<{ alg: string; x5c?: string[] }>(parts[0]);
    if (header.alg !== 'ES256') return null;
    const chain = header.x5c;
    if (!chain || chain.length < 2) return null;

    // Build the certificate chain: [leaf, intermediate, ..., root].
    const certs = chain.map((b64) => new X509Certificate(Buffer.from(b64, 'base64')));
    const root = new X509Certificate(Buffer.from(APPLE_ROOT_CA_G3_B64, 'base64'));

    // The chain Apple presents must terminate at the root we pin. Comparing
    // the raw DER is stricter than comparing subjects — a self-signed cert with
    // a spoofed subject won't match.
    if (!certs[certs.length - 1].raw.equals(root.raw)) return null;

    // Each certificate must be signed by the next one up.
    for (let i = 0; i < certs.length - 1; i++) {
      if (!certs[i].verify(certs[i + 1].publicKey)) return null;
    }
    // And the pinned root must be self-consistent.
    if (!root.verify(root.publicKey)) return null;

    // Validity windows.
    const now = Date.now();
    for (const cert of certs) {
      if (now < Date.parse(cert.validFrom) || now > Date.parse(cert.validTo)) return null;
    }

    // An App Store signing chain specifically, not any Apple-rooted cert.
    if (!hasAppStoreCertRoles(certs)) return null;

    // Finally the payload signature, against the leaf.
    const verifier = createVerify('SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    if (!verifier.verify(certs[0].publicKey, joseToDer(Buffer.from(parts[2], 'base64url')))) {
      return null;
    }

    return decodeSegment<T>(parts[1]);
  } catch (err: any) {
    console.warn('[apple-iap] JWS verification threw:', err?.message ?? err);
    return null;
  }
}

// ─── POST /api/payments/apple-iap/verify ─────────────────────────────────────

router.post('/payments/apple-iap/verify', requireAuth, async (req, res) => {
  const { transactionId, productId } = req.body as {
    transactionId?: string;
    productId?: string;
  };

  if (!transactionId) {
    return res.status(400).json({ error: 'transactionId is required' });
  }

  try {
    const tx = await fetchTransaction(transactionId);

    if (!isActiveProTransaction(tx)) {
      console.warn(`Apple IAP: invalid/inactive transaction for user ${req.user!.id}`, {
        transactionId,
        productId: tx.productId,
        expiresDate: tx.expiresDate,
        revocationDate: tx.revocationDate,
      });
      return res.status(402).json(verifyFailure(tx));
    }

    // Upgrade user — store originalTransactionId to link future lifecycle notifications
    await prisma.user.update({
      where: { id: req.user!.id },
      data: {
        tier: 'pro',
        appleOriginalTransactionId: tx.originalTransactionId,
        stripeSubStatus: null,
      },
    });
    invalidateAuthCache(req.user!.id);

    console.log(`Apple IAP: upgraded user ${req.user!.id} to Pro`, {
      transactionId,
      originalTransactionId: tx.originalTransactionId,
      productId: tx.productId,
      environment: tx.environment,
    });

    posthog.capture({
      distinctId: req.user!.id,
      event: 'apple_iap_verified',
      properties: {
        product_id: tx.productId,
        original_transaction_id: tx.originalTransactionId,
        environment: tx.environment,
      },
    });

    return res.json({ success: true, tier: 'pro' });
  } catch (err: any) {
    posthog.captureException(err, req.user!.id);
    console.error('Apple IAP verification error:', err);
    return res.status(500).json({ error: 'Receipt verification failed. Please try again.' });
  }
});

// ─── POST /api/payments/apple-iap/credits ────────────────────────────────────
// A one-time credit pack (consumable). Verified with Apple like the Pro route,
// then granted into the user's wallet once per App Store transaction. The app
// finishes (consumes) the StoreKit transaction only after this returns 200, so
// a failed call is retried on next launch and never loses a purchase.

/** Why a pack transaction can't be granted, or null when it can. */
export function packRejection(tx: Pick<ASAPITransaction, 'productId' | 'bundleId' | 'revocationDate' | 'environment'>, isProd = IS_PROD): { error: string; code: string } | null {
  if (!CREDIT_PACKS[tx.productId]) return { error: 'That purchase is not a credit pack', code: 'not_a_pack' };
  if (tx.bundleId && tx.bundleId !== APPLE_BUNDLE_ID) return { error: 'That purchase is for another app', code: 'wrong_app' };
  if (tx.revocationDate) return { error: 'That purchase was refunded', code: 'revoked' };
  if (isSandboxInProduction(tx, isProd)) {
    return { error: 'This was an App Store test purchase (TestFlight or a sandbox account), so no money was charged and it cannot add credits in the live app.', code: 'sandbox_purchase' };
  }
  return null;
}

router.post('/payments/apple-iap/credits', requireAuth, async (req, res) => {
  const { transactionId } = req.body as { transactionId?: string };
  if (!transactionId || typeof transactionId !== 'string') return res.status(400).json({ error: 'transactionId is required' });
  try {
    const tx = await fetchTransaction(transactionId);
    const rejection = packRejection(tx);
    if (rejection) {
      console.warn(`Apple IAP: pack not granted for user ${req.user!.id}`, { transactionId, productId: tx.productId, code: rejection.code });
      return res.status(402).json(rejection);
    }
    // Grant against Apple's own transaction id, not the one the client sent.
    const { granted, credits } = await grantPack(req.user!.id, tx.productId, tx.transactionId, req.user!.tier ?? 'free');
    const view = await balanceFor(req.user!.id);
    if (granted) {
      console.log(`Apple IAP: granted ${credits} credits to user ${req.user!.id}`, { transactionId: tx.transactionId, environment: tx.environment });
      posthog.capture({ distinctId: req.user!.id, event: 'credit_pack_purchased', properties: { product_id: tx.productId, credits, environment: tx.environment } });
    }
    return res.json({ success: true, granted, credits, balance: view.balance, purchased: view.purchased });
  } catch (err: any) {
    posthog.captureException(err, req.user!.id);
    console.error('Apple IAP credit pack error:', err);
    return res.status(500).json({ error: 'Purchase verification failed. Please try again.' });
  }
});

// ─── POST /api/payments/apple-iap/notifications ──────────────────────────────
// App Store Server Notifications V2 — keeps tier in sync on renewal/cancellation.
// Apple signs the payload as a JWS with an x5c chain rooted in Apple Root CA -
// G3; we verify that chain before acting on anything (see verifyAppleJWS).
// Without verification this endpoint was a way for anyone to flip any user's
// tier, in either direction.

router.post('/payments/apple-iap/notifications', async (req, res) => {
  try {
    const { signedPayload } = req.body as { signedPayload?: string };
    if (!signedPayload) return res.status(400).json({ error: 'Missing signedPayload' });

    const payloadJson = verifyAppleJWS<{
      notificationType: string;
      subtype?: string;
      signedDate?: number;
      data?: { signedTransactionInfo?: string; originalTransactionId?: string; environment?: string; bundleId?: string };
    }>(signedPayload);

    if (!payloadJson) {
      // 401, not 200: a genuine Apple notification always verifies, so anything
      // that lands here is forged or corrupt and shouldn't be silently accepted.
      console.warn('[apple-iap] rejecting notification with an invalid signature');
      return res.status(401).json({ error: 'Invalid notification signature' });
    }

    const { notificationType, subtype, data } = payloadJson;

    // For this app, and recent. A genuine-but-old notification (or one for
    // another app on an Apple-signed chain) must not move anyone's tier.
    if (data?.bundleId !== APPLE_BUNDLE_ID) {
      console.warn(`[apple-iap] rejecting notification for bundle ${String(data?.bundleId)}`);
      return res.status(401).json({ error: 'Notification is not for this app' });
    }
    if (typeof payloadJson.signedDate !== 'number' || Math.abs(Date.now() - payloadJson.signedDate) > APPLE_NOTIFICATION_MAX_AGE_MS) {
      console.warn('[apple-iap] rejecting stale or undated notification');
      return res.status(401).json({ error: 'Notification is stale' });
    }

    // The inner transaction JWS is signed separately — verify it too rather
    // than trusting the outer envelope to vouch for its contents.
    let originalTransactionId: string | null = null;
    let txEnvironment: string | null = data?.environment ?? null;
    let txTransactionId: string | null = null;
    let txProductId: string | null = null;
    if (data?.signedTransactionInfo) {
      const txPayload = verifyAppleJWS<{ originalTransactionId?: string; transactionId?: string; productId?: string; environment?: string; bundleId?: string }>(
        data.signedTransactionInfo,
      );
      if (!txPayload) {
        console.warn('[apple-iap] rejecting notification with an invalid inner transaction signature');
        return res.status(401).json({ error: 'Invalid transaction signature' });
      }
      if (txPayload.bundleId !== undefined && txPayload.bundleId !== APPLE_BUNDLE_ID) {
        console.warn('[apple-iap] rejecting notification whose transaction is for another app');
        return res.status(401).json({ error: 'Transaction is not for this app' });
      }
      originalTransactionId = txPayload.originalTransactionId ?? null;
      txTransactionId = txPayload.transactionId ?? null;
      txProductId = txPayload.productId ?? null;
      txEnvironment = txPayload.environment ?? txEnvironment;
    }
    originalTransactionId ??= data?.originalTransactionId ?? null;

    // Same sandbox rule as the verify route: a sandbox lifecycle event must not
    // move a production user's tier.
    if (IS_PROD && txEnvironment && txEnvironment !== 'Production') {
      console.log(`Apple notification: ignoring ${txEnvironment} event in production`);
      return res.json({ ok: true });
    }

    console.log(`Apple notification: ${notificationType}${subtype ? '/' + subtype : ''}`, { originalTransactionId });

    // A refunded / revoked credit pack takes its credits back. Packs never
    // touch the Pro tier, so stop here.
    if (txProductId && CREDIT_PACKS[txProductId]) {
      if ((notificationType === 'REFUND' || notificationType === 'REVOKE') && txTransactionId) {
        const revoked = await revokePack(txTransactionId);
        console.log(`Apple IAP: credit pack ${notificationType.toLowerCase()} tx=${txTransactionId} revoked=${revoked}`);
      }
      return res.json({ ok: true });
    }

    if (!originalTransactionId) return res.json({ ok: true });

    const shouldDowngrade =
      notificationType === 'EXPIRED' ||
      notificationType === 'REFUND' ||
      notificationType === 'REVOKE' ||
      (notificationType === 'DID_CHANGE_RENEWAL_STATUS' && subtype === 'AUTO_RENEW_DISABLED');

    const shouldEnsurePro =
      notificationType === 'DID_RENEW' ||
      notificationType === 'SUBSCRIBED' ||
      (notificationType === 'DID_CHANGE_RENEWAL_STATUS' && subtype === 'AUTO_RENEW_ENABLED');

    if (shouldDowngrade) {
      await prisma.user.updateMany({
        where: { appleOriginalTransactionId: originalTransactionId },
        data: { tier: 'free', stripeSubStatus: null },
      });
      invalidateAuthCache();
      console.log(`Apple IAP: downgraded user (originalTx: ${originalTransactionId}) to free`);
    } else if (shouldEnsurePro) {
      await prisma.user.updateMany({
        where: { appleOriginalTransactionId: originalTransactionId },
        data: { tier: 'pro' },
      });
      invalidateAuthCache();
      console.log(`Apple IAP: confirmed pro renewal (originalTx: ${originalTransactionId})`);
    }

    return res.json({ ok: true });
  } catch (err: any) {
    console.error('Apple notification error:', err);
    return res.json({ ok: true }); // always 200 to Apple to prevent retries
  }
});

export default router;
