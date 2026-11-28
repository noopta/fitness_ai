// Which environment this process is, and what it may do outside itself.
//
// Prod and dev run the same build from different env files
// (backend/.env on prod, backend/.env.development for the dev API). The
// switches below are what keep a dev copy of the data from paying
// affiliates, pushing to phones or emailing real people:
//
//   APP_ENV            production | development | test
//                      Default: production when NODE_ENV=production,
//                      test under vitest, else development.
//   BACKGROUND_JOBS    on | off — schedulers, sweeps, payouts, digests.
//   OUTBOUND_MESSAGING on | off — email and push leave the process.
//                      Off = logged, not sent.
//   Both default OFF in development, ON in production and test (tests mock
//   the network themselves, and keep their behaviour from before the switch).
//
// Read on every call (not cached) so tests and scripts can flip them.

import { z } from 'zod';

export type AppEnv = 'production' | 'development' | 'test';

const onOff = z.enum(['on', 'off', '1', '0', 'true', 'false']).transform((v) => v === 'on' || v === '1' || v === 'true');

export function appEnv(env: NodeJS.ProcessEnv = process.env): AppEnv {
  const explicit = env.APP_ENV?.trim().toLowerCase();
  if (explicit === 'production' || explicit === 'development' || explicit === 'test') return explicit;
  if (env.NODE_ENV === 'production') return 'production';
  if (env.VITEST || env.NODE_ENV === 'test') return 'test';
  return 'development';
}

function flag(name: string, env: NodeJS.ProcessEnv): boolean {
  const raw = env[name]?.trim().toLowerCase();
  if (raw) {
    const parsed = onOff.safeParse(raw);
    if (parsed.success) return parsed.data;
    console.warn(`[config] ${name}=${raw} is not on/off; using the ${appEnv(env)} default`);
  }
  return appEnv(env) !== 'development';
}

export const backgroundJobsEnabled = (env: NodeJS.ProcessEnv = process.env) => flag('BACKGROUND_JOBS', env);
export const outboundMessagingEnabled = (env: NodeJS.ProcessEnv = process.env) => flag('OUTBOUND_MESSAGING', env);

/**
 * Variables the server cannot run without, and ones whose absence silently
 * disables a feature. Values are never printed — only names.
 */
const REQUIRED = ['DATABASE_URL', 'JWT_SECRET'] as const;
const RECOMMENDED = ['FRONTEND_URL', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'] as const;

export interface EnvReport { appEnv: AppEnv; missing: string[]; weak: string[]; unset: string[] }

export function checkEnv(env: NodeJS.ProcessEnv = process.env): EnvReport {
  const missing = REQUIRED.filter((k) => !env[k]?.trim());
  const weak: string[] = [];
  if (env.JWT_SECRET && env.JWT_SECRET.length < 32) weak.push('JWT_SECRET (shorter than 32 characters)');
  // A dev process must never share prod's signing key: a dev token would log into prod.
  if (appEnv(env) !== 'production' && env.PROD_JWT_SECRET_FINGERPRINT && fingerprint(env.JWT_SECRET ?? '') === env.PROD_JWT_SECRET_FINGERPRINT) weak.push('JWT_SECRET (same as production)');
  const unset = RECOMMENDED.filter((k) => !env[k]?.trim());
  return { appEnv: appEnv(env), missing: [...missing], weak, unset: [...unset] };
}

/** Short, non-reversible tag of a secret, so two env files can be compared without exposing either. */
export function fingerprint(secret: string): string {
  // FNV-1a 32-bit: enough to tell "same" from "different", useless for recovering the value.
  let h = 0x811c9dc5;
  for (let i = 0; i < secret.length; i++) { h ^= secret.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

/** Startup check: exits on missing required variables, warns on the rest. */
export function assertEnv(env: NodeJS.ProcessEnv = process.env): EnvReport {
  const r = checkEnv(env);
  const tag = `[config] APP_ENV=${r.appEnv} jobs=${backgroundJobsEnabled(env) ? 'on' : 'off'} outbound=${outboundMessagingEnabled(env) ? 'on' : 'off'}`;
  console.log(tag);
  for (const w of r.weak) console.warn(`[config] weak: ${w}`);
  for (const u of r.unset) console.warn(`[config] unset (feature off): ${u}`);
  if (r.missing.length) {
    console.error(`[config] missing required env: ${r.missing.join(', ')} — see backend/.env.example`);
    if (r.appEnv !== 'test') process.exit(1);
  }
  return r;
}
