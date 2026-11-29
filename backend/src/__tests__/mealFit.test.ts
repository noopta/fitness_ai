import { describe, it, expect } from 'vitest';
import { mealFit, rankByFit, fitWhy } from '../services/mealFit.js';

// The "Meal logged" board: after lunch, 96 g protein, 1,220 kcal, 120 g carbs, 30 g fat left.
const LEFT = { kcal: 1220, protein: 96, carbs: 120, fat: 30 };
const IDEAS = [
  { name: 'Two slices of pepperoni', calories: 620, proteinG: 24, carbsG: 66, fatG: 28 },
  { name: 'Salmon, rice, greens', calories: 560, proteinG: 42, carbsG: 55, fatG: 18 },
  { name: 'Lean steak, potatoes, salad', calories: 540, proteinG: 55, carbsG: 48, fatG: 16 },
];

describe('mealFit', () => {
  it('ranks the high-protein, low-fat dinner first and the pizza last', () => {
    const r = rankByFit(IDEAS, LEFT);
    expect(r.map((x) => x.name)).toEqual(['Lean steak, potatoes, salad', 'Salmon, rice, greens', 'Two slices of pepperoni']);
    expect(r[0].fit.label).toBe('Best fit');
    expect(r.filter((x) => x.fit.label === 'Best fit')).toHaveLength(1);
    expect(r[0].fit.score).toBeGreaterThan(r[2].fit.score);
  });
  it('flags overshoot by macro, and says so', () => {
    const f = mealFit({ calories: 900, proteinG: 30, carbsG: 40, fatG: 55 }, LEFT);
    expect(f.over).toContain('fat');
    expect(f.label).toBe('Over on fat');
    expect(fitWhy(f)).toMatch(/goes over on fat/);
  });
  it('calories over what is left cost points', () => {
    const fits = mealFit({ calories: 500, proteinG: 50, carbsG: 50, fatG: 15 }, LEFT).score;
    const tooBig = mealFit({ calories: 1700, proteinG: 50, carbsG: 50, fatG: 15 }, LEFT);
    expect(tooBig.score).toBeLessThan(fits);
    expect(tooBig.over).toContain('calories');
  });
  it('protein coverage is capped at 100 and handles a met target', () => {
    expect(mealFit({ calories: 300, proteinG: 200, carbsG: 0, fatG: 0 }, LEFT).proteinCover).toBe(100);
    expect(mealFit({ calories: 100, proteinG: 0, carbsG: 0, fatG: 0 }, { kcal: 400, protein: 0, carbs: 0, fat: 0 }).proteinCover).toBe(100);
  });
  it('a tiny snack reads as light, not a fit', () => {
    expect(mealFit({ calories: 90, proteinG: 3, carbsG: 15, fatG: 2 }, LEFT).label).toBe('Light');
  });
  it('tolerates junk numbers', () => {
    const f = mealFit({ calories: NaN, proteinG: undefined as any, carbsG: -5, fatG: 10 }, LEFT);
    expect(f.score).toBeGreaterThanOrEqual(0);
    expect(f.score).toBeLessThanOrEqual(100);
  });
});
