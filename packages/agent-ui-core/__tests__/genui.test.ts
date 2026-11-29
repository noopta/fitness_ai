import { describe, it, expect } from 'vitest';
import {
  validateSurface, resolveValue, resolveText, getPath, setPath, resolveAction, declaredActions, toA2uiMessages, cardToSurface, catalogForPrompt, imageAllowed,
  AXIOM_CATALOG_ID, LIMITS, type Surface, type A2uiComponent,
} from '../src/genui';

const surface = (components: A2uiComponent[], over: Partial<Surface> = {}): Surface => ({ surfaceId: 'deload_compare', catalogId: AXIOM_CATALOG_ID, components, ...over });
const codes = (s: unknown, opts?: any) => validateSurface(s, opts).map((e) => `${e.code}@${e.path}`);

const GOOD = surface([
  { id: 'root', component: 'Column', children: ['title', 'hero', 'rows', 'rpe', 'go'] },
  { id: 'title', component: 'Text', text: 'Deload or push on?', variant: 'h3' },
  { id: 'hero', component: 'Hero', value: { '@path': '/e1rm' }, unit: 'kg', delta: '+7.5 in 6 wk' },
  { id: 'rows', component: 'KeyValue', rows: [{ key: 'Sessions', value: '14' }, { key: 'Sleep', value: '6.1 h', sub: 'last 7 days' }] },
  { id: 'rpe', component: 'Slider', min: 5, max: 10, value: { '@path': '/rpe' }, label: 'Effort today' },
  { id: 'go_label', component: 'Text', text: 'Start the deload' },
  { id: 'go', component: 'Button', variant: 'primary', child: 'go_label', action: { event: { name: 'start_deload', userMessage: { '@call': 'formatString', args: { template: 'Start the deload (RPE {r})', r: { '@path': '/rpe' } } }, context: { rpe: { '@path': '/rpe' }, plan: 'deload' } } } },
], { dataModel: { e1rm: '142.5', sleep: '6.1 h', rpe: 7 }, title: 'Deload check' });

describe('validateSurface: what may render', () => {
  it('accepts a well-formed open-form surface', () => {
    expect(validateSurface(GOOD)).toEqual([]);
  });
  it('requires exactly one root and resolvable children', () => {
    expect(codes(surface([{ id: 'a', component: 'Text', text: 'x' }]))).toContain('INTEGRITY_ERROR@/components');
    expect(codes(surface([{ id: 'root', component: 'Column', children: ['missing'] }]))).toContain('INTEGRITY_ERROR@/components/0');
    expect(codes(surface([{ id: 'root', component: 'Text', text: 'a' }, { id: 'root', component: 'Text', text: 'b' }]))).toContain('INTEGRITY_ERROR@/components/1/id');
  });
  it('rejects cycles and deep nesting', () => {
    expect(codes(surface([{ id: 'root', component: 'Column', children: ['a'] }, { id: 'a', component: 'Card', child: 'b' }, { id: 'b', component: 'Card', child: 'a' }]))).toContain('INTEGRITY_ERROR@/components');
    const deep: A2uiComponent[] = [{ id: 'root', component: 'Card', child: 'n0' }];
    for (let i = 0; i < 12; i++) deep.push({ id: `n${i}`, component: 'Card', child: `n${i + 1}` });
    deep.push({ id: 'n12', component: 'Text', text: 'deep' });
    expect(validateSurface(surface(deep)).some((e) => /deeper than/.test(e.message))).toBe(true);
  });
  it('refuses components outside the catalog, unknown props, and server-only AxiomCard from the agent', () => {
    expect(codes(surface([{ id: 'root', component: 'WebView', html: '<script>' } as any]))).toContain('VALIDATION_FAILED@/components/0/component');
    expect(codes(surface([{ id: 'root', component: 'Text', text: 'x', onPress: 'alert(1)' }]))).toContain('VALIDATION_FAILED@/components/0/onPress');
    expect(codes(surface([{ id: 'root', component: 'AxiomCard', card: {} }]))).toContain('VALIDATION_FAILED@/components/0/component');
    expect(validateSurface(surface([{ id: 'root', component: 'AxiomCard', card: { id: 'c1' } }]), { allowServerOnly: true })).toEqual([]);
  });
  it('loads images only over https from Axiom hosts, never with credentials', () => {
    const img = (url: string) => surface([{ id: 'root', component: 'Image', url, description: 'Form still' }]);
    expect(validateSurface(img('https://api.airthreads.ai/media/a.jpg'), { allowServerOnly: true })).toEqual([]);
    for (const bad of ['https://storage.googleapis.com/attacker-bucket/p.gif', 'http://api.airthreads.ai/a.jpg', 'https://evil.example/track.gif', 'https://user:pw@api.airthreads.ai/x.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA', 'https://api.airthreads.ai.evil.example/x.png']) {
      expect(codes(img(bad)), bad).toContain('VALIDATION_FAILED@/components/0/url');
    }
    expect(imageAllowed('https://api.airthreads.ai/media/x.jpg')).toBe(true);
  });
  it('allows only formatting functions; no openUrl and no client-side function actions', () => {
    expect(codes(surface([{ id: 'root', component: 'Text', text: { '@call': 'openUrl', args: { url: 'https://x' } } }]))).toContain('INVALID_FUNCTION_CALL@/components/0/text');
    expect(codes(surface([{ id: 'l', component: 'Text', text: 'Go' }, { id: 'root', component: 'Button', child: 'l', action: { functionCall: { '@call': 'openUrl' } } as any }]))).toContain('INVALID_FUNCTION_CALL@/components/1/action/functionCall');
  });
  it('inputs must be bound to the data model', () => {
    expect(codes(surface([{ id: 'root', component: 'TextField', label: 'Weight', value: '81 kg' }]))).toContain('VALIDATION_FAILED@/components/0/value');
    expect(validateSurface(surface([{ id: 'root', component: 'TextField', label: 'Weight', value: { '@path': '/w' } }]))).toEqual([]);
  });
  it('enforces size limits on text, lists, components and the data model', () => {
    expect(codes(surface([{ id: 'root', component: 'Text', text: 'x'.repeat(LIMITS.string + 1) }]))).toContain('VALIDATION_FAILED@/components/0/text');
    expect(codes(surface([{ id: 'root', component: 'Sparkline', points: Array(LIMITS.points + 1).fill(1) }]))).toContain('VALIDATION_FAILED@/components/0/points');
    const many = [{ id: 'root', component: 'Column', children: [] as string[] } as A2uiComponent];
    for (let i = 0; i < LIMITS.components; i++) many.push({ id: `t${i}`, component: 'Text', text: 'x' });
    expect(codes(surface(many))).toContain('VALIDATION_FAILED@/components');
    expect(codes(surface([{ id: 'root', component: 'Text', text: 'x' }], { dataModel: { blob: 'x'.repeat(LIMITS.dataModelBytes) } }))).toContain('VALIDATION_FAILED@/dataModel');
  });
  it('action events: identifier names, at most 10 literal-or-bound context values', () => {
    const btn = (event: any) => surface([{ id: 'l', component: 'Text', text: 'Go' }, { id: 'root', component: 'Button', child: 'l', action: { event } }]);
    expect(validateSurface(btn({ name: 'log_set', context: { reps: { '@path': '/reps' }, note: 'x' } }))).toEqual([]);
    expect(codes(btn({ name: 'log-set' }))).toContain('VALIDATION_FAILED@/components/1/action/event/name');
    expect(codes(btn({ name: 'x', context: { a: { nested: true } } }))).toContain('VALIDATION_FAILED@/components/1/action/event/context/a');
    expect(codes(btn({ name: 'x', context: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`k${i}`, 1])) }))).toContain('VALIDATION_FAILED@/components/1/action/event/context');
    expect(codes(btn({ name: 'x', run: 'rm -rf' }))).toContain('VALIDATION_FAILED@/components/1/action/event');
  });
  it('KeyValue rows are literal text (bindings inside rows are not resolved by renderers)', () => {
    expect(codes(surface([{ id: 'root', component: 'KeyValue', rows: [{ key: 'Sleep', value: { '@path': '/sleep' } }] }]))).toContain('VALIDATION_FAILED@/components/0/rows/0');
  });
  it('a Button label must be a literal Text: what the server sends is what the user saw', () => {
    const btn = (label: A2uiComponent) => surface([label, { id: 'root', component: 'Button', child: 'l', action: { event: { name: 'go' } } }]);
    expect(validateSurface(btn({ id: 'l', component: 'Text', text: 'Log it' }))).toEqual([]);
    expect(codes(btn({ id: 'l', component: 'Text', text: { '@path': '/label' } }))).toContain('VALIDATION_FAILED@/components/1/child');
    expect(codes(btn({ id: 'l', component: 'Icon', name: 'check' }))).toContain('VALIDATION_FAILED@/components/1/child');
    expect(codes(btn({ id: 'l', component: 'Text', text: '  ' }))).toContain('VALIDATION_FAILED@/components/1/child');
  });
  it('rejects the wrong catalog, bad ids and non-objects without throwing', () => {
    expect(codes({ ...GOOD, catalogId: 'https://a2ui.org/basic' })).toContain('VALIDATION_FAILED@/catalogId');
    expect(codes({ ...GOOD, surfaceId: 'has space' })).toContain('VALIDATION_FAILED@/surfaceId');
    for (const junk of [null, 'x', 42, [], { components: 'nope' }]) expect(() => validateSurface(junk)).not.toThrow();
  });
});

describe('data binding', () => {
  const model = { a: { b: [10, { c: 'deep' }] }, 'x/y': 1 };
  it('reads JSON pointers, escapes and template scope', () => {
    expect(getPath(model, '/a/b/0')).toBe(10);
    expect(getPath(model, '/a/b/1/c')).toBe('deep');
    expect(getPath(model, '/x~1y')).toBe(1);
    expect(getPath(model, 'c', '/a/b/1')).toBe('deep');
    expect(getPath(model, '/missing/x')).toBeUndefined();
  });
  it('never walks into the prototype', () => {
    expect(getPath({}, '/__proto__/polluted')).toBeUndefined();
    const out = setPath({}, '/__proto__/polluted', 'yes');
    expect(({} as any).polluted).toBeUndefined();
    expect(out).toEqual({});
  });
  it('writes immutably and creates parents', () => {
    const m = { form: { a: 1 } };
    const n = setPath(m, '/form/b/c', 2);
    expect(n).toEqual({ form: { a: 1, b: { c: 2 } } });
    expect(m).toEqual({ form: { a: 1 } });
  });
  it('resolves literals, paths and the four formatters', () => {
    expect(resolveValue('x', {})).toBe('x');
    expect(resolveValue({ '@path': '/n' }, { n: 3 })).toBe(3);
    expect(resolveText({ '@call': 'formatNumber', args: { value: 1234.5, decimals: 1 } }, {})).toBe('1,234.5');
    expect(resolveText({ '@call': 'pluralize', args: { count: { '@path': '/n' }, one: 'set', other: 'sets' } }, { n: 1 })).toBe('1 set');
    expect(resolveText({ '@call': 'formatString', args: { template: '{a} × {b}', a: 100, b: { '@path': '/r' } } }, { r: 5 })).toBe('100 × 5');
    expect(resolveText({ '@call': 'openUrl', args: {} } as any, {})).toBe('');
    expect(resolveText({ '@path': '/o' }, { o: { k: 1 } })).toBe('{"k":1}');
  });
});

describe('actions', () => {
  it('declaredActions lists every event and its context keys (the server-side tap check)', () => {
    const d = declaredActions(GOOD);
    expect([...d.keys()]).toEqual(['start_deload']);
    expect(d.get('start_deload')).toEqual({ contextKeys: ['rpe', 'plan'], components: ['go'] });
  });
  it('resolveAction sends the bound values at tap time', () => {
    const btn = GOOD.components.find((c) => c.id === 'go')!;
    const r = resolveAction(btn.action as any, { ...GOOD.dataModel, rpe: 8 });
    expect(r).toEqual({ name: 'start_deload', userMessage: 'Start the deload (RPE 8)', context: { rpe: 8, plan: 'deload' } });
  });
});

describe('wire format', () => {
  it('createSurface carries components and data in one A2UI 1.0 message', () => {
    const [m] = toA2uiMessages(GOOD) as any[];
    expect(m.version).toBe('1.0');
    expect(m.createSurface).toMatchObject({ surfaceId: 'deload_compare', catalogId: AXIOM_CATALOG_ID, dataModel: GOOD.dataModel });
    expect(m.createSurface.components).toHaveLength(GOOD.components.length);
  });
  it('a card becomes a one-component AxiomCard surface with a safe id', () => {
    const s = cardToSurface({ id: 'ck9-a:b', meta: { label: 'Daily targets' } });
    expect(s).toMatchObject({ surfaceId: 'card_ck9_a_b', title: 'Daily targets', components: [{ id: 'root', component: 'AxiomCard' }] });
    expect(validateSurface(s, { allowServerOnly: true })).toEqual([]);
  });
  it('the prompt catalog never offers the server-only component', () => {
    const p = catalogForPrompt();
    expect(p).toContain('- Button:');
    expect(p).not.toContain('AxiomCard');
  });
});
