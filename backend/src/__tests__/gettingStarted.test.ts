// Getting-started checklist: pure rules + the GET route.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const user = { findUnique: vi.fn(async (_a?: any): Promise<any> => null) };
const mealEntry = { count: vi.fn(async (_a?: any) => 0) };
const workoutLog = { count: vi.fn(async (_a?: any) => 0) };
const agentMessage = { count: vi.fn(async (_a?: any) => 0) };
vi.mock('@prisma/client', () => ({ PrismaClient: vi.fn(function (this: any) { this.user = user; this.mealEntry = mealEntry; this.workoutLog = workoutLog; this.agentMessage = agentMessage; }) }));
let testAccount = false;
vi.mock('../services/featureFlags.js', () => ({ isOnboardingTestAccount: () => testAccount }));
vi.mock('../middleware/requireAuth.js', () => ({ requireAuth: (req: any, _res: any, next: any) => { req.user = { id: 'u1', email: 'a@b.co', tier: 'free' }; next(); } }));

const { gettingStarted, choseFreestyle, GETTING_STARTED_DAYS } = await import('../services/gettingStarted.js');
const { default: router } = await import('../routes/gettingStarted.js');
const app = express();
app.use('/api', router);

const NOW = Date.parse('2026-12-14T12:00:00Z');
const base = { createdAt: new Date(NOW - 2 * 86_400_000), hasProgram: false, choseFreestyle: false, meals: 0, workouts: 0, coachMessages: 0, hasPushToken: false };

describe('gettingStarted (pure)', () => {
  it('a brand-new user sees all five steps open', () => {
    const g = gettingStarted(base, NOW);
    expect(g.show).toBe(true);
    expect(g.of).toBe(5);
    expect(g.done).toBe(0);
    expect(g.steps.map((s) => s.key)).toEqual(['plan', 'meal', 'workout', 'coach', 'notify']);
  });

  it('marks steps done from real data, and freestyle counts as set up', () => {
    const g = gettingStarted({ ...base, choseFreestyle: true, meals: 2, coachMessages: 1 }, NOW);
    expect(g.done).toBe(3);
    expect(g.steps.find((s) => s.key === 'plan')!.done).toBe(true);
    expect(g.steps.find((s) => s.key === 'workout')!.done).toBe(false);
  });

  it('hides once everything is done', () => {
    const g = gettingStarted({ ...base, hasProgram: true, meals: 1, workouts: 1, coachMessages: 1, hasPushToken: true }, NOW);
    expect(g.done).toBe(5);
    expect(g.show).toBe(false);
  });

  it('hides after the window, and when the signup date is unknown', () => {
    expect(gettingStarted({ ...base, createdAt: new Date(NOW - (GETTING_STARTED_DAYS + 1) * 86_400_000) }, NOW).show).toBe(false);
    expect(gettingStarted({ ...base, createdAt: null }, NOW).show).toBe(false);
  });

  it('reads the freestyle choice from the saved profile, tolerating junk', () => {
    expect(choseFreestyle(JSON.stringify({ onboardingV3: { trainMode: 'freestyle' } }))).toBe(true);
    expect(choseFreestyle({ onboardingV3: { trainMode: 'plan' } })).toBe(false);
    expect(choseFreestyle('not json')).toBe(false);
    expect(choseFreestyle(null)).toBe(false);
  });
});

describe('GET /getting-started', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('counts only this user’s rows and only their own messages', async () => {
    user.findUnique.mockResolvedValueOnce({ createdAt: new Date(), savedProgram: '{"x":1}', coachProfile: null, expoPushToken: null });
    mealEntry.count.mockResolvedValueOnce(3);
    const r = await request(app).get('/api/getting-started');
    expect(r.status).toBe(200);
    expect(r.body.show).toBe(true);
    expect(r.body.done).toBe(2);
    expect((mealEntry.count.mock.calls[0] as any)[0]).toEqual({ where: { userId: 'u1' } });
    expect((agentMessage.count.mock.calls[0] as any)[0]).toEqual({ where: { userId: 'u1', role: 'user' } });
  });

  it('treats the onboarding test account as just signed up', async () => {
    const old = new Date('2026-09-20T00:00:00Z');
    user.findUnique.mockResolvedValueOnce({ createdAt: old, savedProgram: null, coachProfile: null, expoPushToken: null });
    expect((await request(app).get('/api/getting-started')).body.show).toBe(false);
    testAccount = true;
    user.findUnique.mockResolvedValueOnce({ createdAt: old, savedProgram: null, coachProfile: null, expoPushToken: null });
    expect((await request(app).get('/api/getting-started')).body.show).toBe(true);
    testAccount = false;
  });

  it('404s for a missing user', async () => {
    user.findUnique.mockResolvedValueOnce(null);
    const r = await request(app).get('/api/getting-started');
    expect(r.status).toBe(404);
  });
});
