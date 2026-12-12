import { describe, it, expect } from 'vitest';
import { combineBurn, activityLabel, localDateOf, type WatchWorkout } from '../services/wearables/dayBurn.js';

const w = (activityType: string, activeKcal: number, provider = 'apple_health'): WatchWorkout => ({ activityType, activeKcal, startAt: new Date('2026-12-12T15:00:00Z'), provider });
const week = (n: number) => Array.from({ length: 10 }, () => n);

describe('combineBurn: logged workouts + Apple Health / Fitbit', () => {
  it('logged workout only: unchanged from before (estimate, its title)', () => {
    const b = combineBurn({ loggedKcal: 250, loggedTitle: 'Upper A', watchWorkouts: [], todayActiveKcal: null, usualActiveKcal: [] });
    expect(b).toMatchObject({ kcal: 250, label: 'Upper A', source: 'logged' });
  });

  it('a watch run with nothing logged reaches the burn line (the user report)', () => {
    const b = combineBurn({ loggedKcal: 0, loggedTitle: null, watchWorkouts: [w('HKWorkoutActivityTypeRunning', 412)], todayActiveKcal: null, usualActiveKcal: [] });
    expect(b.kcal).toBe(412);
    expect(b.label).toBe('Running (Apple Health)');
    expect(b.source).toBe('watch');
  });

  it('a lift logged in Axiom and measured by the watch counts once, at the larger number', () => {
    const b = combineBurn({ loggedKcal: 240, loggedTitle: 'Lower B', watchWorkouts: [w('traditionalStrengthTraining', 310)], todayActiveKcal: null, usualActiveKcal: [] });
    expect(b.kcal).toBe(310);
    expect(b.parts).toMatchObject({ logged: 240, watchStrength: 310, watchOther: 0 });
    expect(b.label).toBe('Lower B (Apple Health)');
  });

  it('a logged lift plus a separate watch run add up', () => {
    const b = combineBurn({ loggedKcal: 240, loggedTitle: 'Lower B', watchWorkouts: [w('running', 300)], todayActiveKcal: null, usualActiveKcal: [] });
    expect(b.kcal).toBe(540);
    expect(b.label).toBe('Lower B + Running (Apple Health)');
    expect(b.source).toBe('mixed');
  });

  it('only movement above the usual day counts, and only with 7+ days of history', () => {
    const busy = combineBurn({ loggedKcal: 0, loggedTitle: null, watchWorkouts: [], todayActiveKcal: 900, usualActiveKcal: week(500) });
    expect(busy).toMatchObject({ kcal: 400, label: 'Extra activity (Apple Health)' });
    const usual = combineBurn({ loggedKcal: 0, loggedTitle: null, watchWorkouts: [], todayActiveKcal: 480, usualActiveKcal: week(500) });
    expect(usual.kcal).toBe(0);
    const newUser = combineBurn({ loggedKcal: 0, loggedTitle: null, watchWorkouts: [], todayActiveKcal: 900, usualActiveKcal: [500, 500] });
    expect(newUser.kcal).toBe(0);
  });

  it("the watch workout's calories aren't counted again as extra activity", () => {
    const b = combineBurn({ loggedKcal: 0, loggedTitle: null, watchWorkouts: [w('running', 400)], todayActiveKcal: 950, usualActiveKcal: week(500) });
    expect(b.parts.extraActivity).toBe(50);
    expect(b.kcal).toBe(450);
  });

  it('nothing at all → zero and no label', () => {
    expect(combineBurn({ loggedKcal: 0, loggedTitle: null, watchWorkouts: [], todayActiveKcal: null, usualActiveKcal: [] })).toMatchObject({ kcal: 0, label: null, source: 'none' });
  });

  it('labels Fitbit data as Fitbit', () => {
    expect(combineBurn({ loggedKcal: 0, loggedTitle: null, watchWorkouts: [w('walking', 120, 'google_health')], todayActiveKcal: null, usualActiveKcal: [] }).label).toBe('Walking (Fitbit)');
  });
});

describe('helpers', () => {
  it('activityLabel', () => {
    expect(activityLabel('HKWorkoutActivityTypeRunning')).toBe('Running');
    expect(activityLabel('traditionalStrengthTraining')).toBe('Traditional strength training');
    expect(activityLabel('37')).toBe('Workout');
    expect(activityLabel(null)).toBe('Workout');
  });
  it('localDateOf uses the user zone', () => {
    const late = new Date('2026-12-13T03:30:00Z'); // 10:30 pm Dec 12 in New York
    expect(localDateOf(late, 'America/New_York')).toBe('2026-12-12');
    expect(localDateOf(late, null)).toBe('2026-12-13');
  });
});
