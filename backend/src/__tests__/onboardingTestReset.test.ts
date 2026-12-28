// Onboarding test accounts — verifies that the allowlist is the only thing
// that can trigger a wipe, that a reset actually blanks the state the
// cold-start gates read, that identity and tier survive it, and that a
// failing reset never costs the tester their sign-in.

import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// featureFlags reads env at module load, so this must run before the static
// imports below evaluate.
vi.hoisted(() => {
  process.env.ONBOARDING_TEST_ACCOUNTS = 'onboarding.test@axiomtraining.io, u-by-id';
});

const { prismaUser, models } = vi.hoisted(() => ({
  prismaUser: { update: vi.fn().mockResolvedValue({}) },
  models: {} as Record<string, { deleteMany: any }>,
}));

vi.mock('@prisma/client', () => {
  const PrismaClient = vi.fn(function (this: any) {
    this.user = prismaUser;
    // Every other model is created on first use.
    return new Proxy(this, {
      get: (t, p: string) => (p in t ? t[p] : (models[p] ??= { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) })),
    });
  });
  return { PrismaClient };
});

const { isOnboardingTestAccount } = await import('../services/featureFlags.js');
const { resetOnboardingTestAccount, WIPED_MODELS, KEPT_MODELS, NEW_USER_STATE, KEPT_USER_COLUMNS } = await import('../services/onboardingTestReset.js');

beforeEach(() => {
  vi.clearAllMocks();
  prismaUser.update.mockResolvedValue({});
});

describe('isOnboardingTestAccount', () => {
  it('matches an allowlisted email, case-insensitively', () => {
    expect(isOnboardingTestAccount('any-id', 'onboarding.test@axiomtraining.io')).toBe(true);
    expect(isOnboardingTestAccount('any-id', 'Onboarding.Test@AxiomTraining.io')).toBe(true);
  });

  it('matches an allowlisted user id', () => {
    expect(isOnboardingTestAccount('u-by-id', null)).toBe(true);
  });

  it('is false for everyone else', () => {
    expect(isOnboardingTestAccount('someone-else', 'real.user@example.com')).toBe(false);
    expect(isOnboardingTestAccount('someone-else', null)).toBe(false);
  });

  // The whole point of having no global switch: there must be no env value
  // that turns "wipe this account on login" on for the whole user base.
  it('has no global on-switch', () => {
    process.env.ONBOARDING_TEST_ACCOUNTS_ENABLED = '1';
    expect(isOnboardingTestAccount('someone-else', 'real.user@example.com')).toBe(false);
    delete process.env.ONBOARDING_TEST_ACCOUNTS_ENABLED;
  });
});

describe('resetOnboardingTestAccount', () => {
  it('does nothing at all for a non-allowlisted user', async () => {
    const reset = await resetOnboardingTestAccount('someone-else', 'real.user@example.com');
    expect(reset).toBe(false);
    expect(prismaUser.update).not.toHaveBeenCalled();
    for (const m of Object.values(models)) expect(m.deleteMany).not.toHaveBeenCalled();
  });

  it('blanks the columns the cold-start gates read', async () => {
    const reset = await resetOnboardingTestAccount('u-1', 'onboarding.test@axiomtraining.io');
    expect(reset).toBe(true);
    const data = prismaUser.update.mock.calls[0][0].data;
    expect(data.coachOnboardingDone).toBe(false);
    expect(data.coachProfile).toBeNull();
    expect(data.savedProgram).toBeNull();
    expect(data.draftProgram).toBeNull();
    expect(data.programStartDate).toBeNull();
    expect(data.coachThreadId).toBeNull();
  });

  it('clears the per-day quotas so the test account cannot rate-limit itself out', async () => {
    await resetOnboardingTestAccount('u-1', 'onboarding.test@axiomtraining.io');
    const data = prismaUser.update.mock.calls[0][0].data;
    expect(data.dailyAnalysisCount).toBe(0);
    expect(data.dailyPhotoScanCount).toBe(0);
    expect(data.agentTurnsCount).toBe(0);
  });

  // Identity must survive or the account stops being signable-in, which would
  // make it a one-shot account rather than a reusable one.
  it('never touches identity or tier', async () => {
    await resetOnboardingTestAccount('u-1', 'onboarding.test@axiomtraining.io');
    const data = prismaUser.update.mock.calls[0][0].data;
    for (const field of KEPT_USER_COLUMNS) {
      expect(data).not.toHaveProperty(field);
    }
  });

  it('wipes every table the account has data in', async () => {
    await resetOnboardingTestAccount('u-1', 'onboarding.test@axiomtraining.io');
    for (const m of WIPED_MODELS) {
      expect(models[m].deleteMany, m).toHaveBeenCalledWith({ where: { userId: 'u-1' } });
    }
    expect(models.friendship.deleteMany).toHaveBeenCalledWith({
      where: { OR: [{ requesterId: 'u-1' }, { addresseeId: 'u-1' }] },
    });
  });

  // An empty or userId-less filter would delete other people's rows.
  it('scopes every delete to the test account', async () => {
    await resetOnboardingTestAccount('u-1', 'onboarding.test@axiomtraining.io');
    for (const [name, m] of Object.entries(models)) {
      for (const [{ where }] of m.deleteMany.mock.calls) {
        const clauses = where.OR ?? [where];
        expect(clauses.length, name).toBeGreaterThan(0);
        for (const c of clauses) expect(Object.values(c), name).toEqual(['u-1']);
      }
    }
  });

  it('asks for consent again and counts as signed up now', async () => {
    const before = Date.now();
    await resetOnboardingTestAccount('u-1', 'onboarding.test@axiomtraining.io');
    const data = prismaUser.update.mock.calls[0][0].data;
    expect(data.acceptedTermsAt).toBeNull();
    expect(data.healthConsentAt).toBeNull();
    expect(data.createdAt.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('keeps wiping when one table fails, and reports it', async () => {
    await resetOnboardingTestAccount('u-1', 'onboarding.test@axiomtraining.io');
    vi.clearAllMocks();
    models.workoutLog.deleteMany.mockRejectedValueOnce(new Error('locked'));
    const reset = await resetOnboardingTestAccount('u-1', 'onboarding.test@axiomtraining.io');
    expect(reset).toBe(false);
    expect(models.userConsent.deleteMany).toHaveBeenCalled();
    expect(prismaUser.update).toHaveBeenCalled();
  });

  // A failed wipe must degrade to "stale test account", never to "locked out".
  it('swallows a DB failure and reports no reset', async () => {
    prismaUser.update.mockRejectedValueOnce(new Error('db down'));
    await expect(
      resetOnboardingTestAccount('u-1', 'onboarding.test@axiomtraining.io'),
    ).resolves.toBe(false);
  });
});

// New features add tables and columns; without this the reset silently goes
// stale and the "new" account starts carrying old data again.
describe('reset covers the schema', () => {
  const schema = readFileSync(new URL('../../prisma/schema.prisma', import.meta.url), 'utf8');
  const blocks = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].map(([, name, body]) => ({ name, body }));

  it('every table with a userId is wiped or deliberately kept', () => {
    const withUserId = blocks
      .filter((b) => /^\s+userId\s/m.test(b.body))
      .map((b) => b.name[0].toLowerCase() + b.name.slice(1));
    expect(withUserId.length).toBeGreaterThan(30);
    expect([...WIPED_MODELS, ...Object.keys(KEPT_MODELS)].sort()).toEqual(withUserId.sort());
  });

  it('every User column is reset or deliberately kept', () => {
    const user = blocks.find((b) => b.name === 'User')!;
    const columns = [...user.body.matchAll(/^\s+(\w+)\s+(?:String|Int|Float|Boolean|DateTime|BigInt)\b/gm)].map((m) => m[1]);
    expect([...Object.keys(NEW_USER_STATE), 'createdAt', ...KEPT_USER_COLUMNS].sort()).toEqual(columns.sort());
  });
});
