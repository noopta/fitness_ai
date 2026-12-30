import { describe, it, expect } from 'vitest';
import { DEMO_CATALOG } from '../src/exerciseDemoCatalog';
import {
  DEMO_COMMIT, DEMO_DATA_PATH, demoAliases, demoById, demoCommandScript, demoFor, demoKey, demoMistakeFor, demoPageUrl, demoPress, demoSex, demoView, readDemoEvent, readDemoHash,
} from '../src/exerciseDemo';

const id = (name: string) => demoFor(name)?.id ?? null;
const rows = DEMO_CATALOG.trim().split('\n').map((l) => l.split('|'));

describe('the catalogue', () => {
  it('is complete, with well-formed ids and mistakes', () => {
    expect(rows.length).toBe(680);
    expect(DEMO_COMMIT).toMatch(/^[0-9a-f]{40}$/);
    expect(DEMO_DATA_PATH).toBe(`/assets/exercise-3d/${DEMO_COMMIT}`);
    for (const [i] of rows) {
      expect(i).toMatch(/^[a-z0-9-]+$/);
      for (const m of demoById(i)!.mistakes) expect(m && m.id && m.region && m.label).toBeTruthy();
    }
  });

  it('gives every exercise its own key, so no name can land on the wrong one', () => {
    const seen = new Map<string, string>();
    for (const [i, name] of rows) {
      expect(seen.get(demoKey(name)), `${i} and ${seen.get(demoKey(name))}`).toBeUndefined();
      seen.set(demoKey(name), i);
    }
  });

  it('finds each exercise by its own name, apart from the two we use differently', () => {
    const other = rows.filter(([i, name]) => id(name) !== i).map(([i]) => i);
    expect(other).toEqual(['hamstring-curl', 'seated-calf-raise']);
  });

  it('has no alias to an exercise that does not exist', () => {
    for (const [name, to] of Object.entries(demoAliases())) expect(demoById(to), `${name} → ${to}`).not.toBeNull();
  });
});

describe('demoFor', () => {
  it.each([
    ['Back Squat', 'barbell-squat'],
    ['Bench Press', 'barbell-bench-press'],
    ['Romanian Deadlift (RDL)', 'barbell-romanian-deadlift'],
    ['Pull-up', 'pull-ups'],
    ['Pullups', 'pull-ups'],
    ['Barbell Row', 'barbell-bent-over-row'],
    ['DB lateral raises', 'dumbbell-lateral-raise'],
    ['1-Arm DB Row', 'dumbbell-single-arm-row'],
    ['Farmer’s Walk', 'dumbbell-farmer-carry'],
    ['Triceps Rope Pressdown', 'cable-rope-pushdown'],
    ['Skull Crusher (EZ bar)', 'ez-bar-skullcrusher'],
    ['45° Back Extension', 'machine-45-degree-back-extension'],
    ['Leg Curl (stability ball)', 'stability-ball-leg-curl'],
    ['Pendulum Squat', 'pendulum-squat-v-squat'],
  ])('%s → %s', (name, want) => expect(id(name)).toBe(want));

  it('drops a note that does not change the lift, and keeps one that does', () => {
    expect(id('Pull-ups (assisted if needed)')).toBe('pull-ups');
    expect(id('Leg Press (or Goblet Squat)')).toBe('machine-leg-press');
    expect(id('Goblet Squat (tempo 3-1-1)')).toBe('dumbbell-goblet-squat');
    expect(id('Front Squat (DB)')).toBe('dumbbell-front-squat');
    expect(id('Back Squat (box, as tolerated)')).toBeNull();
    expect(id('Romanian Deadlift (bodyweight)')).toBeNull();
    expect(id('Seated knee extensions (surgical side)')).toBeNull();
  });

  it('takes the first choice of two, and the lift from a typed set list', () => {
    expect(id('Pull-up or lat pulldown')).toBe('pull-ups');
    expect(id('Weighted dips: 70lbs x9, 70lbs x8')).toBe('parallel-bar-dips');
    expect(id('Superset: curl + skullcrusher')).toBeNull();
  });

  it('never guesses from a similar name', () => {
    // Near misses that a fuzzy match gets wrong.
    for (const name of ['Ab Wheel Rollout', 'Pin Press', 'Handstand Push-up', 'Bodyweight Skullcrusher', 'Push Press', 'Dumbbell Romanian Deadlift', 'Glute Ham Raise', 'Incline Cable Fly', 'Bouldering', 'Pike Compression']) expect(id(name), name).toBeNull();
    expect(id('Low to high cable fly')).toBe('cable-low-to-high-fly');
    expect(id('High to low cable fly')).toBe('cable-high-to-low-fly');
  });

  it('is safe with empty, odd and very long names', () => {
    for (const name of ['', '   ', '()', '🏋️', 'constructor', '__proto__', 'x'.repeat(5000), 'squat '.repeat(50)]) expect(demoFor(name)).toBeNull();
    expect(demoFor(null)).toBeNull();
    expect(demoFor(undefined)).toBeNull();
  });
});

describe('demoMistakeFor', () => {
  const at = (name: string, fault: string) => demoMistakeFor(demoFor(name), fault)?.label ?? null;
  it.each([
    ['Back Squat', 'Knees cave inward out of the hole.', 'Knees cave in'],
    ['Back Squat', 'Depth is inconsistent and shortens each rep.', 'Squat is too shallow'],
    ['Back Squat', 'Stops above parallel on every rep.', 'Squat is too shallow'],
    ['Barbell Curl', 'Elbows drift forward at the top.', 'Elbows drift forward'],
    ['Back Squat', 'Excessive forward lean, causing the chest to collapse.', 'Chest falls forward'],
    ['Deadlift', 'Significant rounding of the lower back under load.', 'Back rounds'],
    ['Romanian Deadlift', 'Lumbar spine rounds at the bottom.', 'Back rounds'],
    ['Barbell Bench Press', 'Hips lift completely off the bench during the press.', 'Hips come off the bench'],
    ['Barbell Bench Press', 'Elbows flare too wide at the bottom.', 'Elbows flare out'],
  ])('%s: %s', (name, fault, label) => expect(at(name, fault)).toBe(label));

  it('is null when the demo has nothing that shows the fault', () => {
    expect(at('Deadlift', 'Loose setup without pulling the slack out.')).toBeNull();
    expect(at('Deadlift', 'Hips shoot up much faster than the chest.')).toBeNull();
    expect(at('Barbell Bench Press', 'Weight is likely too heavy.')).toBeNull();
    // Words that also turn up in other faults must not lead to the wrong one.
    expect(at('Back Squat', 'Lower back rounds at the bottom, below parallel.')).toBeNull();
    expect(at('Back Squat', 'Feet not parallel.')).toBeNull();
    expect(at('Barbell Bench Press', 'Bar path is not parallel.')).toBeNull();
    expect(at('Barbell Curl', 'Elbows drift backward.')).toBeNull();
    expect(demoMistakeFor(null, 'Knees cave in')).toBeNull();
    expect(demoMistakeFor(demoFor('Back Squat'), null)).toBeNull();
  });
});

describe('the player page', () => {
  it('round-trips what to show through the fragment', () => {
    const url = demoPageUrl('https://axiomtraining.io', { id: 'barbell-squat', sex: 'female', mistake: 'knees' });
    expect(url).toBe('https://axiomtraining.io/exercise-demo.html#id=barbell-squat&sex=female&mistake=knees');
    expect(readDemoHash(new URL(url).hash)).toEqual({ id: 'barbell-squat', sex: 'female', mistake: 'knees' });
    expect(demoSex('unknown')).toBe('male');
  });

  it('rejects a fragment that is not a plain id, so it cannot reach another folder', () => {
    for (const h of ['', '#', '#sex=male', '#id=', '#id=../../x', '#id=a%2F..%2Fb', '#id=a/b', '#id=https://x.y', `#id=${'a'.repeat(200)}`]) expect(readDemoHash(h), h).toBeNull();
  });

  it('reads the messages it knows and nothing else', () => {
    expect(readDemoEvent('{"type":"error"}')).toEqual({ type: 'error' });
    expect(readDemoEvent('{"type":"muscle","index":2}')).toEqual({ type: 'muscle', index: 2 });
    expect(readDemoEvent(JSON.stringify({ type: 'ready', muscles: [{ name: 'Quads', share: 1 }, { name: 7 }], mistakes: [{ id: 'knees', region: 'knees', label: 'Knees cave in', x: 1 }, null] })))
      .toEqual({ type: 'ready', muscles: [{ name: 'Quads', share: 1 }], mistakes: [{ id: 'knees', region: 'knees', label: 'Knees cave in' }] });
    for (const bad of ['', 'x', 'null', '[]', '{"type":"muscle","index":-1}', '{"type":"muscle","index":"1"}', '{"type":"ready"}', '{"type":"other"}', 7, null, `"${'a'.repeat(30_000)}"`]) expect(readDemoEvent(bad)).toBeNull();
  });

  it('writes commands as data that cannot break out of the script', () => {
    const script = demoCommandScript({ type: 'compare', id: '</script>\u2028"+alert(1)', wrong: true });
    expect(script).not.toMatch(/[<>\u2028]/);
    const got: unknown[] = [];
    new Function('window', script.replace(/true;$/, ''))({ axiomDemo: { run: (c: unknown) => got.push(c) } });
    expect(got).toEqual([{ type: 'compare', id: '</script>\u2028"+alert(1)', wrong: true }]);
    expect(() => new Function('window', script)({})).not.toThrow();
  });
});

describe('demoPress', () => {
  const start = demoView('male');
  it('picks one muscle, and all of them again on a second press', () => {
    const one = demoPress(start, { muscle: 2 });
    expect(one).toEqual({ view: { ...start, muscle: 2 }, commands: [{ type: 'select', index: 2 }] });
    expect(demoPress(one.view, { muscle: 2 })).toEqual({ view: start, commands: [{ type: 'select', index: 0 }] });
  });
  it('shows a mistake, then the right way, then the whole lift', () => {
    const bad = demoPress({ ...start, muscle: 1 }, { mistake: 'knees' });
    expect(bad.view).toMatchObject({ muscle: 0, mistake: 'knees', wrong: true });
    expect(bad.commands).toEqual([{ type: 'select', index: 0 }, { type: 'compare', id: 'knees', wrong: true }]);
    const good = demoPress(bad.view, { wrong: false });
    expect(good).toEqual({ view: { ...bad.view, wrong: false }, commands: [{ type: 'compare', id: 'knees', wrong: false }] });
    expect(demoPress(good.view, { mistake: 'knees' }).view).toEqual(start);
  });
  it('leaves the mistake when a muscle is picked', () => {
    expect(demoPress(demoView('female', 'knees'), { muscle: 1 })).toEqual({
      view: { ...demoView('female'), muscle: 1 }, commands: [{ type: 'compare', id: null, wrong: false }, { type: 'select', index: 1 }],
    });
  });
  it('changes speed and body, and does nothing when there is nothing to change', () => {
    expect(demoPress(start, { slow: true })).toEqual({ view: { ...start, slow: true }, commands: [{ type: 'speed', value: 0.4 }] });
    expect(demoPress(start, { sex: 'female' }).commands).toEqual([{ type: 'sex', value: 'female' }]);
    expect(demoPress(start, { sex: 'male' }).commands).toEqual([]);
    expect(demoPress(start, { wrong: true })).toEqual({ view: start, commands: [] });
  });
});
