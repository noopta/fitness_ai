// The whole workout, before and during a session (Dec 2026).
import { describe, it, expect } from 'vitest';
import { initialWorkout, workoutReducer, defaultRules, skipExercise, sessionOutline, workingLoad, loadLabel, type PlanExercise, type WorkoutState, type Rating } from '../src/workout';

const plan: PlanExercise[] = [
  { name: 'Bench Press', sets: 2, reps: 5, load: 185, rest: 120, cue: null, kind: 'weighted' },
  { name: 'Pull-up', sets: 2, reps: 8, load: null, rest: 60, cue: null, kind: 'bodyweight' },
  { name: 'Cable Row', sets: 3, reps: 12, load: null, rest: 60, cue: null, kind: 'weighted' },
];
const rules = defaultRules('lbs');
const rate = (s: WorkoutState, rating: Rating, p = plan) => workoutReducer(s, { type: 'rate', rating, now: 1, plan: p, rules });

describe('sessionOutline', () => {
  it('lists every lift before the session starts, none current', () => {
    const o = sessionOutline(initialWorkout(plan), plan);
    expect(o.map((r) => r.name)).toEqual(['Bench Press', 'Pull-up', 'Cable Row']);
    expect(o.every((r) => r.status === 'next' && r.done === 0)).toBe(true);
    expect(o[0]).toMatchObject({ sets: 2, reps: 5, load: 185 });
  });

  it('marks what is done, what is on now and what each set was', () => {
    let s = workoutReducer(initialWorkout(plan), { type: 'begin', now: 0 });
    s = rate(s, 'miss'); // resting before set 2, load dropped
    let o = sessionOutline(s, plan);
    expect(o[0]).toMatchObject({ status: 'current', done: 1, load: 175, logged: [{ load: 185, reps: 5, missed: true }] });
    s = rate(workoutReducer(s, { type: 'rest_skip' }), 'easy');
    o = sessionOutline(s, plan);
    expect(o.map((r) => r.status)).toEqual(['done', 'current', 'next']);
  });

  it('shows the reps they changed to, not the plan', () => {
    let s = workoutReducer(initialWorkout(plan), { type: 'begin', now: 0 });
    s = workoutReducer(s, { type: 'adjust_reps', delta: 2 });
    expect(sessionOutline(s, plan)[0].reps).toBe(7);
  });

  it('follows a lift put off for later, and reads old drafts without kind or reps', () => {
    const s = workoutReducer(initialWorkout(plan), { type: 'begin', now: 0 });
    const r = skipExercise(plan, s, 0, 'later', 5);
    expect(sessionOutline(r.state, r.plan).map((x) => [x.name, x.status])).toEqual([['Pull-up', 'current'], ['Cable Row', 'next'], ['Bench Press', 'next']]);
    const old = sessionOutline({ ...s, reps: undefined }, [{ ...plan[1], kind: undefined }]);
    expect(old[0]).toMatchObject({ reps: 8, kind: 'bodyweight' });
  });
});

describe('workingLoad and loadLabel', () => {
  const lb = (kg: number) => kg * 2.20462;
  it('takes the target over the last top set, rounded to the plates', () => {
    expect(workingLoad({ target: { targetWeightKg: 100 }, exposures: [{ top: { weightKg: 80 } }] }, lb, 5)).toBe(220);
    expect(workingLoad({ target: null, exposures: [{ top: { weightKg: 80 } }] }, lb, 5)).toBe(175);
  });
  it('is null with no history, never 0', () => {
    expect(workingLoad(null, lb, 5)).toBeNull();
    expect(workingLoad({ target: null, exposures: [] }, lb, 5)).toBeNull();
    expect(workingLoad({ target: { targetWeightKg: 0.5 } }, lb, 5)).toBeNull();
  });
  it('words the weight', () => {
    expect(loadLabel(185, 'weighted', 'lbs')).toBe('185 lbs');
    expect(loadLabel(null, 'weighted', 'lbs')).toBeNull();
    expect(loadLabel(null, 'bodyweight', 'kg')).toBe('Bodyweight');
    expect(loadLabel(10, 'bodyweight', 'kg')).toBe('Bodyweight + 10 kg');
    expect(loadLabel(null, 'either', 'kg')).toBeNull();
  });
});
