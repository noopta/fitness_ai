// Nutrition cards show the day's macro progress, and meal ideas are ranked by
// what they do to what's left (design: "Meal logged" on the gen-UI canvas).
import { describe, it, expect, vi } from 'vitest';

// llmService builds an OpenAI client at import; no call is made here.
vi.hoisted(() => { process.env.OPENAI_API_KEY ||= 'test-not-used'; });

const meals = [
  { id: 'm1', name: 'Oats and whey', mealType: 'breakfast', calories: 540, proteinG: 38, carbsG: 62, fatG: 18, createdAt: new Date(), servings: 1, nutrientsJson: null, date: '2026-11-29' },
  { id: 'm2', name: 'Chicken burrito bowl', mealType: 'lunch', calories: 690, proteinG: 46, carbsG: 78, fatG: 22, createdAt: new Date(), servings: 1, nutrientsJson: null, date: '2026-11-29' },
];
vi.mock('@prisma/client', () => ({
  PrismaClient: vi.fn(function (this: any) {
    this.user = { findUnique: async () => ({ timezone: 'UTC', savedProgram: null, coachProfile: null, dailyCalorieTarget: 2450, subtractWorkoutBurnFromCalories: false, unitPreference: 'metric' }) };
    this.mealEntry = { findMany: async () => meals, findFirst: async ({ where }: any) => meals.find((m) => m.id === where.id) ?? null };
    this.workoutLog = { findMany: async () => [] };
  }),
}));
vi.mock('../services/nutritionTargets.js', () => ({ resolveTargets: () => ({ calories: 2450, proteinG: 180, carbsG: 260, fatG: 70 }) }));
vi.mock('../services/carbCycling.js', () => ({ applyCarbCycling: (m: any) => m, readCarbCycling: () => null, isTrainingDay: () => true }));
vi.mock('../services/nutritionPlanService.js', () => ({ latestNutritionPlan: vi.fn(async () => null) }));
vi.mock('../services/cacheService.js', () => ({ cacheDelete: vi.fn(), cacheClearByPrefix: vi.fn(), cacheGet: vi.fn(), cacheSet: vi.fn(), cacheMarkStale: vi.fn() }));
const ideas = [
  { name: 'Two slices of pepperoni', calories: 620, proteinG: 24, carbsG: 66, fatG: 28 },
  { name: 'Lean steak, potatoes, salad', calories: 540, proteinG: 55, carbsG: 48, fatG: 16 },
];
vi.mock('../agent/loopback.js', () => ({ callApi: vi.fn(async () => ({ suggestions: ideas })) }));

const tools = async () => {
  await import('../agent/toolkits/index.js');
  const { AGENT_TOOLS } = await import('../agent/registry.js');
  return (n: string) => AGENT_TOOLS.find((x) => x.name === n)!;
};
const ctx = { userId: 'u1', today: '2026-11-29', tz: 'UTC' } as any;

describe('macro progress on nutrition cards', () => {
  it('macroBlock splits this meal from what came before it', async () => {
    const { macroBlock, dayNutrition } = await import('../agent/toolkits/nutrition.js');
    const d = await dayNutrition('u1', '2026-11-29');
    const b = macroBlock(d, meals[1])!;
    expect(b.rows.map((r) => r.macro)).toEqual(['protein', 'carbs', 'fat', 'calories']);
    expect(b.rows[0]).toEqual({ macro: 'protein', have: 38, add: 46, goal: 180 });
    expect(b.rows[3]).toEqual({ macro: 'calories', have: 540, add: 690, goal: 2450 });
    expect(macroBlock({ ...d, target: null } as any)).toBeUndefined();
  });
  it('today’s card carries the macro block instead of bare percentage bars', async () => {
    const t = (await tools())('read_nutrition_today');
    const r: any = await t.execute({ date: '2026-11-29' }, 'u1');
    const card: any = await t.card!({}, r, ctx);
    expect(card.bars).toBeUndefined();
    expect(card.macros.rows[0]).toEqual({ macro: 'protein', have: 84, goal: 180 });
  });
  it('meal ideas come best-fit first, with macros and the fit on each row and why on the card', async () => {
    const t = (await tools())('suggest_meals');
    const r: any = await t.execute({ slot: 'dinner' }, 'u1');
    expect(r.suggestions.map((s: any) => s.name)).toEqual(['Lean steak, potatoes, salad', 'Two slices of pepperoni']);
    expect(r.suggestions[0].fit).toMatchObject({ label: 'Best fit' });
    expect(r._macros.rows[0]).toEqual({ macro: 'protein', have: 84, goal: 180 });
    const card: any = t.card!({}, r, ctx);
    expect(card.macros).toBe(r._macros);
    expect(card.rows[0].sub).toBe('P 55 · C 48 · F 16 g · Best fit');
    expect(card.why).toMatch(/^Lean steak, potatoes, salad: Covers \d+% of the protein you still need/);
    expect(card.pending.actions.log0.args.input.name).toBe('Lean steak, potatoes, salad');
  });
});
