/**
 * Content-addressed blob storage for user images.
 *
 * ── Why this exists ──────────────────────────────────────────────────────────
 * Images were stored as base64 inside JSON columns and shipped inline in API
 * responses. Two costs, both measured against prod on 2026-08-03:
 *
 *   1. Size. Base64 is 33% larger than the bytes it encodes, and the same
 *      avatar was re-serialized per post AND per comment: a 35-item feed page
 *      carried 53 blobs of which 3 were distinct. That saturated the shared
 *      HTTP/2 connection and made every other tab appear to hang.
 *   2. Cacheability — the deeper cost. A URL gets an ETag, a CDN edge copy and
 *      a 304 on every later load. Bytes embedded in a JSON body are re-sent in
 *      full, to every client, forever. No amount of gzip fixes that.
 *
 * ── Content addressing ───────────────────────────────────────────────────────
 * The object key is sha256(bytes). Two consequences worth stating plainly:
 *
 *   - Deduplication is automatic and global. The same avatar uploaded by ten
 *     users is one object. The 53-copies-of-3-images problem cannot recur at
 *     the storage layer.
 *   - The key can never point at different bytes, so responses are safe to
 *     serve `immutable, max-age=1y`. This is the property base64-in-JSON can
 *     never have.
 *
 * ── Vendor ───────────────────────────────────────────────────────────────────
 * GCS, because the auth path is already proven here: @google-cloud/storage is
 * a dependency, keyless WIF from EC2 already works (see geminiService.getBucket
 * and podcast/gcsArchive), and GCP credits cover it. The only real argument for
 * Cloudflare R2 is egress (~$0.12/GB on GCS vs $0), which does not bite until
 * far more traffic than this app has. Everything vendor-specific is confined to
 * `bucket()`/`objectUrl()` below so swapping later is a contained change rather
 * than a rewrite.
 *
 * Disabled unless GCP_MEDIA_BUCKET is set — callers must handle a null result
 * and fall back to the existing inline-base64 path. The runtime WIF identity is
 * objectUser-only and cannot create buckets; an admin pre-creates it.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Storage } from '@google-cloud/storage';
import { cacheGet, cacheSet } from './cacheService.js';
import { appEnv } from '../config/runtime.js';

const PROJECT = process.env.GCP_PROJECT_ID ?? process.env.GCP_PROJECT;
const BUCKET = process.env.GCP_MEDIA_BUCKET;

/**
 * Dev only: images on local disk instead of a bucket. Dev must never write to
 * prod's bucket (its GCP_MEDIA_BUCKET is empty), which left chat photos and
 * post images with no store at all. MEDIA_LOCAL_DIR gives dev its own: files
 * under that folder, served by GET /api/media/local/<key> through signed,
 * expiring links (routes/localMedia.ts). Never used in production, and never
 * when a bucket is set.
 */
export function localMediaDir(env: NodeJS.ProcessEnv = process.env): string | null {
  const dir = env.MEDIA_LOCAL_DIR?.trim();
  if (!dir || env.GCP_MEDIA_BUCKET || appEnv(env) === 'production') return null;
  return resolve(dir);
}
const LOCAL_DIR = localMediaDir();
if (process.env.MEDIA_LOCAL_DIR && !LOCAL_DIR && appEnv() === 'production') console.warn('[blobStore] MEDIA_LOCAL_DIR is ignored in production');

/**
 * Set only if the bucket is made publicly readable and fronted by a CDN. Left
 * unset the bucket stays private and objects are served via signed URLs, which
 * is the default because posts carry `visibility: 'friends'` — a public bucket
 * would quietly downgrade that to "public to anyone with the link", and links
 * leak via logs, referrers and screenshots.
 */
const PUBLIC_BASE = process.env.MEDIA_PUBLIC_BASE ?? null;

/**
 * Signed URLs are minted for the V4 maximum of 7 days and cached, rather than
 * per-request with a short expiry.
 *
 * This matters: the whole point of moving images out of JSON is that a URL can
 * be cached by the client and the edge. A URL that rotates every few minutes is
 * re-downloaded every time and throws that away. Handing every client the SAME
 * url for days restores ordinary HTTP caching while keeping the object private.
 */
const SIGNED_URL_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Re-sign a day early so a cached URL is never handed out near expiry. */
const SIGNED_URL_CACHE_MS = 6 * 24 * 60 * 60 * 1000;

// HEIC/HEIF: iPhone originals (chat photos, Oct 2026). Gemini reads them; the phone renders them from a URL.
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif', 'image/bmp', 'image/tiff']);
const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/tiff': 'tif',
};

let _storage: Storage | null = null;
function bucket() {
  if (!BUCKET) return null;
  if (!_storage) _storage = new Storage({ projectId: PROJECT });
  return _storage.bucket(BUCKET);
}

export function blobStoreEnabled(): boolean {
  return !!BUCKET || !!LOCAL_DIR;
}

/** Strip a `data:` URI prefix if present and return the raw base64 payload. */
export function stripDataUri(input: string): { base64: string; mimeType: string | null } {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(input);
  if (m) return { base64: m[2], mimeType: m[1] };
  return { base64: input, mimeType: null };
}

/**
 * Identify an image from its magic bytes.
 *
 * Never trust a caller-supplied mime here. Post payloads store raw base64 with
 * no `data:` prefix, so the previous default of "assume JPEG" silently labelled
 * PNGs as `image/jpeg` — the bytes served fine (decoders sniff), but the
 * Content-Type and the key's extension were both wrong. The bytes themselves
 * are the only reliable source.
 */
export function sniffImageMime(bytes: Buffer): string | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (bytes.subarray(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  // ISO BMFF "ftyp" box with a HEIF brand — an iPhone original.
  if (bytes.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = bytes.subarray(8, 12).toString('ascii');
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|heif)$/.test(brand)) return 'image/heic';
    if (/^(avif|avis)$/.test(brand)) return 'image/avif';
  }
  if (bytes.subarray(0, 2).toString('ascii') === 'BM') return 'image/bmp';
  const tiff = bytes.subarray(0, 4).toString('hex');
  if (tiff === '49492a00' || tiff === '4d4d002a') return 'image/tiff';
  return null;
}

/**
 * Exact shape of a key produced by contentKey(). Anything else (path
 * traversal, another prefix, a client-invented name) is never signed.
 */
export const IMAGE_KEY_RE = /^img\/([0-9a-f]{2})\/([0-9a-f]{64})\.(jpg|jpeg|png|webp|gif|heic|heif|avif|bmp|tif)$/;

export function isValidImageKey(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  const m = IMAGE_KEY_RE.exec(key);
  // The fan-out directory is the digest's first two hex chars.
  return !!m && m[2].startsWith(m[1]);
}

// HMAC secret for marking a key as server-set. Falls back to a per-process
// random secret (signatures then don't survive a restart) when neither env var
// exists, which only happens in tests.
const KEY_SIG_SECRET = process.env.MEDIA_KEY_SECRET || process.env.JWT_SECRET || randomBytes(32).toString('hex');

/**
 * Signature proving `key` was written into a payload by this server (after an
 * upload it performed), not supplied by a client. Stored next to the key as
 * `imageKeySig`. Oct 2026 audit M2b: the image route used to sign whatever key
 * a post payload carried, so a client could point its post at any object.
 */
export function signImageKey(key: string): string {
  return createHmac('sha256', KEY_SIG_SECRET).update(`imgkey:${key}`).digest('hex').slice(0, 32);
}

export function verifyImageKeySig(key: unknown, sig: unknown): boolean {
  if (!isValidImageKey(key) || typeof sig !== 'string' || sig.length !== 32) return false;
  const want = Buffer.from(signImageKey(key));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Signature for a local-media link: the key and its expiry (ms since epoch). */
export function signLocalMedia(key: string, exp: number): string {
  return createHmac('sha256', KEY_SIG_SECRET).update(`localmedia:${key}:${exp}`).digest('hex').slice(0, 32);
}

/**
 * The file behind a local-media link, or null when the store is off, the key
 * isn't one this server makes, the link has expired, or the signature is wrong.
 */
export function localMediaFile(key: unknown, exp: unknown, sig: unknown, now = Date.now()): { path: string; mimeType: string } | null {
  if (!LOCAL_DIR || !isValidImageKey(key) || typeof sig !== 'string' || sig.length !== 32) return null;
  const e = Number(exp);
  if (!Number.isFinite(e) || e < now) return null;
  const want = Buffer.from(signLocalMedia(key, e));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const path = join(LOCAL_DIR, key);
  if (!existsSync(path)) return null;
  const ext = key.slice(key.lastIndexOf('.') + 1);
  const mimeType = Object.entries(EXT_BY_MIME).find(([, x]) => x === ext)?.[0] ?? (ext === 'jpeg' ? 'image/jpeg' : 'application/octet-stream');
  return { path, mimeType };
}

function localUrl(key: string): string {
  // Same 7-day life and caching as a signed bucket URL, so clients can cache it.
  const cacheKey = `blob_url:${key}`;
  const cached = cacheGet<string>(cacheKey);
  if (cached) return cached;
  const exp = Date.now() + SIGNED_URL_TTL_MS;
  const base = (process.env.PUBLIC_API_URL || process.env.API_PUBLIC_URL || '').replace(/\/+$/, '').replace(/\/api$/, '');
  const url = `${base}/api/media/local/${key}?exp=${exp}&sig=${signLocalMedia(key, exp)}`;
  cacheSet(cacheKey, url, SIGNED_URL_CACHE_MS);
  return url;
}

/** sha256 of the decoded bytes — the content address. */
export function contentKey(bytes: Buffer, mimeType: string): string {
  const digest = createHash('sha256').update(bytes).digest('hex');
  const ext = EXT_BY_MIME[mimeType] ?? 'bin';
  // Two-level fan-out keeps any single bucket "directory" listing small.
  return `img/${digest.slice(0, 2)}/${digest}.${ext}`;
}

/**
 * A durable URL for an object.
 *
 * With MEDIA_PUBLIC_BASE set (public bucket + CDN) this is a plain static URL.
 * Otherwise it mints a 7-day V4 signed URL and caches it, so repeat callers
 * and every client share one cacheable URL. Returns null if the store is off
 * or signing fails, and callers fall back to inline base64.
 *
 * Signing note: the runtime uses Workload Identity Federation with no private
 * key, so signing goes through the IAM signBlob API. That requires the service
 * account to hold roles/iam.serviceAccountTokenCreator ON ITSELF — granted
 * 2026-08-04. Without it every call fails with
 * "Permission 'iam.serviceAccounts.signBlob' denied".
 */
export async function objectUrl(key: string): Promise<string | null> {
  if (PUBLIC_BASE) return `${PUBLIC_BASE}/${key}`;

  const b = bucket();
  if (!b) return LOCAL_DIR && isValidImageKey(key) ? localUrl(key) : null;

  const cacheKey = `blob_url:${key}`;
  const cached = cacheGet<string>(cacheKey);
  if (cached) return cached;

  try {
    const [url] = await b.file(key).getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + SIGNED_URL_TTL_MS,
    });
    cacheSet(cacheKey, url, SIGNED_URL_CACHE_MS);
    return url;
  } catch (err: any) {
    console.warn(`[blobStore] could not sign ${key}: ${err?.message ?? err}`);
    return null;
  }
}

export interface StoredBlob {
  key: string;
  url: string;
  bytes: number;
  deduped: boolean;
}

/**
 * Store a base64 image and return its content-addressed URL.
 *
 * Returns null (never throws) when the store is disabled, the input is not a
 * supported image, or the upload fails — callers keep their existing base64
 * path in that case, so enabling this can't take the feature down.
 */
export async function putImageBase64(
  input: string,
  mimeTypeHint?: string,
): Promise<StoredBlob | null> {
  const b = bucket();
  if ((!b && !LOCAL_DIR) || !input) return null;

  try {
    const { base64, mimeType: fromUri } = stripDataUri(input);
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length === 0) return null;

    // Sniff first — a data: prefix or caller hint is a claim, the bytes are
    // evidence. Falling back to a hint let PNGs get stored as image/jpeg.
    const mimeType = (sniffImageMime(bytes) ?? fromUri ?? mimeTypeHint ?? '').toLowerCase();
    if (!ALLOWED_MIME.has(mimeType)) {
      console.warn(`[blobStore] unrecognised image data (${mimeType || 'unknown'}) — leaving inline`);
      return null;
    }

    const key = contentKey(bytes, mimeType);
    if (!b) {
      // Local store (dev): same content addressing; an existing file is the same bytes.
      const path = join(LOCAL_DIR!, key);
      const deduped = existsSync(path);
      if (!deduped) {
        mkdirSync(dirname(path), { recursive: true });
        const tmp = `${path}.${process.pid}.tmp`;
        writeFileSync(tmp, bytes, { mode: 0o600 });
        renameSync(tmp, path);
      }
      return { key, url: localUrl(key), bytes: bytes.length, deduped };
    }
    const file = b.file(key);

    // Content addressing means an existing object is byte-identical, so the
    // upload can be skipped entirely. This is the dedup, and it costs one
    // metadata call instead of re-uploading the payload.
    const [exists] = await file.exists();
    if (exists) {
      const existingUrl = await objectUrl(key);
      return existingUrl ? { key, url: existingUrl, bytes: bytes.length, deduped: true } : null;
    }

    await file.save(bytes, {
      contentType: mimeType,
      resumable: false,
      // Safe precisely because the key is a hash of these bytes.
      metadata: { cacheControl: 'public, max-age=31536000, immutable' },
    });

    const url = await objectUrl(key);
    return url ? { key, url, bytes: bytes.length, deduped: false } : null;
  } catch (err: any) {
    console.warn(`[blobStore] upload failed, keeping inline base64: ${err?.message ?? err}`);
    return null;
  }
}
