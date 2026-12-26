// Onboarding v3 (Halo): pure intake mapping + the two routes.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const user = { findUnique: vi.fn(async (_a?: any): Promise<any> => ({ acceptedTermsAt: null })), update: vi.fn(async (_a?: any): Promise<any> => ({})) };
const nutritionPlan = { findFirst: vi.fn(async (_a?: any): Promise<any> => null), create: vi.fn(async (_a?: any): Promise<any> => ({})), update: vi.fn(async (_a?: any): Promise<any> => ({})) };
vi.mock('@prisma/client', () => ({ PrismaClient: vi.fn(function (this: any) { this.user = user; this.nutritionPlan = nutritionPlan; }) }));
vi.mock('../services/nutritionShared.js', () => ({ nutritionProfileCacheKey: (id: string) => `nutrition_profile:${id}` }));
vi.mock('../middleware/requireAuth.js', () => ({ requireAuth: (req: any, _res: any, next: any) => { req.user = { id: 'u1', email: 'a@b.co', tier: 'free' }; next(); } }));
vi.mock('../middleware/rateLimiter.js', () => ({ aiLimiter: (_req: any, _res: any, next: any) => next() }));
vi.mock('../services/cacheService.js', () => ({ cacheClearByPrefix: vi.fn(), cacheDelete: vi.fn(), cacheMarkStale: vi.fn() }));
vi.mock('../services/productEvents.js', () => ({ track: vi.fn() }));
const gen = vi.fn(async () => ({ phases: [{ name: 'Base', durationWeeks: 4 }, { name: 'Build', durationWeeks: 8 }], sources: [{ title: 's' }] }));
vi.mock('../routes/coach.js', () => ({ generateProgramForUser: gen }));
const writeTargets = vi.fn(async () => ({}));
vi.mock('../routes/nutritionTargets.js', () => ({ writeTargets }));
let flagOn = true;
vi.mock('../services/featureFlags.js', () => ({ onboardingV3AvailableFor: () => flagOn }));

const svc = await import('../services/onboardingV3.js');
const { default: router } = await import('../routes/onboardingV3.js');
const app = express();
app.use(express.json());
app.use('/api', router);

const intake = {
  goal: 'lose_fat', experience: 'under1', sex: 'female', ageYears: 29, heightCm: 168, weightKg: 72,
  daysPerWeek: 3, sessionMinutes: 45, equipment: 'full_gym', injuries: ['Lower back'], injurySeverity: 'mild',
} as const;

beforeEach(() => { flagOn = true; user.update.mockClear(); user.findUnique.mockClear(); gen.mockClear(); writeTargets.mockClear(); for (const f of Object.values(nutritionPlan)) f.mockClear(); });

describe('onboardingV3 service', () => {
  it('maps the intake onto the v2 answer shape', () => {
    const a = svc.answersFor(svc.intakeSchema.parse(intake));
    expect(a).toMatchObject({ days: '3 days', age: 'Under a year', equipment: 'Full gym', bw: '72 kg' });
    expect(a.hurt).toContain('Lower back (mild)');
  });
  it('says No when nothing hurts', () => {
    expect(svc.answersFor(svc.intakeSchema.parse({ ...intake, injuries: [] })).hurt).toBe('No');
  });
  it('builds a deficit for fat loss and a surplus for muscle', () => {
    const lose = svc.targetsFor(svc.intakeSchema.parse(intake)).macros.calories;
    const gain = svc.targetsFor(svc.intakeSchema.parse({ ...intake, goal: 'build_muscle' })).macros.calories;
    expect(gain).toBeGreaterThan(lose);
  });
  it('returns only micronutrients to meet, with female iron', () => {
    const { micros } = svc.targetsFor(svc.intakeSchema.parse(intake));
    expect(micros.find((m) => m.key === 'ironMg')?.target).toBe(18);
    expect(micros.some((m) => m.key === 'sodiumMg')).toBe(false);
  });
  it('names the micronutrients that matter for the goal, with why and foods', () => {
    const { focus } = svc.targetsFor(svc.intakeSchema.parse(intake));
    expect(focus.length).toBeGreaterThanOrEqual(4);
    expect(focus[0]).toMatchObject({ key: 'fiberG', why: expect.stringMatching(/fewer calories/) });
  });
  it('traces every reason to the intake', () => {
    const r = svc.whyThisPlan(svc.intakeSchema.parse(intake), { lastLift: { name: 'Squat', e1rmKg: 80 }, phases: [{ name: 'Base' }, { name: 'Build' }] });
    expect(r.join(' ')).toMatch(/full-body/);
    expect(r.join(' ')).toMatch(/lower back/);
    expect(r.join(' ')).toMatch(/Squat .*80 kg/);
    expect(r.join(' ')).toMatch(/2 phases/);
  });
  it('e1rm: Epley, capped at 10 reps', () => {
    expect(svc.e1rm(100, 1)).toBe(100);
    expect(svc.e1rm(100, 5)).toBe(116.7);
    expect(svc.e1rm(100, 20)).toBe(svc.e1rm(100, 10));
    expect(svc.e1rm(0, 5)).toBe(0);
  });
});

describe('POST /onboarding/v3/targets', () => {
  it('returns targets without saving', async () => {
    const r = await request(app).post('/api/onboarding/v3/targets').send({ intake });
    expect(r.status).toBe(200);
    expect(r.body.macros.calories).toBeGreaterThan(1000);
    expect(user.update).not.toHaveBeenCalled();
  });
  it('403s when the flag is off', async () => {
    flagOn = false;
    expect((await request(app).post('/api/onboarding/v3/targets').send({ intake })).status).toBe(403);
  });
  it('400s on a bad intake', async () => {
    expect((await request(app).post('/api/onboarding/v3/targets').send({ intake: { ...intake, ageYears: 5 } })).status).toBe(400);
  });
});

describe('POST /onboarding/v3/complete', () => {
  it('plan + plan: saves the profile, builds the program, writes targets, stamps Terms', async () => {
    const r = await request(app).post('/api/onboarding/v3/complete').send({ intake, trainMode: 'plan', dietMode: 'plan', lastLift: { name: 'Squat', weightKg: 60, reps: 5 } });
    expect(r.status).toBe(200);
    expect(r.body.programReady).toBe(true);
    expect(r.body.phases).toHaveLength(2);
    expect(r.body.totalWeeks).toBe(12);
    const data: any = (user.update.mock.calls[0] as any)[0].data;
    expect(data.coachOnboardingDone).toBe(true);
    expect(data.heightCm).toBe(168);
    expect(data.acceptedTermsAt).toBeInstanceOf(Date);
    expect(JSON.parse(data.coachProfile).onboardingV3).toMatchObject({ trainMode: 'plan', dietMode: 'plan' });
    expect(JSON.parse(data.coachProfile).gender).toBe('female');
    expect(gen).toHaveBeenCalledWith('u1', expect.objectContaining({ daysPerWeek: 3, save: true, gender: 'female' }));
    expect(writeTargets).toHaveBeenCalledTimes(1);
  });
  it('freestyle + log: no program, no targets', async () => {
    const r = await request(app).post('/api/onboarding/v3/complete').send({ intake, trainMode: 'freestyle', dietMode: 'log' });
    expect(r.status).toBe(200);
    expect(r.body.programReady).toBe(false);
    expect(gen).not.toHaveBeenCalled();
    expect(writeTargets).not.toHaveBeenCalled();
  });
  it('a failed build still saves the profile and answers 200', async () => {
    gen.mockRejectedValueOnce(new Error('model down'));
    const r = await request(app).post('/api/onboarding/v3/complete').send({ intake, trainMode: 'plan', dietMode: 'log' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ programReady: false, programError: 'failed' });
    expect(user.update).toHaveBeenCalled();
  });
  it('keeps an existing Terms acceptance', async () => {
    user.findUnique.mockResolvedValueOnce({ acceptedTermsAt: new Date('2026-10-01') } as any);
    await request(app).post('/api/onboarding/v3/complete').send({ intake, trainMode: 'freestyle', dietMode: 'log' });
    expect('acceptedTermsAt' in (user.update.mock.calls[0] as any)[0].data).toBe(false);
  });
});

describe('complete: the micronutrient plan', () => {
  const complete = (over: any = {}) => request(app).post('/api/onboarding/v3/complete').send({ intake, trainMode: 'freestyle', dietMode: 'plan', ...over });
  it('saves a plan for the goal when they ask for one', async () => {
    expect((await complete()).status).toBe(200);
    const data = nutritionPlan.create.mock.calls[0][0].data;
    expect(data.userId).toBe('u1');
    const plan = JSON.parse(data.planJson);
    expect(plan).toMatchObject({ origin: 'onboarding', summary: expect.stringMatching(/losing fat/) });
    expect(plan.focusNutrients.length).toBeGreaterThanOrEqual(4);
    expect(JSON.parse(data.microTargetsJson).targets.find((t: any) => t.key === 'ironMg').target).toBe(18);
  });
  it('saves none when they only want to log', async () => {
    await complete({ dietMode: 'log' });
    expect(nutritionPlan.create).not.toHaveBeenCalled();
  });
  it('refreshes its own earlier plan, and never touches one they built or edited', async () => {
    nutritionPlan.findFirst.mockResolvedValueOnce({ id: 'p1', planJson: JSON.stringify({ origin: 'onboarding' }) });
    await complete();
    expect(nutritionPlan.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p1' } }));
    nutritionPlan.update.mockClear();
    for (const prev of [{ summary: 'gut plan' }, { origin: 'onboarding', startedAt: '2026-12-01' }]) {
      nutritionPlan.findFirst.mockResolvedValueOnce({ id: 'p1', planJson: JSON.stringify(prev) });
      await complete();
    }
    expect(nutritionPlan.update).not.toHaveBeenCalled();
    expect(nutritionPlan.create).not.toHaveBeenCalled();
  });
  it('a failed save never blocks onboarding', async () => {
    nutritionPlan.findFirst.mockRejectedValueOnce(new Error('db'));
    const r = await complete();
    expect(r.status).toBe(200);
    expect(r.body.targetsSaved).toBe(true);
  });
});

describe('complete: city and gym', () => {
  const complete = (over: any = {}) => request(app).post('/api/onboarding/v3/complete').send({ intake, trainMode: 'freestyle', dietMode: 'log', ...over });
  const saved = () => JSON.parse(user.update.mock.calls[0][0].data.coachProfile).homeBase;
  it('saves them', async () => {
    await complete({ homeBase: { city: ' Toronto ', gymName: 'GoodLife' } });
    expect(saved()).toMatchObject({ city: 'Toronto', gymName: 'GoodLife' });
  });
  it('skipped keeps what was there; nothing there saves nothing', async () => {
    user.findUnique.mockResolvedValueOnce({ acceptedTermsAt: null, coachProfile: JSON.stringify({ homeBase: { city: 'Ottawa' } }) });
    await complete();
    expect(saved()).toMatchObject({ city: 'Ottawa' });
    user.update.mockClear();
    await complete();
    expect(saved()).toBeUndefined();
  });
  it('running it again keeps what they switched off in Privacy', async () => {
    user.findUnique.mockResolvedValueOnce({ acceptedTermsAt: new Date(), coachProfile: JSON.stringify({ consent: { research: false } }) });
    await request(app).post('/api/onboarding/v3/complete').send({ intake, trainMode: 'freestyle', dietMode: 'log' });
    expect(JSON.parse(user.update.mock.calls[0][0].data.coachProfile).consent).toEqual({ research: false });
  });
  it('refuses oversized answers', async () => {
    expect((await complete({ homeBase: { city: 'x'.repeat(500) } })).status).toBe(400);
  });
});

describe('onboardingV3Pending', () => {
  const now = Date.parse('2026-12-13T12:00:00Z');
  it('new, not onboarded, flag on → yes', () => {
    expect(svc.onboardingV3Pending(true, { coachOnboardingDone: false, createdAt: '2026-12-12T00:00:00Z' }, now)).toBe(true);
  });
  it('flag off, onboarded, old account or no date → no', () => {
    expect(svc.onboardingV3Pending(false, { coachOnboardingDone: false, createdAt: '2026-12-12T00:00:00Z' }, now)).toBe(false);
    expect(svc.onboardingV3Pending(true, { coachOnboardingDone: true, createdAt: '2026-12-12T00:00:00Z' }, now)).toBe(false);
    expect(svc.onboardingV3Pending(true, { coachOnboardingDone: false, createdAt: '2026-10-01T00:00:00Z' }, now)).toBe(false);
    expect(svc.onboardingV3Pending(true, { coachOnboardingDone: false, createdAt: null }, now)).toBe(false);
  });
});
