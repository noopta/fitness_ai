import { describe, it, expect } from 'vitest';
import { validateSurface, resolveValue, resolveAction, declaredActions, catalogForPrompt, AXIOM_CATALOG_ID, TONE_COLORS, MACRO_COLORS, TONES, MACROS, type Surface, type A2uiComponent } from '../src/genui';

const surface = (components: A2uiComponent[], dataModel?: Record<string, unknown>): Surface => ({ surfaceId: 'w1', catalogId: AXIOM_CATALOG_ID, components, ...(dataModel ? { dataModel } : {}) });
const paths = (s: Surface) => validateSurface(s).map((e) => e.path);

// The three free-form examples on the design canvas, as the agent would send them.
const PROTEIN_SPLIT = surface([
  { id: 'root', component: 'Widget', tone: 'fuel', shell: 'raised', label: 'Protein across your day', child: 'body' },
  { id: 'body', component: 'Column', children: ['total', 'm0', 'm1', 'go'] },
  { id: 'total', component: 'Meter', label: 'Planned', value: { '@call': 'sum', args: { a: { '@path': '/meals/0' }, b: { '@path': '/meals/1' } } }, max: 180, unit: 'g', macro: 'protein' },
  { id: 'm0', component: 'Dial', label: 'Breakfast', value: { '@path': '/meals/0' }, min: 0, max: 120, step: 5, unit: 'g' },
  { id: 'm1', component: 'Dial', label: 'Dinner', value: { '@path': '/meals/1' }, min: 0, max: 120, step: 5, unit: 'g', presets: [30, 40, 50] },
  { id: 'go_t', component: 'Text', text: 'Use this split' },
  { id: 'go', component: 'Button', variant: 'primary', child: 'go_t', action: { event: { name: 'use_split', context: { breakfast: { '@path': '/meals/0' }, dinner: { '@path': '/meals/1' } } } } },
], { meals: [40, 55] });

const TRAVEL = surface([
  { id: 'root', component: 'Widget', tone: 'train', child: 'body' },
  { id: 'body', component: 'Column', children: ['kit', 'n', 'go'] },
  { id: 'kit', component: 'Chips', multi: true, label: 'What does the gym have?', options: [{ label: 'Dumbbells', value: 'db' }, { label: 'Bench', value: 'bench' }], value: { '@path': '/kit' } },
  { id: 'n', component: 'Chips', label: 'Sessions', options: [{ label: '3', value: '3' }, { label: '4', value: '4' }], value: { '@path': '/n' } },
  { id: 'go_t', component: 'Text', text: 'Build my travel week' },
  { id: 'go', component: 'HoldButton', child: 'go_t', action: { event: { name: 'build_travel_week', context: { kit: { '@path': '/kit' }, sessions: { '@path': '/n' } } } } },
], { kit: ['db'], n: ['3'] });

const CUT = surface([
  { id: 'root', component: 'Widget', tone: 'body', shell: 'hero', child: 'body' },
  { id: 'body', component: 'Column', children: ['proj', 'pick', 'stats', 'tl', 'rpe', 'ring', 'macros'] },
  { id: 'proj', component: 'Scrubber', unit: 'kg', series: [{ name: 'Cut now', points: [84, 83.4, 82.6] }, { name: 'After meet', points: [84, 84, 83], dashed: true }], marker: { at: 1, label: 'Meet' } },
  { id: 'pick', component: 'ChoiceCard', value: { '@path': '/pick' }, options: [{ value: 'now', title: 'Cut now', stat: '−3.8 kg', bars: [3, 2, 1] }, { value: 'after', title: 'After the meet', stat: '−4.0 kg' }] },
  { id: 'stats', component: 'StatGrid', stats: [{ label: 'Weeks', value: 12 }, { label: 'Per week', value: '−0.3 kg', delta: 'steady' }] },
  { id: 'tl', component: 'Timeline', steps: [{ label: 'Meet', state: 'current' }, { label: 'Cut', state: 'next' }] },
  { id: 'rpe', component: 'EffortScale', label: 'How hungry can you stand?', value: { '@path': '/hunger' }, words: ['', 'Barely'] },
  { id: 'ring', component: 'Ring', rings: [{ label: 'Sleep', value: 62, max: 100, tone: 'recover' }], center: '78' },
  { id: 'macros', component: 'MacroBars', rows: [{ macro: 'protein', have: 120, add: 40, goal: 180 }, { macro: 'calories', have: 1500, goal: 2400, plan: 500 }] },
], { pick: ['after'], hunger: 5 });

describe('widget primitives', () => {
  it('accepts the canvas examples', () => {
    expect(validateSurface(PROTEIN_SPLIT)).toEqual([]);
    expect(validateSurface(TRAVEL)).toEqual([]);
    expect(validateSurface(CUT)).toEqual([]);
  });
  it('sum adds bound numbers, for meters that track inputs', () => {
    expect(resolveValue(PROTEIN_SPLIT.components[2].value as any, PROTEIN_SPLIT.dataModel)).toBe('95');
  });
  it('sum takes arguments a-h only (renderers check them by name)', () => {
    const m = (args: Record<string, unknown>) => surface([{ id: 'root', component: 'Column', children: ['m', 'c'] }, { id: 'm', component: 'Meter', label: 'x', value: { '@call': 'sum', args }, max: 10 }, { id: 'c', component: 'Chips', options: [{ label: 'a', value: 'a' }], value: { '@path': '/c' } }]);
    expect(validateSurface(m({ a: 1, h: { '@path': '/x' } }))).toEqual([]);
    expect(paths(m({ breakfast: 1 }))).toContain('/components/1/value');
  });
  it('a HoldButton fires a declared event with its bound values, like a Button', () => {
    const go = TRAVEL.components.find((c) => c.id === 'go')!;
    expect(declaredActions(TRAVEL).get('build_travel_week')?.components).toEqual(['go']);
    expect(resolveAction(go.action as any, TRAVEL.dataModel)).toEqual({ name: 'build_travel_week', userMessage: null, context: { kit: '["db"]', sessions: '["3"]' } });
  });
  it('a HoldButton label must be literal Text, like a Button (the server sends it as their words)', () => {
    const s = surface([{ id: 'root', component: 'HoldButton', child: 'l', action: { event: { name: 'x' } } }, { id: 'l', component: 'Text', text: { '@path': '/t' } }]);
    expect(paths(s)).toContain('/components/0/child');
  });
  it('Widget is only ever the root', () => {
    const s = surface([{ id: 'root', component: 'Column', children: ['w'] }, { id: 'w', component: 'Widget', child: 'b' }, { id: 'b', component: 'Ring', rings: [{ label: 'a', value: 1, max: 2 }] }]);
    expect(validateSurface(s).some((e) => e.code === 'UNALLOWED_CHILD' && e.path === '/components/1/component')).toBe(true);
  });
  it('refuses unknown tones, shells and macros (the catalog owns color)', () => {
    expect(paths(surface([{ id: 'root', component: 'Widget', tone: '#ff0000', child: 'r' }, { id: 'r', component: 'Ring', rings: [{ label: 'a', value: 1, max: 2 }] }]))).toContain('/components/0/tone');
    expect(paths(surface([{ id: 'root', component: 'Widget', shell: 'glass', child: 'r' }, { id: 'r', component: 'Ring', rings: [{ label: 'a', value: 1, max: 2 }] }]))).toContain('/components/0/shell');
    expect(paths(surface([{ id: 'root', component: 'MacroBars', rows: [{ macro: 'sugar', have: 1, goal: 2 }] }]))).toContain('/components/0/rows/0');
  });
  it('checks list shapes and sizes', () => {
    expect(paths(surface([{ id: 'root', component: 'ChoiceCard', value: { '@path': '/p' }, options: [{ value: 'a', title: 'A' }] }]))).toContain('/components/0/options');
    expect(paths(surface([{ id: 'root', component: 'Ring', rings: [1, 2, 3, 4].map((i) => ({ label: `r${i}`, value: i, max: 4 })) }]))).toContain('/components/0/rings');
    expect(paths(surface([{ id: 'root', component: 'Ring', rings: [{ label: 'a', value: 1, max: 0 }] }]))).toContain('/components/0/rings/0');
    expect(paths(surface([{ id: 'root', component: 'Scrubber', series: [{ name: 'x', points: [1] }] }]))).toContain('/components/0/series/0');
    expect(paths(surface([{ id: 'root', component: 'Scrubber', series: [{ name: 'x', points: [1, 2] }], marker: { at: 'x' } }]))).toContain('/components/0/marker');
    expect(paths(surface([{ id: 'root', component: 'Column', children: ['g', 'c'] }, { id: 'g', component: 'StatGrid', stats: [{ label: 'a', value: 1 }] }, { id: 'c', component: 'Chips', options: [{ label: 'a', value: 'a' }], value: { '@path': '/c' } }]))).toContain('/components/1/stats');
    expect(paths(surface([{ id: 'root', component: 'Timeline', steps: [{ label: 'a', state: 'later' }] }]))).toContain('/components/0/steps/0');
  });
  it('inputs must be bound: Dial, Chips, ChoiceCard, EffortScale', () => {
    expect(paths(surface([{ id: 'root', component: 'Dial', label: 'Min', value: 45, max: 90 }]))).toContain('/components/0/value');
    expect(paths(surface([{ id: 'root', component: 'EffortScale', label: 'RPE', value: 7 }]))).toContain('/components/0/value');
  });
  it('an open-form surface needs something to touch; a server card does not', () => {
    const glance = surface([{ id: 'root', component: 'Column', children: ['h', 'b'] }, { id: 'h', component: 'Hero', value: '142.5' }, { id: 'b', component: 'Bars', values: [1, 2] }]);
    expect(validateSurface(glance).map((e) => e.message).join()).toMatch(/nothing to touch/);
    expect(validateSurface(glance, { allowServerOnly: true })).toEqual([]);
  });
  it('the prompt lists the new primitives; every tone and macro has colors', () => {
    const p = catalogForPrompt();
    for (const n of ['Ring', 'Meter', 'MacroBars', 'ChoiceCard', 'Chips', 'Dial', 'HoldButton', 'Scrubber', 'StatGrid', 'Timeline', 'EffortScale']) expect(p).toContain(`- ${n}:`);
    for (const t of TONES) expect(TONE_COLORS[t].solid).toMatch(/^#[0-9A-F]{6}$/i);
    for (const m of MACROS) expect(MACRO_COLORS[m].solid).toMatch(/^#[0-9A-F]{6}$/i);
  });
});

describe('validateSurface stays linear on shared children (review of trail #4)', () => {
  it('8 children per node, 8 levels, all shared: validates fast and reports the depth', () => {
    const comps: A2uiComponent[] = [];
    const levels = 9;
    for (let l = 0; l < levels; l++) for (let i = 0; i < 8; i++) {
      const id = l === 0 && i === 0 ? 'root' : `n${l}_${i}`;
      if (l === 0 && i > 0) continue;
      comps.push(l < levels - 1 ? { id, component: 'Column', children: Array.from({ length: 8 }, (_, k) => `n${l + 1}_${k}`) } : { id, component: 'Chips', options: [{ label: 'a', value: 'a' }], value: { '@path': '/c' } });
    }
    const s = surface(comps);
    const t0 = performance.now();
    const errs = validateSurface(s);
    expect(performance.now() - t0).toBeLessThan(200);
    expect(errs.some((e) => /child references|nesting deeper/.test(e.message))).toBe(true);
  });
  it('a wide but shallow shared fan-out under the limits is fine and fast', () => {
    const comps: A2uiComponent[] = [{ id: 'root', component: 'Column', children: ['a', 'b'] }, { id: 'a', component: 'Column', children: ['leaf'] }, { id: 'b', component: 'Column', children: ['leaf'] }, { id: 'leaf', component: 'Chips', options: [{ label: 'x', value: 'x' }], value: { '@path': '/c' } }];
    expect(validateSurface(surface(comps))).toEqual([]);
  });
  it('still finds cycles and too-deep chains', () => {
    expect(validateSurface(surface([{ id: 'root', component: 'Column', children: ['a'] }, { id: 'a', component: 'Card', child: 'b' }, { id: 'b', component: 'Card', child: 'a' }])).some((e) => e.code === 'INTEGRITY_ERROR' && /cycle/.test(e.message))).toBe(true);
    const deep: A2uiComponent[] = [{ id: 'root', component: 'Card', child: 'n0' }];
    for (let i = 0; i < 12; i++) deep.push({ id: `n${i}`, component: 'Card', child: `n${i + 1}` });
    deep.push({ id: 'n12', component: 'Chips', options: [{ label: 'a', value: 'a' }], value: { '@path': '/c' } });
    expect(validateSurface(surface(deep)).some((e) => /deeper than/.test(e.message))).toBe(true);
  });
});
