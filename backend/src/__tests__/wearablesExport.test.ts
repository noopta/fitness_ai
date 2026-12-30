import { describe, it, expect, vi } from 'vitest';

vi.mock('@prisma/client', () => ({ PrismaClient: vi.fn(function (this: any) {}) }));

import { toHealthWorkout, activityFor } from '../services/wearables/exportWorkouts.js';

const log = (over: any = {}) => ({ id: 'l1', date: '2026-12-29', exercises: JSON.stringify([{ name: 'Barbell Squat', sets: 5, reps: '5' }]), duration: 60, caloriesBurnedKcal: 350, logTrace: null, createdAt: new Date('2026-12-30T01:30:00Z'), ...over });

describe('Axiom workouts for Apple Health', () => {
  it('ends when it was logged, on their local day', () => {
    expect(toHealthWorkout(log(), 'America/Toronto')).toEqual({ id: 'l1', start: '2026-12-30T00:30:00.000Z', end: '2026-12-30T01:30:00.000Z', kcal: 350, activity: 'strength' });
  });
  it('estimates the length from the sets when they gave none', () => {
    const w = toHealthWorkout(log({ duration: null }), 'America/Toronto')!;
    expect((Date.parse(w.end) - Date.parse(w.start)) / 60_000).toBe(15); // 5 heavy sets at 3 min
  });
  it('skips days it can\'t place in time, imports, and unreadable logs', () => {
    expect(toHealthWorkout(log({ date: '2026-12-27' }), 'America/Toronto')).toBeNull();
    expect(toHealthWorkout(log({ logTrace: '{"via":"import"}' }), 'America/Toronto')).toBeNull();
    expect(toHealthWorkout(log({ exercises: 'x' }), 'America/Toronto')).toBeNull();
    expect(toHealthWorkout(log({ exercises: '[]' }), 'America/Toronto')).toBeNull();
  });
  it('names the kind only when the whole session is that kind', () => {
    expect(activityFor(['Easy Run'])).toBe('run');
    expect(activityFor(['Crunches'])).toBe('strength');
    expect(activityFor(['Walking Lunges'])).toBe('strength');
    expect(activityFor(["Farmer's Walk"])).toBe('strength');
    expect(activityFor(['Bench Press', 'Treadmill'])).toBe('strength');
  });
});
