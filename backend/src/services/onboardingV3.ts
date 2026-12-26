// Onboarding v3 ("Halo", Dec 2026). The intake the app collects screen by
// screen, mapped onto the stores every downstream feature already reads:
// the v2 answers (profileFromAnswers → coachProfile + user fields), the quick
// nutrition targets (same engine the coach uses) and the micronutrient
// targets ranked for the goal (goalNutrition). Pure: no DB, no LLM.

import { z } from 'zod';
import { quickTargets, type QuickAnswers } from './nutritionTargets.js';
import type { MicroTarget } from './microTargetsService.js';
import { goalNutrition, type FocusNutrient, type GoalNutritionInput } from './goalNutrition.js';

export const GOALS = ['lose_fat', 'build_muscle', 'get_stronger', 'general'] as const;
export const EXPERIENCE = ['new', 'under1', '1to3', '3plus'] as const;
export const EQUIPMENT = ['full_gym', 'home_gym', 'dumbbells', 'bodyweight'] as const;

export const intakeSchema = z.object({
  goal: z.enum(GOALS),
  experience: z.enum(EXPERIENCE),
  sex: z.enum(['male', 'female', 'unknown']),
  ageYears: z.number().int().min(13).max(100),
  heightCm: z.number().min(120).max(230),
  weightKg: z.number().min(30).max(300),
  daysPerWeek: z.number().int().min(2).max(6),
  sessionMinutes: z.number().int().min(20).max(120),
  equipment: z.enum(EQUIPMENT),
  // Free text from tags ("Lower back", "Knee"…) — descriptive, never gating.
  injuries: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
  injurySeverity: z.enum(['mild', 'moderate', 'severe']).optional(),
  injuryNote: z.string().max(200).optional(),
});
export type Intake = z.infer<typeof intakeSchema>;

const GOAL_TEXT: Record<Intake['goal'], string> = {
  lose_fat: 'Lose fat',
  build_muscle: 'Build muscle',
  get_stronger: 'Get stronger',
  general: 'Get fit and healthy',
};
const QUICK_GOAL: Record<Intake['goal'], QuickAnswers['goal']> = {
  lose_fat: 'lose', build_muscle: 'gain', get_stronger: 'strength', general: 'maintain',
};
const EXPERIENCE_TEXT: Record<Intake['experience'], string> = {
  new: 'Brand new', under1: 'Under a year', '1to3': '1–3 years', '3plus': '3+ years',
};
const EQUIPMENT_TEXT: Record<Intake['equipment'], string> = {
  full_gym: 'Full gym', home_gym: 'Home gym', dumbbells: 'Dumbbells only', bodyweight: 'Bodyweight only',
};

export function goalText(i: Pick<Intake, 'goal'>): string { return GOAL_TEXT[i.goal]; }

/** The goal sentence the program generator reads (goalKind picks 'strength' from it for get_stronger). */
export function programGoal(i: Intake): string {
  return `${GOAL_TEXT[i.goal]}, ${i.daysPerWeek} days a week, about ${i.sessionMinutes} minutes a session`;
}

function injuryText(i: Intake): string | null {
  if (!i.injuries.length) return null;
  const sev = i.injurySeverity ? ` (${i.injurySeverity})` : '';
  const note = i.injuryNote?.trim() ? ` — ${i.injuryNote.trim()}` : '';
  return `${i.injuries.join(', ')}${sev}${note}`;
}

/** The v2 answer record profileFromAnswers understands, so v3 writes the same profile shape. */
export function answersFor(i: Intake): Record<string, string> {
  return {
    days: `${i.daysPerWeek} days`,
    age: EXPERIENCE_TEXT[i.experience],
    equipment: EQUIPMENT_TEXT[i.equipment],
    hurt: injuryText(i) ?? 'No',
    bw: `${Math.round(i.weightKg)} kg`,
    sessionLength: `${i.sessionMinutes} min`,
    sex: i.sex,
  };
}

export interface V3Targets {
  macros: { calories: number; proteinG: number; carbsG: number; fatG: number; fiberG: number | null };
  micros: Pick<MicroTarget, 'key' | 'label' | 'unit' | 'target'>[];
  /** The micronutrients that matter most for the goal, ranked, each with why and foods. */
  focus: FocusNutrient[];
}

/** What the micronutrient engine needs from the intake. */
export function nutritionInputFor(i: Intake, calorieTarget: number): GoalNutritionInput {
  return { goal: i.goal, sex: i.sex === 'unknown' ? null : i.sex, ageYears: i.ageYears, weightKg: i.weightKg, calorieTarget, trainingDaysPerWeek: i.daysPerWeek };
}

/** Daily macros + the micronutrients to meet, from the intake. Same engines as Fuel. */
export function targetsFor(i: Intake): V3Targets {
  const macros = quickTargets({ sex: i.sex, ageYears: i.ageYears, heightCm: i.heightCm, weightKg: i.weightKg, goal: QUICK_GOAL[i.goal], trainingDaysPerWeek: i.daysPerWeek });
  const { targets, focus } = goalNutrition(nutritionInputFor(i, macros.calories));
  return {
    macros: { calories: macros.calories, proteinG: macros.proteinG ?? 0, carbsG: macros.carbsG ?? 0, fatG: macros.fatG ?? 0, fiberG: macros.fiberG ?? null },
    micros: targets.targets.filter((t) => t.direction === 'meet').map(({ key, label, unit, target }) => ({ key, label, unit, target })),
    focus,
  };
}

/**
 * "Why this plan?" — each line traces a choice back to something the user
 * said. Deterministic, so it never claims a reason the intake didn't give.
 */
export function whyThisPlan(i: Intake, opts: { phases?: { name: string }[]; lastLift?: { name: string; e1rmKg: number } | null } = {}): string[] {
  const out: string[] = [];
  const split = i.daysPerWeek <= 3 ? 'full-body sessions' : i.daysPerWeek === 4 ? 'an upper/lower split' : 'a push/pull/legs rotation';
  out.push(`${i.daysPerWeek} days a week fits ${split}, each kept to about ${i.sessionMinutes} minutes.`);
  if (i.experience === 'new' || i.experience === 'under1') out.push('You\'re early in training, so loads start conservative and climb every week you hit your reps.');
  else out.push(`With ${EXPERIENCE_TEXT[i.experience].toLowerCase()} of training, progress comes from planned phases rather than adding weight every session.`);
  if (i.goal === 'lose_fat') out.push('You want to lose fat, so the plan keeps heavy lifting in to hold on to muscle while calories come down.');
  if (i.goal === 'build_muscle') out.push('You want to build muscle, so most work sits in the 6–12 rep range with enough weekly sets per muscle to grow.');
  if (i.goal === 'get_stronger') out.push('You want to get stronger, so the main lifts come first in each session at lower reps and longer rests.');
  if (i.goal === 'general') out.push('You want all-round fitness, so strength work is paired with conditioning you can recover from.');
  if (i.equipment !== 'full_gym') out.push(`Every exercise works with ${EQUIPMENT_TEXT[i.equipment].toLowerCase()}.`);
  const hurt = injuryText(i);
  if (hurt) out.push(`Exercises that load your ${i.injuries.join(' and ').toLowerCase()} are swapped or scaled, and I'll check in on it.`);
  if (opts.lastLift?.e1rmKg) out.push(`Your last ${opts.lastLift.name} sets your starting weights (about ${Math.round(opts.lastLift.e1rmKg)} kg estimated max).`);
  if (opts.phases && opts.phases.length > 1) out.push(`It runs in ${opts.phases.length} phases: ${opts.phases.map((p) => p.name).join(', ')}.`);
  return out;
}

/** Epley e1RM, capped at 10 reps for confidence (matches the diagnostic engine). */
export function e1rm(weightKg: number, reps: number): number {
  if (!(weightKg > 0) || !(reps > 0)) return 0;
  const r = Math.min(10, Math.round(reps));
  return r === 1 ? weightKg : Math.round(weightKg * (1 + r / 30) * 10) / 10;
}

/** New accounts get the first run for this long after sign-up; older ones never do. */
export const ONBOARDING_V3_WINDOW_DAYS = 14;

/** Whether this user should be routed into onboarding v3 (the /auth/me feature bit). */
export function onboardingV3Pending(available: boolean, user: { coachOnboardingDone?: boolean | null; createdAt?: Date | string | null }, now = Date.now()): boolean {
  if (!available || user.coachOnboardingDone) return false;
  const created = user.createdAt ? new Date(user.createdAt).getTime() : NaN;
  return Number.isFinite(created) && now - created <= ONBOARDING_V3_WINDOW_DAYS * 86_400_000;
}
