// Getting started — the first-weeks checklist on Home.
//
// Five things that make Axiom click, each marked done from real data (never a
// "seen" flag), so the list can't claim progress the user didn't make:
//   plan     — a saved program, or the user chose freestyle in onboarding
//   meal     — any logged meal
//   workout  — any logged workout
//   coach    — any message the user sent Anakin
//   notify   — a push token on file
// Shown for the first GETTING_STARTED_DAYS after signup and only while
// something is left; the phone can also hide it for good.

export const GETTING_STARTED_DAYS = 21;

export type StepKey = 'plan' | 'meal' | 'workout' | 'coach' | 'notify';

export interface GettingStartedFacts {
  createdAt: Date | string | null | undefined;
  hasProgram: boolean;
  choseFreestyle: boolean;
  meals: number;
  workouts: number;
  coachMessages: number;
  hasPushToken: boolean;
}

export interface Step {
  key: StepKey;
  title: string;
  sub: string;
  done: boolean;
}

export interface GettingStarted {
  show: boolean;
  done: number;
  of: number;
  steps: Step[];
}

/** Pure: the checklist for these facts. */
export function gettingStarted(f: GettingStartedFacts, now = Date.now()): GettingStarted {
  const steps: Step[] = [
    { key: 'plan', title: 'Set up your training', sub: 'A plan built around you, or freestyle and I learn as you log', done: f.hasProgram || f.choseFreestyle },
    { key: 'meal', title: 'Log a meal', sub: 'Snap a photo or describe it. I pull out the micronutrients', done: f.meals > 0 },
    { key: 'workout', title: 'Log a workout', sub: 'Your starting weights come from what you lift', done: f.workouts > 0 },
    { key: 'coach', title: 'Ask Anakin anything', sub: 'Food to grab, a swap for a sore shoulder, what to do today', done: f.coachMessages > 0 },
    { key: 'notify', title: 'Turn on notifications', sub: 'Only when there is something worth saying', done: f.hasPushToken },
  ];
  const done = steps.filter((s) => s.done).length;
  const created = f.createdAt ? new Date(f.createdAt).getTime() : NaN;
  const recent = Number.isFinite(created) && now - created <= GETTING_STARTED_DAYS * 86_400_000;
  return { show: recent && done < steps.length, done, of: steps.length, steps };
}

/** The freestyle choice saved by onboarding v3 (coachProfile JSON string or object). */
export function choseFreestyle(coachProfile: unknown): boolean {
  try {
    const p = typeof coachProfile === 'string' ? JSON.parse(coachProfile) : coachProfile;
    return (p as any)?.onboardingV3?.trainMode === 'freestyle';
  } catch {
    return false;
  }
}
