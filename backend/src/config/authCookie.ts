// The session cookie, one definition for every route that sets, reads or
// clears it. Prod keeps its historical name and defaults. The dev API runs on
// the same host (api.airthreads.ai/dev), so dev names its cookie differently
// and scopes it to /dev: a dev login can't overwrite prod's session, and nginx
// passes only the dev cookie to the dev API (docs/DEV_ENVIRONMENT.md).
//   AUTH_COOKIE_NAME  default liftoff_jwt
//   AUTH_COOKIE_PATH  default /
//   COOKIE_SECURE     1/true → Secure + SameSite=None (cross-site, https);
//                     default: on in production only
import type { CookieOptions } from 'express';

export function authCookieName(env: NodeJS.ProcessEnv = process.env): string {
  return env.AUTH_COOKIE_NAME || 'liftoff_jwt';
}

export function cookieSecure(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = env.COOKIE_SECURE;
  if (v !== undefined && v !== '') return v === '1' || v.toLowerCase() === 'true';
  return env.NODE_ENV === 'production';
}

/** Options without maxAge: for clearCookie, which must match path, sameSite and secure to remove it. */
export function authCookieBase(env: NodeJS.ProcessEnv = process.env): CookieOptions {
  const secure = cookieSecure(env);
  return { httpOnly: true, secure, sameSite: secure ? 'none' : 'lax', path: env.AUTH_COOKIE_PATH || '/' };
}

export const AUTH_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export function authCookieOptions(env: NodeJS.ProcessEnv = process.env): CookieOptions {
  return { ...authCookieBase(env), maxAge: AUTH_COOKIE_MAX_AGE_MS };
}
