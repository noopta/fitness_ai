// Dev's local image store (MEDIA_LOCAL_DIR): chat photos and post images work
// on dev without ever touching prod's bucket. Off in prod and when a bucket is set.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';

// A real 1×1 PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('localMediaDir', () => {
  it('is on only for a non-production env with no bucket', async () => {
    const { localMediaDir } = await import('../services/blobStore.js');
    expect(localMediaDir({ MEDIA_LOCAL_DIR: '/x/media', APP_ENV: 'development' } as any)).toBe('/x/media');
    expect(localMediaDir({ MEDIA_LOCAL_DIR: '/x/media', APP_ENV: 'production' } as any)).toBeNull();
    expect(localMediaDir({ MEDIA_LOCAL_DIR: '/x/media', NODE_ENV: 'production' } as any)).toBeNull();
    expect(localMediaDir({ MEDIA_LOCAL_DIR: '/x/media', APP_ENV: 'development', GCP_MEDIA_BUCKET: 'b' } as any)).toBeNull();
    expect(localMediaDir({ APP_ENV: 'development' } as any)).toBeNull();
  });
});

describe('local media store', () => {
  let dir: string;
  let m: typeof import('../services/blobStore.js');
  const saved = { ...process.env };
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'local-media-'));
    Object.assign(process.env, { MEDIA_LOCAL_DIR: dir, APP_ENV: 'development', GCP_MEDIA_BUCKET: '', PUBLIC_API_URL: 'https://api.example.test/dev', MEDIA_KEY_SECRET: 'test-secret' });
    vi.resetModules();
    m = await import('../services/blobStore.js');
  });
  afterAll(() => { process.env = saved; rmSync(dir, { recursive: true, force: true }); vi.resetModules(); });

  it('stores an image on disk, private to the service, and dedupes by content', async () => {
    expect(m.blobStoreEnabled()).toBe(true);
    const a = await m.putImageBase64(PNG);
    expect(a?.key).toMatch(m.IMAGE_KEY_RE);
    expect(a?.deduped).toBe(false);
    const path = join(dir, a!.key);
    expect(readFileSync(path).toString('base64')).toBe(PNG);
    expect(statSync(path).mode & 0o077).toBe(0);
    expect((await m.putImageBase64(`data:image/png;base64,${PNG}`))?.deduped).toBe(true);
  });

  it('refuses what is not an image', async () => {
    expect(await m.putImageBase64(Buffer.from('hello, not an image at all').toString('base64'))).toBeNull();
  });

  it('hands out a signed, expiring link under the dev API', async () => {
    const a = (await m.putImageBase64(PNG))!;
    const u = new URL(a.url);
    expect(`${u.origin}${u.pathname}`).toBe(`https://api.example.test/dev/api/media/local/${a.key}`);
    const exp = u.searchParams.get('exp'); const sig = u.searchParams.get('sig');
    expect(m.localMediaFile(a.key, exp, sig)?.mimeType).toBe('image/png');
    expect(await m.objectUrl(a.key)).toBe(a.url);
    // Tampered, expired, or another key: nothing.
    expect(m.localMediaFile(a.key, exp, '0'.repeat(32))).toBeNull();
    expect(m.localMediaFile(a.key, String(Number(exp) + 1), sig)).toBeNull();
    expect(m.localMediaFile(a.key, exp, sig, Number(exp) + 1)).toBeNull();
    expect(m.localMediaFile('../../etc/passwd', exp, sig)).toBeNull();
  });

  it('serves the file through the route, and 404s a bad link', async () => {
    const a = (await m.putImageBase64(PNG))!;
    const { default: routes } = await import('../routes/localMedia.js');
    const app = express().use('/api', routes);
    const u = new URL(a.url);
    const ok = await request(app).get(`/api/media/local/${a.key}${u.search}`);
    expect(ok.status).toBe(200);
    expect(ok.headers['content-type']).toBe('image/png');
    expect(Buffer.from(ok.body).toString('base64')).toBe(PNG);
    expect((await request(app).get(`/api/media/local/${a.key}?exp=${u.searchParams.get('exp')}&sig=${'0'.repeat(32)}`)).status).toBe(404);
    expect((await request(app).get(`/api/media/local/img/00/../../secret.png${u.search}`)).status).toBe(404);
  });
});
