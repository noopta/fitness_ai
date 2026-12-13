// One write path for meal entries — shared by the /nutrition/meals routes and
// Anakin's chat tools, so a meal logged in chat also upserts the saved-food
// library, marks the nutrition profile stale, logs activity and advances the
// nutrition streak, exactly like one logged in the app.

import { track } from './productEvents.js';
import { emitEventLater } from '../companion/events.js';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { applySupplementDoses } from './supplementDoses.js';
import { cacheMarkStale } from './cacheService.js';
import type { Micronutrients } from './llmService.js';
import { logActivity } from './activityService.js';
import { nutritionProfileCacheKey, normalizeFoodName, updateNutritionStreakInBackground, isValidIsoDate, ISO_DATE_MESSAGE, boundNutrientMap } from './nutritionShared.js';
import { descriptiveLabel, KNOWN_MEAL_SOURCES, KNOWN_PARSE_CONFIDENCE } from '../validation/descriptiveLabel.js';
import { normalizeMicronutrients } from './nutritionEnrichmentService.js';
import { appendFile, mkdir } from 'node:fs/promises';
import { recordOverride, singleLookedUpItem } from './food/foodOverrides.js';
import { dirname as pathDirname, join as pathJoin } from 'node:path';
import { yourFoodFields } from './food/yourFoods.js';

const prisma = new PrismaClient();

// Clamp an estimated nutrient value into [0, max] instead of rejecting it.
// NaN/Infinity still reject (finite()) — those indicate a broken payload, not
// an over-eager estimate.
const clampedEstimate = (max: number) =>
  z.number().finite().optional()
    .transform((v) => (v == null ? v : Math.min(Math.max(v, 0), max)));

// Exported for schema-level tests (clamping behavior).
// Open nutrient maps are trimmed (≤ MAX_NUTRIENT_KEYS finite, non-negative
// entries), never rejected — they are parser estimates, not user assertions.
const boundedNutrientMap = z.record(z.string(), z.number().finite())
  .transform((m) => boundNutrientMap(m) ?? {});

export const mealEntrySchema = z.object({
  date: z.string().refine(isValidIsoDate, ISO_DATE_MESSAGE),
  name: z.string().min(1).max(200),
  mealType: z.enum(['breakfast', 'lunch', 'dinner', 'snack', 'meal']).default('meal'),
  calories: z.number().min(0).max(5000).optional().default(0),
  proteinG: z.number().min(0).max(500).optional().default(0),
  carbsG: z.number().min(0).max(1000).optional().default(0),
  fatG: z.number().min(0).max(500).optional().default(0),
  ingredients: z.array(z.string().min(1).transform((v) => v.slice(0, 120))).max(30).optional().default([]),
  tags: z.array(z.string().min(1).max(60)).max(30).optional().default([]),
  plants: z.array(z.string().min(1).max(60)).max(30).optional().default([]),
  fermentedFoods: z.array(z.string().min(1).max(60)).max(20).optional().default([]),
  ultraProcessed: z.boolean().optional().default(false),
  // Micronutrients are scan/LLM ESTIMATES, not user assertions. An implausible
  // estimate (a salty takeout scan came back sodiumMg > 20000 on 2026-08-28 and
  // 400'd the whole meal four times) must never reject the log — clamp into the
  // plausible range instead. Same philosophy as descriptiveLabel below.
  nutrients: z.object({
    fiberG: clampedEstimate(500),
    sugarG: clampedEstimate(500),
    sodiumMg: clampedEstimate(20000),
    saturatedFatG: clampedEstimate(500),
    cholesterolMg: clampedEstimate(5000),
    vitaminAIU: clampedEstimate(200000),
    vitaminCMg: clampedEstimate(5000),
    vitaminDIU: clampedEstimate(60000), // a weekly 50,000 IU prescription is real
    vitaminEMg: clampedEstimate(2000),
    vitaminB12Mcg: clampedEstimate(5000),
    folateMcg: clampedEstimate(10000),
    ironMg: clampedEstimate(200),
    calciumMg: clampedEstimate(5000),
    magnesiumMg: clampedEstimate(3000),
    zincMg: clampedEstimate(300),
    potassiumMg: clampedEstimate(10000),
    omega3G: clampedEstimate(200),
    omega6G: clampedEstimate(300),
    glycemicIndex: z.number().finite().nullable().optional()
      .transform((v) => (v == null ? v : Math.min(Math.max(v, 0), 150))),
  }).optional(),
  // Descriptive labels, NOT gates — an unrecognised value must never reject the
  // meal. See src/validation/descriptiveLabel.ts for why (this broke twice).
  source: descriptiveLabel(KNOWN_MEAL_SOURCES, 'manual'),
  // A scanned food's amount and label (Portion sheet, Nov 2026). Extras that
  // remember the food for next time: a bad one is dropped, it never refuses the meal.
  barcode: z.string().regex(/^[0-9]{6,14}$/).optional().catch(undefined),
  portion: z.object({ grams: z.number().finite().min(0).max(5000), unit: z.string().max(20), unitLabel: z.string().max(40) }).optional().catch(undefined),
  foodBasis: z.record(z.string(), z.unknown()).optional().catch(undefined),
  parseConfidence: descriptiveLabel(KNOWN_PARSE_CONFIDENCE, null),
  notes: z.string().max(500).optional(),
  // OPEN nutrient channel — any nutrient keys the parser produced. Not capped
  // to a fixed set; the effects engine reads this. Values must be finite.
  nutrientMap: boundedNutrientMap.optional(),
  ingredientNutrients: z.array(z.object({
    name: z.string().min(1).max(120),
    nutrients: boundedNutrientMap,
  })).max(40).optional(),
});

// Build an open nutrient map from the structured micros + top-line macros, for
// entries whose client didn't forward an explicit nutrientMap. Non-numeric
// descriptors (digestiveSpeed, biochemicalEffects) and zeros are skipped.
export function deriveNutrientMap(
  nutrients: Micronutrients,
  macros: { proteinG: number; carbsG: number; fatG: number },
): Record<string, number> {
  const out: Record<string, number> = {};
  if (macros.proteinG > 0) out.proteinG = macros.proteinG;
  if (macros.carbsG > 0) out.carbsG = macros.carbsG;
  if (macros.fatG > 0) out.fatG = macros.fatG;
  for (const [key, value] of Object.entries(nutrients)) {
    if (typeof value === 'number' && Number.isFinite(value) && value !== 0) out[key] = value;
  }
  return out;
}

export type MealEntryInput = z.input<typeof mealEntrySchema>;

/** Log a meal with every side effect the app has. Throws ZodError on bad input. */
/**
 * Today's date in the user's own timezone (YYYY-MM-DD) — for a meal logged
 * without one. The v2 capture screen and Fuel's quick logs sent no date and
 * every one was rejected ("Some meal fields were invalid", 4 Oct); a missing
 * date means "now" to the person logging, so fill it rather than refuse.
 */
export async function todayForUser(userId: string, now: Date = new Date()): Promise<string> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } }).catch(() => null);
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: u?.timezone || 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  }
}

/** `trace`: how the log was made and why it's on this day (agent/logDate.ts LogTrace); the app's own logs get {via:'app'}. */
export async function createMealEntry(userId: string, input: MealEntryInput, trace?: Record<string, unknown> | null) {
  const r = await saveMealEntry(userId, input, trace);
  track(userId, 'meal_logged', { source: r.entry.source, meal_type: r.entry.mealType, via: String(trace?.via ?? 'app'), calories: Math.round(r.entry.calories), protein_g: Math.round(r.entry.proteinG) });
  // The first meal that takes the day's protein past target earns a moment (once a day).
  // Lazy: the moments module reaches progressService → notifications → LLM clients.
  const m = await (await import('./moments/index.js')).momentForNutrition(userId, r.entry.date);
  return { ...r, moment: m?.fresh ? m.moment : null };
}

async function saveMealEntry(userId: string, input: MealEntryInput, trace?: Record<string, unknown> | null) {
    // A missing date is filled with the user's today; a malformed one is still refused.
    const dated = input && typeof input === 'object' && (input as any).date == null
      ? { ...(input as any), date: await todayForUser(userId) }
      : input;
    const data = mealEntrySchema.parse(dated);
    const ingredients = data.ingredients.map(v => v.trim()).filter(Boolean);
    const tags = data.tags.map(v => v.trim().toLowerCase()).filter(Boolean);
    // Open nutrient channel: prefer what the client forwarded; otherwise
    // derive it from the structured micros so entries logged by older clients
    // (which don't send nutrientMap) still feed the effects engine.
    const baseNutrients = normalizeMicronutrients(data.nutrients);
    const baseMap = data.nutrientMap && Object.keys(data.nutrientMap).length > 0
      ? data.nutrientMap
      : deriveNutrientMap(baseNutrients, data);
    // Supplement doses in the text are label data: read them by rule, on every
    // path (chat with explicit numbers used to save a supplement with zero micros).
    const sup = applySupplementDoses(baseNutrients, baseMap, [data.name, ...ingredients, data.notes ?? ''].join(', '));
    const nutrients = sup.nutrients;
    const nutrientMap = sup.nutrientMap;
    const ingredientNutrients = (data.ingredientNutrients ?? [])
      .filter(i => i.name.trim() && Object.keys(i.nutrients).length > 0);

    const entry = await prisma.mealEntry.create({
      data: {
        userId,
        logTrace: JSON.stringify(trace ?? { via: 'app', basis: 'client', sentAt: new Date().toISOString() }),
        portionJson: data.portion ? JSON.stringify({ ...data.portion, ...(data.barcode ? { barcode: data.barcode } : {}) }) : null,
        date: data.date,
        name: data.name,
        mealType: data.mealType,
        calories: data.calories,
        proteinG: data.proteinG,
        carbsG: data.carbsG,
        fatG: data.fatG,
        ingredientsJson: ingredients.length > 0 ? JSON.stringify(ingredients) : null,
        tagsJson: tags.length > 0 ? JSON.stringify(tags) : null,
        nutrientsJson: JSON.stringify(nutrients),
        nutrientMapJson: Object.keys(nutrientMap).length > 0 ? JSON.stringify(nutrientMap) : null,
        ingredientNutrientsJson: ingredientNutrients.length > 0 ? JSON.stringify(ingredientNutrients) : null,
        plantsJson: data.plants.length > 0 ? JSON.stringify(data.plants) : null,
        fermentedJson: data.fermentedFoods.length > 0 ? JSON.stringify(data.fermentedFoods) : null,
        ultraProcessed: data.ultraProcessed,
        source: data.source,
        parseConfidence: data.parseConfidence ?? null,
        notes: data.notes,
      },
    });

    // Companion engine: a meal logged for today may be worth a wake-up (no-op when the engine is off).
    emitEventLater({ userId, type: 'meal_logged', payload: { mealId: entry.id, date: data.date, source: data.source } });

    // Auto-upsert into saved foods library for quick re-use and richer future
    // analysis. Skipped for recipe-sourced entries: recipes live in their own
    // library, and a per-serving shadow copy here could clobber a same-named
    // saved food (or vice versa) on the normalizedName unique key.
    if (data.source === 'recipe') {
      cacheMarkStale(nutritionProfileCacheKey(userId));
      logActivity(userId, 'nutrition').catch(() => {});
      updateNutritionStreakInBackground(prisma, userId, data.date);
      return { entry, ingredients, tags, nutrients };
    }
    const normalizedName = normalizeFoodName(data.name);
    // A scanned food is the same food by its barcode, whatever its name says today.
    const scanned = yourFoodFields(data);
    const existingFood = (scanned ? await prisma.savedFood.findFirst({ where: { userId, barcode: scanned.barcode } }) : null)
      ?? await prisma.savedFood.findUnique({ where: { userId_normalizedName: { userId, normalizedName } } });
    if (existingFood) {
      // A macro-only manual/barcode log must not erase micronutrients learned
      // from an earlier rich parse of the same saved food.
      const incomingHasMicros = Object.values(nutrients)
        .filter((value) => typeof value === 'number' && Number.isFinite(value) && value > 0)
        .length >= 3;
      await prisma.savedFood.update({
        where: { id: existingFood.id },
        data: {
          calories: data.calories,
          proteinG: data.proteinG,
          carbsG: data.carbsG,
          fatG: data.fatG,
          ingredientsJson: ingredients.length > 0 ? JSON.stringify(ingredients) : null,
          tagsJson: tags.length > 0 ? JSON.stringify(tags) : null,
          ...(incomingHasMicros ? { nutrientsJson: JSON.stringify(nutrients) } : {}),
          source: data.source,
          ...(scanned ?? {}),
          useCount: { increment: 1 },
        },
      });
    } else {
      await prisma.savedFood.create({
        data: {
          userId,
          name: data.name.trim(),
          normalizedName,
          calories: data.calories,
          proteinG: data.proteinG,
          carbsG: data.carbsG,
          fatG: data.fatG,
          ingredientsJson: ingredients.length > 0 ? JSON.stringify(ingredients) : null,
          tagsJson: tags.length > 0 ? JSON.stringify(tags) : null,
          nutrientsJson: JSON.stringify(nutrients),
          source: data.source,
          ...(scanned ?? {}),
          useCount: 1,
        },
      });
    }

    cacheMarkStale(nutritionProfileCacheKey(userId));
    logActivity(userId, 'nutrition').catch(() => {});
    updateNutritionStreakInBackground(prisma, userId, data.date);
    return { entry, ingredients, tags, nutrients };
}

export const mealUpdateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  mealType: z.enum(['breakfast', 'lunch', 'dinner', 'snack', 'meal']).optional(),
  calories: z.number().min(0).max(5000).optional(),
  proteinG: z.number().min(0).max(500).optional(),
  carbsG: z.number().min(0).max(1000).optional(),
  fatG: z.number().min(0).max(500).optional(),
  notes: z.string().max(2000).optional().nullable(),
  // Chat can also move a meal to another day.
  date: z.string().refine(isValidIsoDate, ISO_DATE_MESSAGE).optional(),
});
export type MealUpdate = z.infer<typeof mealUpdateSchema>;

/** Edit a meal in place. Returns { before, entry } or null when it isn't the user's. */
export async function updateMealEntry(userId: string, id: string, patch: MealUpdate) {
  const data = mealUpdateSchema.parse(patch);
  const existing = await prisma.mealEntry.findFirst({ where: { id, userId } });
  if (!existing) return null;
  const entry = await prisma.mealEntry.update({
    where: { id },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.mealType !== undefined ? { mealType: data.mealType } : {}),
      ...(data.calories !== undefined ? { calories: data.calories } : {}),
      ...(data.proteinG !== undefined ? { proteinG: data.proteinG } : {}),
      ...(data.carbsG !== undefined ? { carbsG: data.carbsG } : {}),
      ...(data.fatG !== undefined ? { fatG: data.fatG } : {}),
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
      ...(data.date !== undefined ? { date: data.date } : {}),
    },
  });
  cacheMarkStale(nutritionProfileCacheKey(userId));
  logMealEdit(existing, entry);
  return { before: existing, entry };
}

const EDIT_LOG = process.env.MEAL_EDIT_LOG_PATH || pathJoin(process.cwd(), '.runtime', 'meal-edits.jsonl');
/**
 * Record calorie/macro corrections so we can compare how often looked-up
 * meals get corrected versus estimated ones (scripts/foodLookupReport.ts).
 * Name/date/slot changes aren't corrections of the numbers and are skipped.
 */
function logMealEdit(before: { id: string; userId: string; source: string; notes: string | null; calories: number; proteinG: number; carbsG: number; fatG: number; createdAt: Date }, after: { calories: number; proteinG: number; carbsG: number; fatG: number }) {
  const changed = (['calories', 'proteinG', 'carbsG', 'fatG'] as const).filter((k) => Math.abs((before[k] ?? 0) - (after[k] ?? 0)) >= 1);
  if (!changed.length) return;
  const row = { at: new Date().toISOString(), mealId: before.id, userId: before.userId, source: before.source, lookedUp: /: from /.test(before.notes ?? ''), ageMin: Math.round((Date.now() - new Date(before.createdAt).getTime()) / 60000), changed, kcalBefore: before.calories, kcalAfter: after.calories };
  mkdir(pathDirname(EDIT_LOG), { recursive: true }).then(() => appendFile(EDIT_LOG, `${JSON.stringify(row)}\n`)).catch(() => {});
  // A corrected single looked-up item: the user's numbers win next time they log it.
  const what = changed.includes('calories') ? singleLookedUpItem(before.notes) : null;
  if (what) recordOverride(before.userId, what, after);
}

/** Delete a meal; returns the deleted row (kept for undo) or null. */
export async function deleteMealEntry(userId: string, id: string) {
  const entry = await prisma.mealEntry.findFirst({ where: { id, userId } });
  if (!entry) return null;
  await prisma.mealEntry.delete({ where: { id } });
  cacheMarkStale(nutritionProfileCacheKey(userId));
  return entry;
}

/** Put a deleted meal back with its original id (undo). */
export async function restoreMealEntry(userId: string, row: any) {
  if (!row || row.userId !== userId) throw new Error('Nothing to restore.');
  const exists = await prisma.mealEntry.findUnique({ where: { id: row.id } });
  if (exists) return exists;
  const { id, userId: _u, createdAt, updatedAt, ...rest } = row;
  const restored = await prisma.mealEntry.create({ data: { ...rest, id, userId, ...(createdAt ? { createdAt: new Date(createdAt) } : {}) } });
  cacheMarkStale(nutritionProfileCacheKey(userId));
  return restored;
}
