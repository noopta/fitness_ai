// The nutrition plan onboarding can stand behind on day one: which
// micronutrients matter most for this person's goal, why, and what to eat for
// them. Deterministic (the numbers and the ranking come from
// computeMicroTargets), so it is instant and never claims a reason the intake
// didn't give. The gut check-in later rebuilds it with the full LLM plan.
// Pure: no DB, no LLM.

import { computeMicroTargets, type MicroTarget, type MicroTargetInput, type MicroTargetResult, type NutritionGoal } from './microTargetsService.js';
import type { GeneratedNutritionPlan } from './nutritionPlanService.js';

export type TrainingGoal = 'lose_fat' | 'build_muscle' | 'get_stronger' | 'general';

export const PLAN_DISCLAIMER = 'General wellness guidance, not medical advice. Estimates carry ±30% uncertainty.';

/** The training goal as ranked nutrition goals, most important first. */
export const NUTRITION_GOALS: Record<TrainingGoal, NutritionGoal[]> = {
  lose_fat: ['body_comp', 'energy'],
  build_muscle: ['recovery', 'body_comp'],
  get_stronger: ['recovery', 'energy'],
  general: ['general_health', 'energy'],
};

const GOAL_PHRASE: Record<TrainingGoal, string> = {
  lose_fat: 'losing fat', build_muscle: 'building muscle', get_stronger: 'getting stronger', general: 'staying fit and healthy',
};

/** Why a nutrient matters: the general reason, and a sharper one where the goal changes it. */
const WHY: Record<string, { base: string } & Partial<Record<TrainingGoal, string>>> = {
  fiberG: { base: 'Feeds your gut and keeps energy steady between meals.', lose_fat: 'Keeps you full on fewer calories.', build_muscle: 'Keeps digestion comfortable while you eat more.' },
  ironMg: { base: 'Carries oxygen to working muscle. Running low feels like fatigue.', lose_fat: 'Easy to miss when you eat less, and running low feels like fatigue.' },
  magnesiumMg: { base: 'Used in muscle contraction and in turning food into energy.' },
  potassiumMg: { base: 'Helps muscles contract and balances sodium.' },
  omega3G: { base: 'Supports heart health, and most diets run short of it.' },
  vitaminDIU: { base: 'Supports bone and muscle function, and is hard to get from food alone.', lose_fat: 'Supports bone and muscle function while calories are lower.' },
  vitaminB12Mcg: { base: 'Needed for red blood cells and turning food into energy.' },
  zincMg: { base: 'Needed to build protein and repair tissue.', build_muscle: 'Needed to build the protein that new muscle is made of.' },
  calciumMg: { base: 'Bone strength and muscle contraction.', lose_fat: 'Protects bone while your weight comes down.' },
  folateMcg: { base: 'Needed to make new cells, including red blood cells.' },
  vitaminCMg: { base: 'Helps build collagen and absorb iron from plants.' },
  vitaminEMg: { base: 'Protects cell membranes.' },
  vitaminAIU: { base: 'Supports immunity and vision.' },
};

// Animal and plant sources in every list: the intake doesn't ask how someone eats.
const FOODS: Record<string, string[]> = {
  fiberG: ['oats', 'lentils', 'black beans', 'raspberries'],
  ironMg: ['lean beef', 'lentils', 'tofu', 'spinach'],
  magnesiumMg: ['pumpkin seeds', 'black beans', 'spinach', 'wholegrain bread'],
  potassiumMg: ['potatoes', 'bananas', 'beans', 'yogurt'],
  omega3G: ['salmon', 'sardines', 'ground flaxseed', 'chia seeds'],
  vitaminDIU: ['salmon', 'fortified milk or soy milk', 'eggs'],
  vitaminB12Mcg: ['eggs', 'fish', 'dairy', 'fortified soy milk'],
  zincMg: ['beef', 'pumpkin seeds', 'chickpeas', 'oats'],
  calciumMg: ['yogurt', 'milk or fortified soy milk', 'calcium-set tofu', 'kale'],
  folateMcg: ['lentils', 'asparagus', 'spinach', 'avocado'],
  vitaminCMg: ['bell peppers', 'kiwi', 'oranges', 'broccoli'],
  vitaminEMg: ['sunflower seeds', 'almonds', 'avocado'],
  vitaminAIU: ['sweet potato', 'carrots', 'eggs'],
};

export interface FocusNutrient { key: string; label: string; unit: MicroTarget['unit']; target: number; why: string; foods: string[] }

export interface GoalNutritionInput extends Omit<MicroTargetInput, 'goals'> { goal: TrainingGoal }

/** Targets ranked for the goal, plus the focus nutrients with a reason and foods each. */
export function goalNutrition(input: GoalNutritionInput): { targets: MicroTargetResult; focus: FocusNutrient[] } {
  const { goal, ...rest } = input;
  const targets = computeMicroTargets({ ...rest, goals: NUTRITION_GOALS[goal] });
  const byKey = new Map(targets.targets.map((t) => [t.key, t]));
  const focus = targets.focus.map((key) => {
    const t = byKey.get(key)!;
    const training = t.rationale.includes('training_bump') && input.trainingDaysPerWeek ? ` Set higher for ${input.trainingDaysPerWeek} training days a week.` : '';
    return { key, label: t.label, unit: t.unit, target: t.target, why: `${WHY[key]?.[goal] ?? WHY[key]?.base ?? ''}${training}`, foods: FOODS[key] ?? [] };
  });
  return { targets, focus };
}

/** A saved-plan shape (what Fuel, the plan page and the coach read) from the goal's focus. */
export function goalNutritionPlan(input: GoalNutritionInput): { plan: GeneratedNutritionPlan & { origin: 'onboarding' }; targets: MicroTargetResult } {
  const { targets, focus } = goalNutrition(input);
  const mid = (label: string) => label.charAt(0).toLowerCase() + label.slice(1); // "vitamin D", "omega-3"
  const names = focus.slice(0, 3).map((f, i) => (i ? mid(f.label) : f.label));
  const fiber = focus.find((f) => f.key === 'fiberG');
  return {
    targets,
    plan: {
      origin: 'onboarding',
      summary: `Built around ${GOAL_PHRASE[input.goal]}. ${names.join(', ')} come first, then ${focus.slice(3).map((f) => mid(f.label)).join(', ')}. Foods are examples: swap anything you avoid or are allergic to.`,
      focusNutrients: focus.map((f) => ({ ...f, citationIds: [] })),
      gutProtocol: {
        principles: [
          { pillar: 'fiber', guidance: `Work up to ${fiber?.target ?? 30} g a day over a couple of weeks, with plenty of water.`, citationIds: [] },
          { pillar: 'plants', guidance: 'Aim for variety across the week: vegetables, fruit, beans, grains, nuts, seeds and herbs all count.', citationIds: [] },
          { pillar: 'ferment', guidance: 'Have something fermented most days, like yogurt, kefir, kimchi or sauerkraut.', citationIds: [] },
        ],
      },
      supplements: [],
      disclaimer: PLAN_DISCLAIMER,
      seeProfessional: false,
    },
  };
}
