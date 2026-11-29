// APP_ENV / BACKGROUND_JOBS / OUTBOUND_MESSAGING (src/config/runtime.ts):
// the switches that keep a dev copy of prod data from paying or messaging
// anyone, and the startup env check.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { appEnv, backgroundJobsEnabled, outboundMessagingEnabled, checkEnv, assertEnv, fingerprint } from '../config/runtime.js';

const E = (o: Record<string, string | undefined>) => o as NodeJS.ProcessEnv;

describe('appEnv', () => {
  it('follows NODE_ENV=production (what prod sets today)', () => {
    expect(appEnv(E({ NODE_ENV: 'production' }))).toBe('production');
  });
  it('an explicit APP_ENV wins over NODE_ENV', () => {
    expect(appEnv(E({ NODE_ENV: 'production', APP_ENV: 'development' }))).toBe('development');
    expect(appEnv(E({ APP_ENV: ' Production ' }))).toBe('production');
  });
  it('is test under vitest, development otherwise', () => {
    expect(appEnv(E({ VITEST: 'true' }))).toBe('test');
    expect(appEnv(E({}))).toBe('development');
  });
  it('ignores an unknown APP_ENV', () => {
    expect(appEnv(E({ APP_ENV: 'staging', NODE_ENV: 'production' }))).toBe('production');
  });
});

describe('switch defaults', () => {
  it('production: jobs and messaging on', () => {
    const env = E({ NODE_ENV: 'production' });
    expect(backgroundJobsEnabled(env)).toBe(true);
    expect(outboundMessagingEnabled(env)).toBe(true);
  });
  it('development: both off — nothing scheduled, nothing sent', () => {
    const env = E({ APP_ENV: 'development' });
    expect(backgroundJobsEnabled(env)).toBe(false);
    expect(outboundMessagingEnabled(env)).toBe(false);
  });
  it('test: on, so existing tests keep their mocked sends', () => {
    expect(outboundMessagingEnabled(E({ VITEST: 'true' }))).toBe(true);
  });
  it('explicit values override the default either way', () => {
    expect(backgroundJobsEnabled(E({ APP_ENV: 'development', BACKGROUND_JOBS: 'on' }))).toBe(true);
    expect(outboundMessagingEnabled(E({ NODE_ENV: 'production', OUTBOUND_MESSAGING: 'off' }))).toBe(false);
    expect(outboundMessagingEnabled(E({ NODE_ENV: 'production', OUTBOUND_MESSAGING: '0' }))).toBe(false);
  });
  it('a garbled value falls back to the default and warns', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(backgroundJobsEnabled(E({ APP_ENV: 'development', BACKGROUND_JOBS: 'yes please' }))).toBe(false);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('checkEnv / assertEnv', () => {
  afterEach(() => vi.restoreAllMocks());
  const good = { DATABASE_URL: 'file:./x.db', JWT_SECRET: 'x'.repeat(40), FRONTEND_URL: 'https://a', OPENAI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k' };
  it('reports missing required names, never values', () => {
    const r = checkEnv(E({ JWT_SECRET: 'Zq9-tiny' }));
    expect(r.missing).toEqual(['DATABASE_URL']);
    expect(r.weak[0]).toMatch(/JWT_SECRET \(shorter/);
    expect(JSON.stringify(r)).not.toContain('Zq9-tiny');
  });
  it('flags a dev process that reuses the production signing key', () => {
    const r = checkEnv(E({ ...good, APP_ENV: 'development', PROD_JWT_SECRET_FINGERPRINT: fingerprint(good.JWT_SECRET) }));
    expect(r.weak).toContain('JWT_SECRET (same as production)');
    expect(checkEnv(E({ ...good, APP_ENV: 'development', PROD_JWT_SECRET_FINGERPRINT: fingerprint('other') })).weak).toEqual([]);
  });
  it('exits outside tests when something required is missing', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as any);
    assertEnv(E({ NODE_ENV: 'production' }));
    expect(exit).toHaveBeenCalledWith(1);
    exit.mockClear();
    assertEnv(E({ ...good, NODE_ENV: 'production' }));
    expect(exit).not.toHaveBeenCalled();
  });
  it('fingerprint is stable and short', () => {
    expect(fingerprint('abc')).toBe(fingerprint('abc'));
    expect(fingerprint('abc')).not.toBe(fingerprint('abd'));
    expect(fingerprint('a'.repeat(100))).toHaveLength(8);
  });
});

describe('outbound gate on real senders', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  it('push: development never calls Expo', async () => {
    vi.stubEnv('APP_ENV', 'development');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const { sendPushNotification } = await import('../services/notificationService.js');
    await sendPushNotification({ to: 'ExponentPushToken[x]', title: 'Hi', body: 'b' } as any);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('push: production still sends', async () => {
    vi.stubEnv('APP_ENV', 'production');
    const fetch = vi.fn(async () => ({ json: async () => ({ data: { status: 'ok' } }) }));
    vi.stubGlobal('fetch', fetch);
    const { sendPushNotification } = await import('../services/notificationService.js');
    await sendPushNotification({ to: 'ExponentPushToken[x]', title: 'Hi', body: 'b' } as any);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('email: development returns not-sent without a provider call', async () => {
    vi.stubEnv('APP_ENV', 'development');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { sendEmail } = await import('../services/mailService.js');
    const r = await sendEmail({ to: 'someone@example.com', subject: 'Your Axiom verification code: 482913', html: '<p>x</p>' });
    expect(r).toEqual({ sent: false, provider: null, reason: 'outbound messaging off' });
    // One-time codes ride in subjects: the log line must carry neither the subject nor the address (audit run-1).
    const logged = log.mock.calls.flat().join(' ');
    expect(logged).not.toContain('482913');
    expect(logged).not.toContain('someone@');
  });
});
