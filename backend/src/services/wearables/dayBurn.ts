// Today's calories burned for the Fuel target line (N-07), from logged workouts
// AND what Apple Health / Fitbit measured.
//
// Before this, the burn line only counted workouts logged in Axiom (an estimate
// from sets and reps), so a run recorded on an Apple Watch, or a lift the Watch
// measured, never reached calorie tracking (user report, Dec 2026).
//
// Rules (conservative, never double-count):
//  - A strength-type watch workout is the same session as the lift logged in
//    Axiom: take the larger of the two (the watch's measured number usually),
//    never both.
//  - Any other watch workout (run, walk, cycle, swim…) adds on top.
//  - Movement outside workouts: daily targets already assume a typical day, so
//    only active calories ABOVE the user's usual day count (today's active kcal
//    minus today's watch-workout kcal minus the median of the last 28 days),
//    once at least 7 days of history exist.
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

export interface WatchWorkout { activityType: string | null; activeKcal: number | null; startAt: Date; provider: string }
export interface BurnParts { logged: number; watchStrength: number; watchOther: number; extraActivity: number }
export interface DayBurn { kcal: number; label: string | null; parts: BurnParts; source: 'logged' | 'watch' | 'mixed' | 'none' }

const STRENGTH = /strength|functional|traditional|cross ?training|hiit|high ?intensity|core/i;
const PROVIDER: Record<string, string> = { apple_health: 'Apple Health', google_health: 'Fitbit' };

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};

/** Human label for a HealthKit / Google activity type: "HKWorkoutActivityTypeRunning" → "Running". */
export function activityLabel(t: string | null | undefined): string {
  const raw = String(t ?? '').replace(/^HKWorkoutActivityType/, '').replace(/[_-]+/g, ' ').trim();
  if (!raw || /^\d+$/.test(raw)) return 'Workout';
  const spaced = raw.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Pure: combine the day's sources into one burn number and a label. */
export function combineBurn(input: {
  loggedKcal: number; loggedTitle: string | null;
  watchWorkouts: WatchWorkout[];
  todayActiveKcal: number | null;
  usualActiveKcal: number[]; // previous days' daily active kcal (same provider), any order
}): DayBurn {
  const strength = input.watchWorkouts.filter((w) => STRENGTH.test(w.activityType ?? ''));
  const other = input.watchWorkouts.filter((w) => !STRENGTH.test(w.activityType ?? ''));
  const sum = (ws: WatchWorkout[]) => ws.reduce((n, w) => n + Math.max(0, w.activeKcal ?? 0), 0);
  const watchStrength = Math.round(sum(strength));
  const watchOther = Math.round(sum(other));
  const logged = Math.round(Math.max(0, input.loggedKcal));
  const workoutKcal = Math.max(logged, watchStrength) + watchOther;

  let extraActivity = 0;
  const history = input.usualActiveKcal.filter((n) => Number.isFinite(n) && n >= 0);
  if (input.todayActiveKcal != null && history.length >= 7) {
    extraActivity = Math.max(0, Math.round(input.todayActiveKcal - (watchStrength + watchOther) - median(history)));
  }
  const kcal = workoutKcal + extraActivity;
  const provider = PROVIDER[input.watchWorkouts[0]?.provider ?? ''] ?? 'Apple Health';
  const watchUsed = watchStrength > logged || watchOther > 0 || extraActivity > 0;
  const source: DayBurn['source'] = kcal === 0 ? 'none' : !watchUsed ? 'logged' : logged > 0 ? 'mixed' : 'watch';

  const bits: string[] = [];
  if (logged > 0 || watchStrength > 0) bits.push(input.loggedTitle ?? (strength[0] ? activityLabel(strength[0].activityType) : 'Workout'));
  for (const w of other) { const l = activityLabel(w.activityType); if (!bits.includes(l)) bits.push(l); }
  if (extraActivity > 0) bits.push('extra activity');
  let label: string | null = bits.length ? bits.join(' + ') : null;
  if (label && watchUsed) label = `${label} (${provider})`;
  if (label) label = label.charAt(0).toUpperCase() + label.slice(1);
  return { kcal, label, parts: { logged, watchStrength, watchOther, extraActivity }, source };
}

/** The local YYYY-MM-DD of an instant in a zone (UTC when the zone is unknown). */
export function localDateOf(d: Date, tz: string | null): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz ?? 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); }
  catch { return d.toISOString().slice(0, 10); }
}

/** Load the day's watch data and combine it with the logged workouts' estimate. */
export async function dayBurn(userId: string, date: string, tz: string | null, logs: { title: string | null; caloriesBurnedKcal: number | null }[]): Promise<DayBurn> {
  const loggedKcal = logs.reduce((s, l) => s + (l.caloriesBurnedKcal ?? 0), 0);
  const loggedTitle = logs.find((l) => (l.caloriesBurnedKcal ?? 0) > 0)?.title ?? null;
  const day = Date.parse(`${date}T12:00:00Z`);
  const [rawWorkouts, days] = await Promise.all([
    prisma.wearableWorkout.findMany({
      where: { userId, provider: { not: 'simulator' }, startAt: { gte: new Date(day - 36 * 3600_000), lte: new Date(day + 36 * 3600_000) } },
      select: { activityType: true, activeKcal: true, startAt: true, provider: true },
    }).catch(() => []),
    prisma.wearableDay.findMany({
      where: { userId, provider: { not: 'simulator' }, date: { gte: new Date(day - 28 * 86_400_000).toISOString().slice(0, 10), lte: date } },
      select: { date: true, activeKcal: true, provider: true },
    }).catch(() => []),
  ]);
  const watchWorkouts = (rawWorkouts as WatchWorkout[]).filter((w) => localDateOf(w.startAt, tz) === date);
  // One provider for the daily totals (the one that reported today), so Apple and Fitbit never add up.
  const today = (days as { date: string; activeKcal: number | null; provider: string }[]).find((d) => d.date === date && d.activeKcal != null);
  const usual = today ? (days as any[]).filter((d) => d.provider === today.provider && d.date < date && d.activeKcal != null).map((d) => d.activeKcal as number) : [];
  return combineBurn({ loggedKcal, loggedTitle, watchWorkouts, todayActiveKcal: today?.activeKcal ?? null, usualActiveKcal: usual });
}
