// GET  /api/nutrition/day-targets?date=  — Fuel's targets, or none (v2 N-07, N-08)
// POST /api/nutrition/day-targets/quick  — set them from four answers (N-08)
// Own router so it loads without nutrition.ts's model clients.

import { dayBurn } from '../services/wearables/dayBurn.js';
import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { cacheMarkStale } from '../services/cacheService.js';
import { nutritionProfileCacheKey } from '../services/nutritionShared.js';
import { resolveTargets, quickTargets, summarizeRange, setOwnTargets, type TargetEdit } from '../services/nutritionTargets.js';
import { queryDateOrToday, requestTz } from '../services/userTimezone.js';
import { applyCarbCycling, readCarbCycling, isTrainingDay } from '../services/carbCycling.js';

const router = Router();
const prisma = new PrismaClient();

/**
 * One write path for the user's daily targets. With a program nutrition plan
 * the plan's macros change (applyMacroChange — exactly what chat applies);
 * without one, applyMacroChange saves the user's own targets.
 */
export async function writeTargets(userId: string, edit: TargetEdit, extra: Record<string, unknown> = {}) {
  const { applyMacroChange } = await import('../agent/applyTools.js');
  const { fiberG, ...macros } = edit;
  if (Object.keys(macros).length) await applyMacroChange(userId, macros);
  if (fiberG != null || Object.keys(extra).length) await setOwnTargets(userId, fiberG != null ? { fiberG } : {}, extra).catch(() => {});
  cacheMarkStale(nutritionProfileCacheKey(userId));
  const fresh = await prisma.user.findUnique({ where: { id: userId }, select: { savedProgram: true, coachProfile: true, dailyCalorieTarget: true } });
  return resolveTargets(fresh ?? {});
}

const editSchema = z.object({
  calories: z.number().min(800).max(8000).optional(),
  proteinG: z.number().min(0).max(600).optional(),
  carbsG: z.number().min(0).max(1200).optional(),
  fatG: z.number().min(0).max(400).optional(),
  fiberG: z.number().min(0).max(150).optional(),
});

// PUT /api/nutrition/day-targets — change any of the daily targets (v2 Fuel → Targets).
router.put('/nutrition/day-targets', requireAuth, async (req, res) => {
  try {
    const edit = editSchema.parse(req.body);
    if (!Object.keys(edit).length) return res.status(400).json({ error: 'Nothing to change' });
    res.json({ targets: await writeTargets(req.user!.id, edit) });
  } catch (err: any) {
    if (err?.name === 'ZodError') return res.status(400).json({ error: err.errors?.[0]?.message ?? 'Check the numbers' });
    if (err?.status) return res.status(err.status).json({ error: err.message });
    console.error('Edit targets error:', err);
    res.status(500).json({ error: 'Failed to change targets' });
  }
});

router.get('/nutrition/day-targets', requireAuth, async (req, res) => {
  try {
    const userId = req.user!.id;
    const date = await queryDateOrToday(req, req.query.date);
    const [u, logs, recent] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { savedProgram: true, coachProfile: true, dailyCalorieTarget: true, subtractWorkoutBurnFromCalories: true } }),
      prisma.workoutLog.findMany({ where: { userId, date }, select: { title: true, caloriesBurnedKcal: true } }),
      prisma.workoutLog.findMany({ where: { userId, date: { gte: new Date(Date.parse(`${date}T12:00:00Z`) - 14 * 86_400_000).toISOString().slice(0, 10), lte: date } }, select: { date: true } }),
    ]);
    if (!u) return res.status(404).json({ error: 'User not found' });
    // Logged workouts plus what Apple Health / Fitbit measured (services/wearables/dayBurn.ts).
    const burn = await dayBurn(userId, date, await requestTz(req), logs);
    // Carb cycling: training-day vs rest-day carbs (services/carbCycling.ts).
    const base = resolveTargets(u);
    const targets = base ? applyCarbCycling(base, readCarbCycling(u.coachProfile), isTrainingDay(date, recent.map((r) => r.date))) : base;
    // A one-day carb target from the Fuel insight (proactive D3) overrides carbs for that date only.
    const { carbDayOverride } = await import('../proactive/insight.js');
    const carbDay = targets ? carbDayOverride(u.coachProfile, date) : null;
    if (targets && carbDay != null) { targets.carbsG = carbDay; (targets as any).source = 'carb_day'; }
    res.json({
      targets,
      // The workout's burn is its own line on today's target (N-07); the Account toggle turns it off.
      burn: { kcal: burn.kcal, label: burn.label, parts: burn.parts, source: burn.source, addToTarget: u.subtractWorkoutBurnFromCalories !== false },
    });
  } catch (err) {
    console.error('Day targets error:', err);
    res.status(500).json({ error: 'Failed to load targets' });
  }
});

const quickSchema = z.object({
  sex: z.enum(['male', 'female', 'unknown']),
  ageYears: z.number().int().min(13).max(100),
  heightCm: z.number().min(120).max(230),
  weightKg: z.number().min(30).max(300),
  goal: z.enum(['lose', 'maintain', 'gain', 'strength']),
  trainingDaysPerWeek: z.number().int().min(0).max(7).default(3),
});

router.post('/nutrition/day-targets/quick', requireAuth, async (req, res) => {
  try {
    const userId = req.user!.id;
    const a = quickSchema.parse(req.body);
    const t = quickTargets(a);
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { heightCm: true, weightKg: true } });
    // Fill height / weight if they were missing.
    if (!u?.heightCm || !u?.weightKg) await prisma.user.update({ where: { id: userId }, data: { ...(u?.heightCm ? {} : { heightCm: a.heightCm }), ...(u?.weightKg ? {} : { weightKg: a.weightKg }) } });
    // With a program plan, the plan's macros take the new numbers (as chat would).
    const edit: TargetEdit = Object.fromEntries(Object.entries(t).filter(([, v]) => typeof v === 'number')) as TargetEdit;
    res.json({ targets: await writeTargets(userId, edit, { answers: a }) });
  } catch (err: any) {
    if (err?.name === 'ZodError') return res.status(400).json({ error: err.errors?.[0]?.message ?? 'Check your answers' });
    if (err?.status) return res.status(err.status).json({ error: err.message });
    console.error('Quick targets error:', err);
    res.status(500).json({ error: 'Failed to set targets' });
  }
});

// GET /api/nutrition/summary?range=today|7d|30d&date= — the nutrition profile's
// Today / 7 / 30 days (N-09): daily totals, averages over logged days, meal shares.
router.get('/nutrition/summary', requireAuth, async (req, res) => {
  try {
    const end = await queryDateOrToday(req, req.query.date);
    const span = req.query.range === '30d' ? 30 : req.query.range === '7d' ? 7 : 1;
    const s = new Date(`${end}T12:00:00Z`); s.setUTCDate(s.getUTCDate() - (span - 1));
    const start = s.toISOString().slice(0, 10);
    const rows = await prisma.mealEntry.findMany({
      where: { userId: req.user!.id, date: { gte: start, lte: end } },
      select: { date: true, mealType: true, calories: true, proteinG: true, carbsG: true, fatG: true, nutrientsJson: true },
    });
    // Fiber lives in the meal's micronutrients, not a column.
    const fiber = (raw: string | null) => { try { const n = raw ? JSON.parse(raw)?.fiberG : null; return typeof n === 'number' && Number.isFinite(n) ? n : null; } catch { return null; } };
    const meals = rows.map(({ nutrientsJson, ...r }) => ({ ...r, fiberG: fiber(nutrientsJson) }));
    res.json({ range: span === 1 ? 'today' : `${span}d`, start, end, ...summarizeRange(meals, start, end) });
  } catch (err) {
    console.error('Nutrition summary error:', err);
    res.status(500).json({ error: 'Failed to load the summary' });
  }
});

export default router;
