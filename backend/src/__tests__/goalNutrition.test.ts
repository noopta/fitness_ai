// The micronutrient plan onboarding saves: ranked for the goal, with a reason and foods each.
import { describe, it, expect } from 'vitest';
import { goalNutrition, goalNutritionPlan, NUTRITION_GOALS, type TrainingGoal } from '../services/goalNutrition.js';
import { computeMicroTargets } from '../services/microTargetsService.js';

const base = { sex: 'male' as const, ageYears: 30, weightKg: 80, calorieTarget: 2400, trainingDaysPerWeek: 4 };
const GOALS = Object.keys(NUTRITION_GOALS) as TrainingGoal[];

describe('goalNutrition', () => {
  it('ranks differently by goal', () => {
    const orders = GOALS.map((goal) => goalNutrition({ ...base, goal }).focus.map((f) => f.key).join());
    expect(new Set(orders).size).toBeGreaterThan(1);
  });
  it.each(GOALS)('%s: every focus nutrient has a target, a reason and foods, and is one to meet', (goal) => {
    const { focus, targets } = goalNutrition({ ...base, goal });
    expect(focus.length).toBeGreaterThanOrEqual(4);
    for (const f of focus) {
      expect(f.target).toBeGreaterThan(0);
      expect(f.why.length).toBeGreaterThan(10);
      expect(f.foods.length).toBeGreaterThanOrEqual(3);
      expect(targets.targets.find((t) => t.key === f.key)?.direction).not.toBe('limit');
    }
  });
  it('says why fibre matters for this goal', () => {
    const why = (goal: TrainingGoal) => goalNutrition({ ...base, goal }).focus.find((f) => f.key === 'fiberG')!.why;
    expect(why('lose_fat')).toMatch(/full on fewer calories/);
    expect(why('build_muscle')).not.toBe(why('lose_fat'));
  });
  it('every nutrient the engine can put in focus has a reason and foods', () => {
    for (const sex of ['male', 'female'] as const) for (const dietaryStyle of ['vegan', undefined] as const) for (const goal of GOALS) {
      for (const f of goalNutrition({ ...base, sex, dietaryStyle, goal }).focus) { expect(f.why, f.key).toBeTruthy(); expect(f.foods.length, f.key).toBeGreaterThan(0); }
    }
  });
});

describe('goalNutritionPlan', () => {
  it('is a saved-plan shape marked as from onboarding, with readable labels', () => {
    const { plan, targets } = goalNutritionPlan({ ...base, goal: 'lose_fat' });
    expect(plan.origin).toBe('onboarding');
    expect(plan.focusNutrients.map((f) => f.key)).toEqual(targets.focus);
    expect(plan.summary).toMatch(/^Built around losing fat\. [A-Z]/);
    expect(plan.summary).not.toMatch(/vitamin (d|b12)\b/);
    expect(plan.summary).toMatch(/allergic/);
    expect(plan.supplements).toEqual([]);
    expect(plan.disclaimer).toMatch(/not medical advice/);
  });
});

describe('age-aware targets', () => {
  const get = (input: any, key: string) => computeMicroTargets(input).targets.find((t) => t.key === key)!;
  it('iron drops to 8 for women from 51, and stays 18 before', () => {
    expect(get({ sex: 'female', ageYears: 50 }, 'ironMg').target).toBe(18);
    expect(get({ sex: 'female', ageYears: 51 }, 'ironMg').target).toBe(8);
  });
  it('calcium rises to 1,200 for women from 51 and men from 71, vitamin D to 800 from 71', () => {
    expect(get({ sex: 'female', ageYears: 55 }, 'calciumMg').target).toBe(1200);
    expect(get({ sex: 'male', ageYears: 55 }, 'calciumMg').target).toBe(1000);
    expect(get({ sex: 'male', ageYears: 72 }, 'calciumMg').target).toBe(1200);
    expect(get({ sex: 'male', ageYears: 72 }, 'vitaminDIU').target).toBeGreaterThanOrEqual(800);
  });
  it('no age behaves as before', () => {
    expect(get({ sex: 'female' }, 'ironMg').target).toBe(18);
  });
});
