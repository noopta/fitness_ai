// Workouts logged in Axiom, shaped for Apple Health. The phone does the saving
// (HealthKit only exists there) and decides what's new; this says when each
// session was and what it burned.
//
// A log has a date and maybe a duration, not a start time. Someone logging on
// the day finished about when they saved it, so that's the end. A log for
// another day, or imported history, has no honest time of day: not exported.

import { PrismaClient } from '@prisma/client';
import { estimateWorkoutMinutes } from '../workoutCalories.js';
import { localDateOf } from './dayBurn.js';

const prisma = new PrismaClient();

export interface ExportedWorkout { id: string; start: string; end: string; kcal: number | null; activity: string }
interface LogRow { id: string; date: string; exercises: string; duration: number | null; caloriesBurnedKcal: number | null; logTrace: string | null; createdAt: Date }

const KINDS: [RegExp, string][] = [
  [/\b(run|running|jog|jogging|sprints?|treadmill)\b/i, 'run'],
  [/\b(walk|walking|hike|hiking)\b/i, 'walk'],
  [/\b(cycling|bike|biking|spin)\b/i, 'cycle'],
  [/\b(swim|swimming)\b/i, 'swim'],
  [/\b(yoga|pilates)\b/i, 'yoga'],
];
/** One kind when every exercise is that kind (a run logged on its own); anything mixed is strength. */
export function activityFor(names: string[]): string {
  const kinds = new Set(names.map((n) => (/\b(farmer'?s?|lunges?|suitcase|carry)\b/i.test(n) ? 'strength' : KINDS.find(([re]) => re.test(n))?.[1] ?? 'strength')));
  return kinds.size === 1 ? [...kinds][0] : 'strength';
}

/** Pure: the log as a Health workout, or null when we can't say when it happened. */
export function toHealthWorkout(log: LogRow, tz: string | null): ExportedWorkout | null {
  if (localDateOf(log.createdAt, tz) !== log.date) return null;
  try { if (JSON.parse(log.logTrace ?? '{}')?.via === 'import') return null; } catch { /* no trace: an ordinary log */ }
  let exercises: any[];
  try { exercises = JSON.parse(log.exercises); } catch { return null; }
  if (!Array.isArray(exercises) || !exercises.length) return null;
  const minutes = Math.min(300, Math.max(1, Math.round(log.duration || estimateWorkoutMinutes(exercises))));
  return {
    id: log.id,
    start: new Date(log.createdAt.getTime() - minutes * 60_000).toISOString(),
    end: log.createdAt.toISOString(),
    kcal: log.caloriesBurnedKcal && log.caloriesBurnedKcal > 0 ? log.caloriesBurnedKcal : null,
    activity: activityFor(exercises.map((e) => String(e?.name ?? ''))),
  };
}

export async function exportWorkouts(userId: string, since: Date): Promise<ExportedWorkout[]> {
  const [u, logs] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } }),
    prisma.workoutLog.findMany({
      where: { userId, createdAt: { gte: since } }, orderBy: { createdAt: 'asc' }, // no limit: a missing row reads as a deleted workout
      select: { id: true, date: true, exercises: true, duration: true, caloriesBurnedKcal: true, logTrace: true, createdAt: true },
    }),
  ]);
  return logs.map((l) => toHealthWorkout(l, u?.timezone ?? null)).filter((w): w is ExportedWorkout => !!w);
}
