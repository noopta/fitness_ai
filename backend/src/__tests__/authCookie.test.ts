// The session cookie: prod keeps its name and defaults; dev gets its own, so a
// dev login on the shared host can't touch prod's session (review of trail #2).
import { describe, it, expect } from 'vitest';
import { authCookieName, authCookieOptions, authCookieBase, cookieSecure } from '../config/authCookie.js';
// @ts-expect-error — plain .mjs build script, no type declarations
import { devOverrides } from '../../scripts/env/policy.mjs';

describe('auth cookie config', () => {
  it('prod defaults are unchanged: liftoff_jwt, path /, Secure + SameSite=None', () => {
    const env = { NODE_ENV: 'production' } as NodeJS.ProcessEnv;
    expect(authCookieName(env)).toBe('liftoff_jwt');
    expect(authCookieOptions(env)).toMatchObject({ httpOnly: true, secure: true, sameSite: 'none', path: '/', maxAge: 30 * 24 * 3600 * 1000 });
  });
  it('local development without config stays Lax and not Secure', () => {
    expect(authCookieBase({ NODE_ENV: 'development' } as NodeJS.ProcessEnv)).toMatchObject({ secure: false, sameSite: 'lax' });
  });
  it('COOKIE_SECURE overrides NODE_ENV either way', () => {
    expect(cookieSecure({ NODE_ENV: 'development', COOKIE_SECURE: '1' } as NodeJS.ProcessEnv)).toBe(true);
    expect(cookieSecure({ NODE_ENV: 'production', COOKIE_SECURE: 'false' } as NodeJS.ProcessEnv)).toBe(false);
  });
  it('the dev env gets its own cookie, scoped to /dev, Secure + SameSite=None, and no media bucket', () => {
    const env = { NODE_ENV: 'development', ...devOverrides() } as NodeJS.ProcessEnv;
    expect(authCookieName(env)).toBe('liftoff_jwt_dev');
    expect(authCookieBase(env)).toMatchObject({ path: '/dev', secure: true, sameSite: 'none' });
    expect(env.GCP_MEDIA_BUCKET).toBe('');
  });
  it('the routes read and clear the configured name, never a hard-coded one', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['src/routes/auth.ts', 'src/middleware/requireAuth.ts']) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/'liftoff_jwt'/);
    }
  });
});
