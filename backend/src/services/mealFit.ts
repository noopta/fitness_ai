// How well a meal fits what's left of today's macros (design: "Meal logged"
// on the gen-UI widgets canvas). Deterministic, no model call: suggestions are
// ranked and labelled by it, and the card says why.
//
// Per macro, filling up to ~70% of what's left scores full marks and going
// over costs fast; protein counts double. Every 300 kcal over what's left
// costs the whole score again, so overshooting calories hurts most.

export type FitMacro = 'protein' | 'carbs' | 'fat' | 'calories';
export interface MacroLeft { kcal: number; protein: number; carbs: number; fat: number }
export interface MealMacros { calories: number; proteinG: number; carbsG: number; fatG: number }
export interface Fit { score: number; label: string; over: FitMacro[]; proteinCover: number }

const KEYS: [keyof MealMacros, keyof MacroLeft, FitMacro, number][] = [
  ['proteinG', 'protein', 'protein', 2],
  ['carbsG', 'carbs', 'carbs', 1],
  ['fatG', 'fat', 'fat', 1],
];
const NAMES: Record<FitMacro, string> = { protein: 'protein', carbs: 'carbs', fat: 'fat', calories: 'calories' };

export function mealFit(meal: MealMacros, left: MacroLeft): Fit {
  let sum = 0, w = 0;
  const over: FitMacro[] = [];
  for (const [mk, lk, name, weight] of KEYS) {
    const have = Math.max(0, Number(meal[mk]) || 0);
    const need = Math.max(0, Number(left[lk]) || 0);
    let score: number;
    if (need < 1) { score = have <= 3 ? 1 : 0; if (have > 3) over.push(name); }
    else {
      const r = have / need;
      score = r <= 1 ? Math.min(1, r / 0.7) : Math.max(0, 1 - (r - 1) * 2.5);
      if (r > 1.05) over.push(name);
    }
    sum += score * weight; w += weight;
  }
  const kcal = Math.max(0, Number(meal.calories) || 0);
  const kcalLeft = Math.max(0, Number(left.kcal) || 0);
  const kcalOver = kcal > kcalLeft ? (kcal - kcalLeft) / 300 : 0;
  if (kcal > kcalLeft + 25) over.push('calories');
  const score = Math.max(0, Math.min(100, Math.round((sum / w - kcalOver) * 100)));
  const proteinCover = left.protein > 0 ? Math.min(100, Math.round(((Number(meal.proteinG) || 0) / left.protein) * 100)) : 100;
  const label = over.length ? `Over on ${NAMES[over[0]]}` : score >= 55 ? 'Good fit' : 'Light';
  return { score, label, over, proteinCover };
}

/** Best fit first (ties keep the original order); the top one, if it fits, is labelled "Best fit". */
export function rankByFit<T extends MealMacros>(meals: T[], left: MacroLeft): (T & { fit: Fit })[] {
  const out = meals.map((m, i) => ({ m: { ...m, fit: mealFit(m, left) }, i }))
    .sort((a, b) => b.m.fit.score - a.m.fit.score || a.i - b.i)
    .map((x) => x.m);
  if (out[0] && out[0].fit.label === 'Good fit') out[0] = { ...out[0], fit: { ...out[0].fit, label: 'Best fit' } };
  return out;
}

/** One line for the card: what it does to what's left. */
export function fitWhy(f: Fit): string {
  const p = `Covers ${f.proteinCover}% of the protein you still need`;
  return f.over.length ? `${p}, but goes over on ${f.over.map((o) => NAMES[o]).join(' and ')}.` : `${p}.`;
}
