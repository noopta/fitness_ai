// backend/.env.example stays in step with the code, and the dev env file
// built from prod's never carries a payment, messaging or signing secret.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-expect-error — plain .mjs build scripts, no type declarations
import { envNames } from '../../scripts/env/names.mjs';
// @ts-expect-error — plain .mjs build scripts, no type declarations
import { renderExample } from '../../scripts/env/gen-example.mjs';
// @ts-expect-error — plain .mjs build scripts, no type declarations
import { buildDevEnv, parseEnv, renderEnv } from '../../scripts/env/make-dev-env.mjs';
// @ts-expect-error — plain .mjs build scripts, no type declarations
import { policyFor } from '../../scripts/env/policy.mjs';

const src = fileURLToPath(new URL('..', import.meta.url));
const example = fileURLToPath(new URL('../../.env.example', import.meta.url));

describe('.env.example', () => {
  it('documents every variable the code reads (re-run scripts/env/gen-example.mjs if this fails)', () => {
    expect(readFileSync(example, 'utf8')).toBe(renderExample(envNames(src)));
  });
  it('finds both process.env.X and process.env["X"] reads', () => {
    const names: string[] = envNames(src);
    expect(names).toContain('JWT_SECRET');
    expect(names).toContain('DATABASE_URL');
    expect(names).not.toContain('VITEST');
  });
});

describe('dev env from prod env', () => {
  const prod = {
    NODE_ENV: 'production', DATABASE_URL: 'file:./prisma/dev.db', PORT: '3051',
    JWT_SECRET: 'prod-jwt-secret-value-0123456789abcdef', MEDIA_KEY_SECRET: 'prod-media-key',
    STRIPE_SECRET_KEY: 'sk_live_prodvalue', TWILIO_AUTH_TOKEN: 'twilio-prod', SENDGRID_API_KEY: 'SG.prod',
    TELEGRAM_BOT_TOKEN: 'tg-prod', SOME_NEW_WEBHOOK_SECRET: 'unknown-secret',
    OPENAI_API_KEY: 'sk-openai', AGENT_MODEL: 'claude-x', UI_V2_ENABLED: '1',
  };
  let n = 0;
  const { env, summary } = buildDevEnv(prod, {}, () => `fresh-${++n}`);

  it('points at its own database and port, with jobs and messaging off', () => {
    expect(env).toMatchObject({ APP_ENV: 'development', NODE_ENV: 'development', DATABASE_URL: 'file:./dev-sandbox.db', PORT: '3052', BACKGROUND_JOBS: 'off', OUTBOUND_MESSAGING: 'off', HOST: '127.0.0.1' });
    // Prod's admins never carry over: their addresses don't exist in the scrubbed copy (audit run-1, C).
    // No admins on the public dev API, not even the shared dev login.
    expect(env.ADMIN_EMAILS).toBe('');
  });
  it('blanks anything that pays or messages as us, including unknown *_SECRET names', () => {
    for (const k of ['STRIPE_SECRET_KEY', 'TWILIO_AUTH_TOKEN', 'SENDGRID_API_KEY', 'TELEGRAM_BOT_TOKEN', 'SOME_NEW_WEBHOOK_SECRET']) expect(env[k]).toBe('');
    expect(policyFor('ANOTHER_PRIVATE_KEY')).toBe('blank');
  });
  it('gives every signing key a fresh value, never prod’s', () => {
    expect(env.JWT_SECRET).toMatch(/^fresh-/);
    expect(env.MEDIA_KEY_SECRET).toMatch(/^fresh-/);
    expect(env.PT_LINK_SECRET).toMatch(/^fresh-/); // absent in prod, still generated
    expect(env.PROD_JWT_SECRET_FINGERPRINT).toMatch(/^[0-9a-f]{8}$/);
  });
  it('copies models, flags and read-only API keys', () => {
    expect(env).toMatchObject({ OPENAI_API_KEY: 'sk-openai', AGENT_MODEL: 'claude-x', UI_V2_ENABLED: '1' });
  });
  it('no blanked or regenerated prod value appears anywhere in the file', () => {
    const text = renderEnv(env);
    for (const v of ['prod-jwt-secret-value', 'prod-media-key', 'sk_live_prodvalue', 'twilio-prod', 'SG.prod', 'tg-prod', 'unknown-secret']) expect(text).not.toContain(v);
    expect(Object.values(summary)).not.toContain(undefined);
  });
  it('round-trips through the parser, quotes included', () => {
    const parsed = parseEnv(renderEnv({ A: 'plain', B: 'has space', C: 'x#y' }) + "\nD='single'\n# comment\nbad line\n");
    expect(parsed).toEqual({ A: 'plain', B: 'has space', C: 'x#y', D: 'single' });
  });
});
