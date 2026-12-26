// Onboarding v3 ("Halo") routes — behind ONBOARDING_V3_ENABLED / ONBOARDING_V3_USERS.
//   POST /onboarding/v3/targets  { intake }  → macro + micronutrient targets (nothing saved)
//   POST /onboarding/v3/complete { intake, trainMode, dietMode, lastLift?, homeBase? }
//        → saves the intake as the profile (same shape as v2), builds the first
//          program when trainMode is 'plan' (free — the first build always is),
//          sets nutrition targets and saves a micronutrient plan for the goal
//          when dietMode is 'plan'. homeBase (city + gym) is optional.
//
// The meal and the last workout are logged by the app through the normal
// /nutrition/meals and /workouts routes, so they behave like any other log.

import { Router } from 'express';
import { z } from 'zod';
import { PrismaClient } from '@prisma/client';
import { requireAuth } from '../middleware/requireAuth.js';
import { aiLimiter } from '../middleware/rateLimiter.js';
import { onboardingV3AvailableFor } from '../services/featureFlags.js';
import { intakeSchema, targetsFor, nutritionInputFor, answersFor, goalText, programGoal, whyThisPlan, e1rm } from '../services/onboardingV3.js';
import { goalNutritionPlan, type GoalNutritionInput } from '../services/goalNutrition.js';
import { parseBlob } from '../agent/profile/coachProfile.js';
import { homeBaseSchema, homeBaseValue, homeBaseOf, HOME_BASE_KEY } from '../services/homeBase.js';
import { profileFromAnswers, phasesFromProgram } from '../services/onboardingV2.js';
import { cacheClearByPrefix, cacheDelete } from '../services/cacheService.js';
import { nutritionProfileCacheKey } from '../services/nutritionShared.js';
import { track } from '../services/productEvents.js';
import { CURRENT_TERMS_VERSION } from '../services/termsVersion.js';

const router = Router();
const prisma = new PrismaClient();

const completeSchema = z.object({
  intake: intakeSchema,
  trainMode: z.enum(['plan', 'freestyle']),
  dietMode: z.enum(['plan', 'log']),
  lastLift: z.object({
    name: z.string().trim().min(1).max(80),
    weightKg: z.number().min(1).max(500),
    reps: z.number().int().min(1).max(50),
  }).nullable().optional(),
  homeBase: homeBaseSchema.nullable().optional(),
});

/**
 * Save the goal's micronutrient plan, so Fuel, the plan page and the coach all
 * use it. A plan they built with the gut check-in, or edited, is left alone.
 */
async function saveGoalPlan(userId: string, input: GoalNutritionInput): Promise<boolean> {
  const current = await prisma.nutritionPlan.findFirst({ where: { userId }, orderBy: { generatedAt: 'desc' }, select: { id: true, planJson: true } });
  if (current) {
    let prev: any = null;
    try { prev = JSON.parse(current.planJson); } catch { /* unreadable: replace it */ }
    if (prev && (prev.origin !== 'onboarding' || prev.startedAt)) return false;
  }
  const { plan, targets } = goalNutritionPlan(input);
  const data = { planJson: JSON.stringify(plan), microTargetsJson: JSON.stringify(targets), sourcesJson: '[]', generatedAt: new Date() };
  if (current) await prisma.nutritionPlan.update({ where: { id: current.id }, data });
  else await prisma.nutritionPlan.create({ data: { userId, ...data } });
  return true;
}

function gate(req: any, res: any): boolean {
  if (onboardingV3AvailableFor(req.user!.id, req.user!.email)) return true;
  res.status(403).json({ error: 'Not available', code: 'onboarding_v3_disabled' });
  return false;
}

router.post('/onboarding/v3/targets', requireAuth, (req, res) => {
  if (!gate(req, res)) return;
  const parsed = z.object({ intake: intakeSchema }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check your answers', details: parsed.error.issues });
  res.json(targetsFor(parsed.data.intake));
});

router.post('/onboarding/v3/complete', requireAuth, aiLimiter, async (req, res) => {
  if (!gate(req, res)) return;
  const parsed = completeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check your answers', details: parsed.error.issues });
  const { intake, trainMode, dietMode, lastLift, homeBase } = parsed.data;
  const userId = req.user!.id;
  try {
    const prior = await prisma.user.findUnique({ where: { id: userId }, select: { acceptedTermsAt: true, coachProfile: true } });
    const { kind, profileUpdate } = profileFromAnswers(goalText(intake), answersFor(intake));
    // Not sent (skipped, or an older app) keeps whatever is on file.
    const place = homeBase === undefined ? homeBaseOf(prior?.coachProfile) : homeBaseValue(homeBase);
    // What they let Anakin use (You › Privacy) isn't an intake answer: keep it.
    const { consent } = parseBlob(prior?.coachProfile);
    const coachProfile = {
      ...JSON.parse(profileUpdate.coachProfile),
      ...(place ? { [HOME_BASE_KEY]: place } : {}),
      ...(consent ? { consent } : {}),
      ...(intake.sex !== 'unknown' ? { gender: intake.sex } : {}),
      sessionMinutes: intake.sessionMinutes,
      onboardingV3: { ...intake, trainMode, dietMode, completedAt: new Date().toISOString() },
      version: 'v3-onboarding-2026-12',
    };
    // The plan-choice screen's "Agree and continue" is the Terms clickwrap, as
    // v2's "Agree and build" is: stamped server-side when none is on file.
    // Health-data consent is never inferred (the consent sheet asks for it).
    const terms = prior?.acceptedTermsAt ? {} : { acceptedTermsAt: new Date(), termsVersion: CURRENT_TERMS_VERSION };
    await prisma.user.update({
      where: { id: userId },
      data: { ...profileUpdate, ...terms, coachProfile: JSON.stringify(coachProfile), heightCm: intake.heightCm, weightKg: intake.weightKg },
    });
    for (const p of ['today', 'schedule', 'brief', 'program']) cacheClearByPrefix(`${p}:${userId}`);
    cacheDelete(`userctx:${userId}`);

    const lift = lastLift ? { name: lastLift.name, e1rmKg: e1rm(lastLift.weightKg, lastLift.reps) } : null;
    let phases: { name: string; weeks: number; focus: string }[] = [];
    let sources: unknown[] = [];
    let programError: string | null = null;
    if (trainMode === 'plan') {
      try {
        const { generateProgramForUser } = await import('./coach.js');
        const program: any = await generateProgramForUser(userId, {
          goal: programGoal(intake),
          daysPerWeek: intake.daysPerWeek,
          durationWeeks: 12,
          gender: intake.sex !== 'unknown' ? intake.sex : null,
          tier: req.user!.tier,
          save: true,
        });
        phases = phasesFromProgram(program);
        sources = program?.sources ?? [];
      } catch (err: any) {
        // The profile is saved either way; the app sends them on to chat, where
        // Anakin can build it. Never strand someone on the reveal screen.
        programError = err?.status === 403 ? 'upgrade' : 'failed';
        console.error('[onboarding/v3] program build failed:', err?.message ?? err);
      }
    }

    const targets = targetsFor(intake);
    let targetsSaved = false;
    if (dietMode === 'plan') {
      try {
        const { writeTargets } = await import('./nutritionTargets.js');
        const { calories, proteinG, carbsG, fatG, fiberG } = targets.macros;
        await writeTargets(userId, { calories, proteinG, carbsG, fatG, ...(fiberG != null ? { fiberG } : {}) }, { answers: { source: 'onboarding_v3' } });
        targetsSaved = true;
      } catch (err: any) {
        console.error('[onboarding/v3] targets failed:', err?.message ?? err);
      }
      try {
        await saveGoalPlan(userId, nutritionInputFor(intake, targets.macros.calories));
        cacheDelete(nutritionProfileCacheKey(userId));
      } catch (err: any) {
        console.error('[onboarding/v3] nutrition plan failed:', err?.message ?? err);
      }
    }

    track(userId, 'onboarding_v3_completed', { trainMode, dietMode, goal: intake.goal, program: trainMode === 'plan' ? (programError ?? 'ok') : 'none', lastLift: !!lift, homeBase: !!place });
    res.json({
      kind,
      trainMode,
      dietMode,
      programReady: trainMode === 'plan' && !programError,
      programError,
      phases,
      totalWeeks: phases.reduce((s, p) => s + (p.weeks || 0), 0) || (trainMode === 'plan' ? 12 : 0),
      sources,
      reasons: whyThisPlan(intake, { phases, lastLift: lift }),
      targets,
      targetsSaved,
    });
  } catch (err: any) {
    console.error('[onboarding/v3] complete failed:', err?.message ?? err);
    res.status(500).json({ error: 'Couldn\'t save your answers. Try again.' });
  }
});

export default router;
