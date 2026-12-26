// Onboarding v3 ("Halo") — the step machine and the intake, kept pure so the
// screen only renders. Mirrors backend/src/services/onboardingV3.ts (intakeSchema).

export type Goal = 'lose_fat' | 'build_muscle' | 'get_stronger' | 'general';
export type Experience = 'new' | 'under1' | '1to3' | '3plus';
export type Equipment = 'full_gym' | 'home_gym' | 'dumbbells' | 'bodyweight';
export type Sex = 'male' | 'female' | 'unknown';

export interface Intake {
  goal: Goal | null;
  experience: Experience | null;
  sex: Sex;
  ageYears: number;
  heightCm: number;
  weightKg: number;
  daysPerWeek: number;
  sessionMinutes: number;
  equipment: Equipment | null;
  injuries: string[];
  injurySeverity?: 'mild' | 'moderate' | 'severe';
  injuryNote?: string;
}

export const initialIntake: Intake = {
  goal: null, experience: null, sex: 'unknown', ageYears: 28, heightCm: 172, weightKg: 75,
  daysPerWeek: 3, sessionMinutes: 45, equipment: null, injuries: [],
};

export const STEPS = ['welcome', 'goal', 'exp', 'about', 'week', 'equip', 'place', 'injury', 'summary', 'last', 'trainPath', 'dietPath', 'build', 'reveal'] as const;
export type Step = (typeof STEPS)[number];

/** The four-part spine shown at the top: You · Plan · Try it · Go. */
export function spineIndex(step: Step): number {
  const i = STEPS.indexOf(step);
  if (i <= STEPS.indexOf('summary')) return 0;
  if (i <= STEPS.indexOf('dietPath')) return 1;
  if (step === 'build') return 2;
  return 3;
}

export function next(step: Step): Step { return STEPS[Math.min(STEPS.length - 1, STEPS.indexOf(step) + 1)]; }
export function prev(step: Step): Step { return STEPS[Math.max(0, STEPS.indexOf(step) - 1)]; }

/** Can the user leave this intake step? (Practice steps are always skippable.) */
export function canContinue(step: Step, i: Intake): boolean {
  if (step === 'goal') return !!i.goal;
  if (step === 'exp') return !!i.experience;
  if (step === 'equip') return !!i.equipment;
  return true;
}

export const GOAL_OPTIONS: { key: Goal; label: string; sub: string }[] = [
  { key: 'lose_fat', label: 'Lose fat', sub: 'Lean out and keep your strength' },
  { key: 'build_muscle', label: 'Build muscle', sub: 'Add size where you want it' },
  { key: 'get_stronger', label: 'Get stronger', sub: 'Move more weight on the big lifts' },
  { key: 'general', label: 'Get fit and healthy', sub: 'Feel better, move better' },
];
export const EXPERIENCE_OPTIONS: { key: Experience; label: string; sub: string }[] = [
  { key: 'new', label: 'Brand new', sub: 'I\'m just starting' },
  { key: 'under1', label: 'Under a year', sub: 'I know the basics' },
  { key: '1to3', label: '1–3 years', sub: 'I train regularly' },
  { key: '3plus', label: '3+ years', sub: 'I know my numbers' },
];
export const EQUIPMENT_OPTIONS: { key: Equipment; label: string; sub: string }[] = [
  { key: 'full_gym', label: 'Full gym', sub: 'Barbells, machines, cables' },
  { key: 'home_gym', label: 'Home gym', sub: 'Rack, barbell, some dumbbells' },
  { key: 'dumbbells', label: 'Dumbbells only', sub: 'A pair or an adjustable set' },
  { key: 'bodyweight', label: 'Bodyweight', sub: 'No equipment' },
];
export const INJURY_TAGS = ['Lower back', 'Knee', 'Shoulder', 'Hip', 'Elbow', 'Wrist', 'Neck', 'Ankle'];
export const LIFTS = ['Squat', 'Bench press', 'Deadlift', 'Overhead press', 'Pull-up', 'Leg press'];

/** One line of acknowledgement per answer — Anakin reacting, not a form saying "saved". */
export function ack(step: Step, i: Intake): string | null {
  if (step === 'goal' && i.goal) return ({ lose_fat: 'Good. We\'ll keep your strength while the fat comes off.', build_muscle: 'Good. We\'ll train for size and eat to grow.', get_stronger: 'Good. The big lifts come first.', general: 'Good. Strength plus conditioning you can keep up.' } as const)[i.goal];
  if (step === 'exp' && i.experience) return i.experience === 'new' || i.experience === 'under1' ? 'Then we start simple and build fast.' : 'Then we\'ll plan in phases.';
  if (step === 'injury') return i.injuries.length ? `Noted. I'll work around your ${i.injuries.join(' and ').toLowerCase()}.` : null;
  return null;
}

/** Body for the backend; null when a required answer is missing. */
export function intakeBody(i: Intake) {
  if (!i.goal || !i.experience || !i.equipment) return null;
  return {
    goal: i.goal, experience: i.experience, sex: i.sex, ageYears: Math.round(i.ageYears),
    heightCm: Math.round(i.heightCm), weightKg: Math.round(i.weightKg * 10) / 10,
    daysPerWeek: i.daysPerWeek, sessionMinutes: i.sessionMinutes, equipment: i.equipment,
    injuries: i.injuries, ...(i.injuries.length && i.injurySeverity ? { injurySeverity: i.injurySeverity } : {}),
    ...(i.injuryNote?.trim() ? { injuryNote: i.injuryNote.trim().slice(0, 200) } : {}),
  };
}

export function cmToFtIn(cm: number): { ft: number; inch: number } {
  const total = Math.round(cm / 2.54);
  return { ft: Math.floor(total / 12), inch: total % 12 };
}
export function heightLabel(cm: number, imperial: boolean): string {
  if (!imperial) return `${Math.round(cm)} cm`;
  const { ft, inch } = cmToFtIn(cm);
  return `${ft}′${inch}″`;
}

/** Epley, capped at 10 reps — same as the server and the diagnostic engine. */
export function e1rm(weight: number, reps: number): number {
  if (!(weight > 0) || !(reps > 0)) return 0;
  const r = Math.min(10, Math.round(reps));
  return r === 1 ? weight : Math.round(weight * (1 + r / 30));
}

/** YYYY-MM-DD in the device's local day, `daysAgo` days back. */
export function localDate(daysAgo = 0, now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export interface MicroTarget { key: string; label: string; unit: string; target: number }
export interface MicroRow { key: string; label: string; unit: string; value: number; pct: number }

/** A meal's micronutrients as a share of the day's target, biggest first. */
export function microRows(nutrients: Record<string, unknown> | null | undefined, targets: MicroTarget[]): MicroRow[] {
  if (!nutrients) return [];
  return targets
    .map((t) => {
      const v = Number((nutrients as any)[t.key]);
      return { key: t.key, label: t.label, unit: t.unit, value: Number.isFinite(v) ? v : 0, pct: t.target > 0 && Number.isFinite(v) ? Math.round((v / t.target) * 100) : 0 };
    })
    .filter((r) => r.value > 0)
    .sort((a, b) => b.pct - a.pct);
}
