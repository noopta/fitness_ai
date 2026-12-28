// v2 onboarding routes.
//   POST /coach/onboarding/gaps  { goal }            → ledger, sources, questions, prefilled, health, consent
//   POST /coach/onboarding/build { goal, answers, prefilled?, consent? } → phases, nutrition, program
//
// build() persists the intake exactly as the v1 form did (PUT /auth/profile
// fields + coachProfile JSON), then runs the existing generator by calling
// the same code path POST /coach/program uses, so a v2-built program is
// indistinguishable from a v1 one to every downstream feature.

import { CURRENT_TERMS_VERSION } from '../services/termsVersion.js';
import { Router } from 'express';
import { z } from 'zod';
import { PrismaClient } from '@prisma/client';
import { requireAuth } from '../middleware/requireAuth.js';
import { aiLimiter } from '../middleware/rateLimiter.js';
import { gapsForGoal, profileFromAnswers, phasesFromProgram, nutritionLine, goalKind } from '../services/onboardingV2.js';
import { carryOver } from '../services/homeBase.js';
import { cacheClearByPrefix } from '../services/cacheService.js';

const router = Router();
const prisma = new PrismaClient();

const gapsSchema = z.object({ goal: z.string().min(2).max(200) });
const buildSchema = z.object({
  goal: z.string().min(2).max(200),
  // Bounded (audit MEDIUM-4): these feed the program-generation prompt.
  answers: z.record(z.string().max(60), z.string().max(200)).refine((a) => Object.keys(a).length <= 60, 'Too many answers').default({}),
  prefilled: z.array(z.object({ key: z.string().max(60), label: z.string().max(120), value: z.string().max(300), source: z.string().max(60), field: z.string().max(60).optional() })).max(40).optional(),
  consent: z.record(z.string().max(40), z.boolean()).refine((c) => Object.keys(c).length <= 20, 'Too many consent keys').optional(),
});

router.post('/coach/onboarding/gaps', requireAuth, aiLimiter, async (req, res) => {
  try {
    const { goal } = gapsSchema.parse(req.body);
    const out = await gapsForGoal(req.user!.id, goal.trim());
    res.json(out);
  } catch (err: any) {
    if (err?.name === 'ZodError') return res.status(400).json({ error: 'Invalid request', details: err.errors });
    console.error('[onboarding/gaps]', err?.message ?? err);
    res.status(500).json({ error: 'Failed to read the goal' });
  }
});

router.post('/coach/onboarding/build', requireAuth, aiLimiter, async (req, res) => {
  try {
    const { goal, answers, prefilled, consent } = buildSchema.parse(req.body);
    const userId = req.user!.id;
    const { kind, daysPerWeek, durationWeeks, profileUpdate } = profileFromAnswers(goal.trim(), answers, prefilled ?? []);
    // The intake replaces the profile blob; a city and gym already on file stay.
    const prior = await prisma.user.findUnique({ where: { id: userId }, select: { acceptedTermsAt: true, coachProfile: true } });
    const profileJson = carryOver(profileUpdate.coachProfile, prior?.coachProfile);
    // A red-flag route to a clinician means no program yet: persist the intake, return paused.
    if (answers.redFlagRoute === 'clinician') {
      await prisma.user.update({ where: { id: userId }, data: { ...profileUpdate, coachProfile: profileJson, coachOnboardingDone: false } });
      return res.json({ paused: true, reason: 'clinician' });
    }
    // "Agree and build" is the Terms clickwrap (onboarding.tsx): record it here,
    // server-side, so it counts on every app version — a fresh install's first
    // launch runs the store bundle, which predates the consent sheet (20 Oct
    // 2026: new sign-ups had no acceptance on file). Health-data consent is not
    // inferred: those toggles start on, so the consent sheet still asks for it.
    if (!prior?.acceptedTermsAt) await prisma.user.update({ where: { id: userId }, data: { acceptedTermsAt: new Date(), termsVersion: CURRENT_TERMS_VERSION } });
    await prisma.user.update({ where: { id: userId }, data: { ...profileUpdate, coachProfile: consent ? JSON.stringify({ ...JSON.parse(profileJson), consent }) : profileJson } });
    cacheClearByPrefix(`today:${userId}:`);
    cacheClearByPrefix(`schedule:${userId}:`);
    cacheClearByPrefix(`brief:${userId}:`);

    // Generate through the existing program route's handler by an internal
    // request, so tier checks, RAG, reveal sources and caching all apply.
    const { generateProgramForUser } = await import('./coach.js');
    // Credits: the first build (no saved program) is free; rebuilding through onboarding again costs program_rebuild.
    const { programRebuildCheck, creditsPayForRebuild } = await import('../services/credits/program.js');
    const { chargeCredits } = await import('../services/credits/ledger.js');
    const { check: credits, user: creditUser } = await programRebuildCheck(userId);
    if (credits.kind === 'insufficient') return res.status(402).json(credits.body);
    const gentle = answers.redFlagRoute === 'gentle';
    const result: any = await generateProgramForUser(userId, {
      creditsPaid: creditsPayForRebuild(credits),
      goal: gentle ? `${goal} — gentle plan while a clinician clears the red flag` : goal,
      daysPerWeek: gentle ? Math.min(3, daysPerWeek) : daysPerWeek,
      durationWeeks,
      tier: req.user!.tier,
      save: true,
    });
    const program = result;
    res.json({
      paused: false,
      kind,
      phases: phasesFromProgram(program),
      nutrition: nutritionLine(program, kind),
      totalWeeks: phasesFromProgram(program).reduce((s, p) => s + p.weeks, 0) || durationWeeks,
      sources: result?.sources ?? [],
      program,
    });
    if (creditUser) void chargeCredits(creditUser, credits);
  } catch (err: any) {
    if (err?.name === 'ZodError') return res.status(400).json({ error: 'Invalid request', details: err.errors });
    console.error('[onboarding/build]', err?.message ?? err);
    res.status(err?.status ?? 500).json({ error: err?.message ?? 'Failed to build the program' });
  }
});

export default router;
export { goalKind };
