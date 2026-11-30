// Generative UI core (A2UI 1.0 over AG-UI). Dependency-free: the same file
// runs in the app (Metro), the web app (Vite) and the backend. The backend
// keeps a verbatim copy from GENUI_CORE_START down (its build compiles src/
// only); backend/src/__tests__/genuiContract.test.ts fails if they drift.
//
// Two paths share one wire format:
//   declarative — a server-owned card becomes a one-component surface
//                 (AxiomCard carrying the card payload): cardToSurface.
//   open-form   — the agent's render_ui tool composes a surface from the
//                 catalog below; validateSurface decides what may render.
// A surface travels inside an AG-UI ACTIVITY_SNAPSHOT (activityType
// "a2ui-surface", content.a2ui_operations = toA2uiMessages(surface)) and is
// also stored on its card (card.surface), so history and taps reuse the card
// pipeline.

// GENUI_CORE_START
export const A2UI_VERSION = '1.0';
export const AXIOM_CATALOG_ID = 'axiom/v2@1';
export const A2UI_ACTIVITY = 'a2ui-surface';

export type JsonPrimitive = string | number | boolean | null;
export type DynamicValue = JsonPrimitive | { '@path': string } | { '@call': string; args?: Record<string, unknown> };
export type ChildList = string[] | { componentId: string; path: string };
export interface A2uiAction { event: { name: string; userMessage?: DynamicValue; context?: Record<string, DynamicValue> } }
export interface A2uiComponent {
  id: string;
  component: string;
  '@accessibility'?: { label?: string; description?: string };
  [prop: string]: unknown;
}
export interface Surface {
  surfaceId: string;
  catalogId: string;
  components: A2uiComponent[];
  dataModel?: Record<string, unknown>;
  /** Short label for the card's meta line and for history. */
  title?: string;
}
export interface A2uiError { code: 'VALIDATION_FAILED' | 'INTEGRITY_ERROR' | 'UNALLOWED_CHILD' | 'INVALID_FUNCTION_CALL'; path: string; message: string }

// ── Limits: what one surface may cost a phone and the model ────────────────
export const LIMITS = {
  components: 80,
  depth: 10,
  string: 600,
  bytes: 48 * 1024,
  dataModelBytes: 16 * 1024,
  options: 12,
  tabs: 6,
  rows: 20,
  points: 60,
  bars: 31,
  contextKeys: 10,
  /** Child references across all components (keeps validation linear and cheap). */
  edges: 400,
} as const;

/**
 * Image hosts a surface may load from: Axiom's own, nothing shared. Anything
 * else is refused, so a surface can't beacon to a third party. Not
 * storage.googleapis.com: it serves every public bucket, anyone's (audit run-1, A).
 */
export const IMAGE_HOSTS = ['api.airthreads.ai', 'axiomtraining.io'];
/** Formatting functions a value may call. No openUrl or anything with side effects. */
export const FUNCTIONS = ['formatNumber', 'formatDate', 'pluralize', 'formatString', 'sum'] as const;
/** sum's argument names: A2UI renderers check call arguments by name. */
export const SUM_ARGS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

// ── Widget language (design: "Axiom gen-UI widgets v2" canvas) ─────────────
/** Domain tones. The model picks a tone; renderers own the colors. */
export const TONES = ['train', 'recover', 'fuel', 'body', 'neutral'] as const;
/** Grounds: raised (default), tinted (one-glance status), hero (dark, at most one per reply). */
export const SHELLS = ['raised', 'tinted', 'hero'] as const;
export const MACROS = ['protein', 'carbs', 'fat', 'fiber', 'calories'] as const;
export type Tone = typeof TONES[number];
export type Shell = typeof SHELLS[number];
export type MacroKey = typeof MACROS[number];
/** Colors per tone, shared by app and web: solid (marks), tint (ground), text (on tint, ≥4.5:1). */
export const TONE_COLORS: Record<Tone, { solid: string; tint: string; text: string; soft: string }> = {
  train: { solid: '#EA580C', tint: '#FFF1E6', text: '#C2410C', soft: '#FDBA74' },
  recover: { solid: '#6366F1', tint: '#EEF0FF', text: '#4338CA', soft: '#A5B4FC' },
  fuel: { solid: '#F59E0B', tint: '#FEF6E0', text: '#A16207', soft: '#FCD34D' },
  body: { solid: '#0D9488', tint: '#E6F6F4', text: '#0F766E', soft: '#5EEAD4' },
  neutral: { solid: '#09090b', tint: '#F4F4F5', text: '#3F3F46', soft: '#A1A1AA' },
};
/** Macro chart encoding (Fuel). */
export const MACRO_COLORS: Record<MacroKey, { solid: string; tint: string; text: string; label: string; unit: string }> = {
  protein: { solid: '#3B82F6', tint: '#EFF6FF', text: '#1D4ED8', label: 'Protein', unit: 'g' },
  carbs: { solid: '#F59E0B', tint: '#FEF6E0', text: '#A16207', label: 'Carbs', unit: 'g' },
  fat: { solid: '#EC4899', tint: '#FDF2F8', text: '#BE185D', label: 'Fat', unit: 'g' },
  fiber: { solid: '#22C55E', tint: '#F0FDF4', text: '#15803D', label: 'Fiber', unit: 'g' },
  calories: { solid: '#09090b', tint: '#F4F4F5', text: '#09090b', label: 'Calories', unit: '' },
};
/** Components a person can touch. An open-form surface needs one, or it should be words or a preset card. */
export const INTERACTIVE = ['Button', 'HoldButton', 'Chips', 'Dial', 'ChoiceCard', 'EffortScale', 'Scrubber', 'Ring', 'Tabs', 'TextField', 'CheckBox', 'ChoicePicker', 'Slider', 'DateTimeInput'] as const;
export const ICONS = ['add', 'check', 'close', 'edit', 'event', 'favorite', 'help', 'info', 'lock', 'person', 'play', 'refresh', 'search', 'settings', 'share', 'star', 'warning', 'calendarToday', 'arrowForward', 'arrowBack'] as const;

type PropKind = 'dynString' | 'dynNumber' | 'dynBool' | 'dynStrList' | 'child' | 'children' | 'action' | 'string' | 'number' | 'boolean' | 'object' | 'numbers' | 'strings';
interface PropSpec { kind: PropKind; required?: boolean; oneOf?: readonly string[]; max?: number; bound?: boolean }
interface ComponentSpec { description: string; props: Record<string, PropSpec>; serverOnly?: boolean; custom?: (c: A2uiComponent, at: string) => A2uiError[] }

const s = (o: Partial<PropSpec> & { kind: PropKind }): PropSpec => o;
// Literal-only helpers for list props (renderers resolve bindings on top-level props, not inside list items).
function lit(v: unknown): boolean { return (typeof v === 'string' && v.trim() !== '') || (typeof v === 'number' && Number.isFinite(v)); }
function optLit(v: unknown): boolean { return v === undefined || lit(v); }
function fin(v: unknown): v is number { return typeof v === 'number' && Number.isFinite(v); }
function nums(v: unknown, max: number): v is number[] { return Array.isArray(v) && v.length > 0 && v.length <= max && v.every(fin); }
function optTone(v: unknown): boolean { return v === undefined || (TONES as readonly string[]).includes(v as string); }
function list(v: unknown, at: string, min: number, max: number, ok: (x: any) => boolean, shape: string): A2uiError[] {
  if (!Array.isArray(v) || v.length < min || v.length > max) return [{ code: 'VALIDATION_FAILED', path: at, message: `must be ${min}-${max} items of ${shape}` }];
  return v.flatMap((x, i) => (x && typeof x === 'object' && !Array.isArray(x) && ok(x) ? [] : [{ code: 'VALIDATION_FAILED' as const, path: `${at}/${i}`, message: `each item must be ${shape}` }]));
}

/** The Axiom catalog: A2UI basic components (subset) plus Axiom's preset blocks. */
export const CATALOG: Record<string, ComponentSpec> = {
  Text: { description: 'Text. variant h1 (headline), h2, h3 (question), body, caption (muted note).', props: { text: s({ kind: 'dynString', required: true }), variant: s({ kind: 'string', oneOf: ['h1', 'h2', 'h3', 'body', 'caption'] }) } },
  Image: {
    description: `Image from Axiom media only (${IMAGE_HOSTS.join(', ')}); description is required for screen readers.`,
    props: { url: s({ kind: 'string', required: true }), description: s({ kind: 'dynString', required: true }), fit: s({ kind: 'string', oneOf: ['contain', 'cover'] }), variant: s({ kind: 'string', oneOf: ['avatar', 'smallFeature', 'mediumFeature', 'largeFeature'] }) },
    custom: (c, at) => (typeof c.url === 'string' && !imageAllowed(c.url) ? [{ code: 'VALIDATION_FAILED', path: `${at}/url`, message: `Image url must be https on ${IMAGE_HOSTS.join(', ')}` }] : []),
  },
  Icon: { description: `Icon by name: ${ICONS.join(', ')}.`, props: { name: s({ kind: 'string', required: true, oneOf: ICONS }) } },
  Row: { description: 'Horizontal stack.', props: { children: s({ kind: 'children', required: true }), justify: s({ kind: 'string', oneOf: ['start', 'center', 'end', 'spaceBetween', 'stretch'] }), align: s({ kind: 'string', oneOf: ['start', 'center', 'end', 'stretch'] }) } },
  Column: { description: 'Vertical stack.', props: { children: s({ kind: 'children', required: true }), justify: s({ kind: 'string', oneOf: ['start', 'center', 'end', 'spaceBetween', 'stretch'] }), align: s({ kind: 'string', oneOf: ['start', 'center', 'end', 'stretch'] }) } },
  List: { description: 'List of rows with hairlines; use a template ({componentId, path}) for data.', props: { children: s({ kind: 'children', required: true }), direction: s({ kind: 'string', oneOf: ['vertical', 'horizontal'] }) } },
  Card: { description: 'A bordered group around one child.', props: { child: s({ kind: 'child', required: true }) } },
  Tabs: {
    description: `Up to ${LIMITS.tabs} tabs, each {title, child}.`, props: { tabs: s({ kind: 'object', required: true }) },
    custom: (c, at) => {
      const tabs = c.tabs;
      if (!Array.isArray(tabs) || !tabs.length || tabs.length > LIMITS.tabs) return [{ code: 'VALIDATION_FAILED', path: `${at}/tabs`, message: `tabs must be 1-${LIMITS.tabs} {title, child}` }];
      return tabs.flatMap((t: any, i) => (t && typeof t.child === 'string' && dynOk(t.title, 'dynString') ? [] : [{ code: 'VALIDATION_FAILED' as const, path: `${at}/tabs/${i}`, message: 'each tab needs a title and a child id' }]));
    },
  },
  Divider: { description: 'Hairline.', props: { axis: s({ kind: 'string', oneOf: ['horizontal', 'vertical'] }) } },
  Button: { description: 'Button around a child (usually Text). variant primary (filled), default (outlined), borderless (crimson text, the card action style).', props: { child: s({ kind: 'child', required: true }), action: s({ kind: 'action', required: true }), variant: s({ kind: 'string', oneOf: ['default', 'primary', 'borderless'] }) } },
  TextField: { description: 'Text input bound to the data model (value must be {"@path"}).', props: { label: s({ kind: 'dynString', required: true }), value: s({ kind: 'dynString', required: true, bound: true }), placeholder: s({ kind: 'dynString' }), variant: s({ kind: 'string', oneOf: ['shortText', 'longText', 'number'] }) } },
  CheckBox: { description: 'Checkbox bound to a boolean path.', props: { label: s({ kind: 'dynString', required: true }), value: s({ kind: 'dynBool', required: true, bound: true }) } },
  ChoicePicker: {
    description: `Pick one or several of up to ${LIMITS.options} options; value is bound to a string-list path.`,
    props: { options: s({ kind: 'object', required: true }), value: s({ kind: 'dynStrList', required: true, bound: true }), label: s({ kind: 'dynString' }), variant: s({ kind: 'string', oneOf: ['mutuallyExclusive', 'multipleSelection'] }) },
    custom: (c, at) => {
      const o = c.options;
      if (!Array.isArray(o) || !o.length || o.length > LIMITS.options) return [{ code: 'VALIDATION_FAILED', path: `${at}/options`, message: `options must be 1-${LIMITS.options} {label, value}` }];
      return o.flatMap((x: any, i) => (x && typeof x.value === 'string' && dynOk(x.label, 'dynString') ? [] : [{ code: 'VALIDATION_FAILED' as const, path: `${at}/options/${i}`, message: 'each option needs a label and a string value' }]));
    },
  },
  Slider: { description: 'Number slider bound to a path.', props: { max: s({ kind: 'number', required: true }), min: s({ kind: 'number' }), steps: s({ kind: 'number' }), value: s({ kind: 'dynNumber', required: true, bound: true }), label: s({ kind: 'dynString' }) } },
  DateTimeInput: { description: 'Date and/or time bound to an ISO string path.', props: { value: s({ kind: 'dynString', required: true, bound: true }), enableDate: s({ kind: 'boolean' }), enableTime: s({ kind: 'boolean' }), label: s({ kind: 'dynString' }) } },
  // Axiom preset blocks (the v2 card language), usable inside open-form surfaces.
  Hero: { description: 'Big number with unit and delta, e.g. 142.5 kg +7.5 in 6 wk.', props: { value: s({ kind: 'dynString', required: true }), unit: s({ kind: 'dynString' }), delta: s({ kind: 'dynString' }) } },
  Sparkline: { description: `Trend line of up to ${LIMITS.points} numbers.`, props: { points: s({ kind: 'numbers', required: true, max: LIMITS.points }) } },
  Bars: { description: `Up to ${LIMITS.bars} bars; highlight one index in ink.`, props: { values: s({ kind: 'numbers', required: true, max: LIMITS.bars }), labels: s({ kind: 'strings', max: LIMITS.bars }), highlight: s({ kind: 'number' }) } },
  KeyValue: {
    // Literal text only: renderers resolve bindings on top-level props, not inside row objects.
    description: `Up to ${LIMITS.rows} rows of {key, value, sub?} as literal text (no bindings).`, props: { rows: s({ kind: 'object', required: true }) },
    custom: (c, at) => {
      const r = c.rows;
      const lit = (v: unknown) => typeof v === 'string' || typeof v === 'number';
      if (!Array.isArray(r) || !r.length || r.length > LIMITS.rows) return [{ code: 'VALIDATION_FAILED', path: `${at}/rows`, message: `rows must be 1-${LIMITS.rows} {key, value}` }];
      return r.flatMap((x: any, i) => (x && lit(x.key) && lit(x.value) && (x.sub === undefined || lit(x.sub)) ? [] : [{ code: 'VALIDATION_FAILED' as const, path: `${at}/rows/${i}`, message: 'each row needs literal key and value text' }]));
    },
  },
  Change: { description: 'Old value struck through → new value.', props: { key: s({ kind: 'dynString', required: true }), from: s({ kind: 'dynString', required: true }), to: s({ kind: 'dynString', required: true }), note: s({ kind: 'dynString' }) } },
  // Widget primitives: each owns its look, motion and haptics.
  Widget: {
    description: 'The widget shell (render_ui adds it from tone and shell; only ever the root).',
    props: { child: s({ kind: 'child', required: true }), tone: s({ kind: 'string', oneOf: TONES }), shell: s({ kind: 'string', oneOf: SHELLS }), label: s({ kind: 'dynString' }), live: s({ kind: 'boolean' }) },
  },
  Ring: {
    description: 'Up to 3 nested progress rings [{label, value, max, tone?}], with a center number; tapping a ring focuses it.',
    props: { rings: s({ kind: 'object', required: true }), center: s({ kind: 'dynString' }), centerLabel: s({ kind: 'dynString' }) },
    custom: (c, at) => list(c.rings, `${at}/rings`, 1, 3, (r) => lit(r.label) && fin(r.value) && fin(r.max) && r.max > 0 && optTone(r.tone), '{label, value, max > 0, tone?}'),
  },
  Meter: {
    description: 'Progress toward a target: label, value (number, {"@path"}, or {"@call": "sum", "args": {"a": {"@path"}, "b": …}} with args named a-h), max, unit; macro colors it as protein/carbs/fat/fiber/calories, else tone.',
    props: { label: s({ kind: 'dynString', required: true }), value: s({ kind: 'dynNumber', required: true }), max: s({ kind: 'number', required: true }), unit: s({ kind: 'string' }), macro: s({ kind: 'string', oneOf: MACROS }), tone: s({ kind: 'string', oneOf: TONES }) },
  },
  MacroBars: {
    description: 'Macro progress for the day, one bar per macro [{macro, have, add?, plan?, goal}]: have = eaten before, add = this meal, plan = a previewed meal.',
    props: { rows: s({ kind: 'object', required: true }) },
    custom: (c, at) => list(c.rows, `${at}/rows`, 1, 5, (r) => (MACROS as readonly string[]).includes(r.macro) && fin(r.have) && fin(r.goal) && r.goal > 0 && (r.add === undefined || fin(r.add)) && (r.plan === undefined || fin(r.plan)), '{macro, have, goal > 0, add?, plan?}'),
  },
  ChoiceCard: {
    description: '2-3 side-by-side options [{value, title, stat?, note?, bars?}] (bars: up to 8 numbers, a mini projection); value bound to a string-list path holding the picked value.',
    props: { options: s({ kind: 'object', required: true }), value: s({ kind: 'dynStrList', required: true, bound: true }) },
    custom: (c, at) => list(c.options, `${at}/options`, 2, 3, (o) => typeof o.value === 'string' && lit(o.title) && optLit(o.stat) && optLit(o.note) && (o.bars === undefined || nums(o.bars, 8)), '{value, title, stat?, note?, bars?}'),
  },
  Chips: {
    description: `Tappable chips, single or multi (multi: true); options [{label, value}] up to ${LIMITS.options}; value bound to a string-list path.`,
    props: { options: s({ kind: 'object', required: true }), value: s({ kind: 'dynStrList', required: true, bound: true }), label: s({ kind: 'dynString' }), multi: s({ kind: 'boolean' }) },
    custom: (c, at) => list(c.options, `${at}/options`, 1, LIMITS.options, (o) => typeof o.value === 'string' && lit(o.label), '{label, value}'),
  },
  Dial: {
    description: 'Big-number stepper bound to a number path: label, min, max, step, unit, up to 5 presets.',
    props: { label: s({ kind: 'dynString', required: true }), value: s({ kind: 'dynNumber', required: true, bound: true }), max: s({ kind: 'number', required: true }), min: s({ kind: 'number' }), step: s({ kind: 'number' }), unit: s({ kind: 'string' }), presets: s({ kind: 'numbers', max: 5 }) },
  },
  HoldButton: {
    description: 'Press-and-hold primary button for choices that change their plan (the agent still applies it with a tool). Child is its Text label.',
    props: { child: s({ kind: 'child', required: true }), action: s({ kind: 'action', required: true }) },
  },
  Scrubber: {
    description: `Line chart they can drag to read any point: 1-2 series [{name, points (up to ${LIMITS.points}), dashed?}], labels?, unit?, marker? {at, label}.`,
    props: { series: s({ kind: 'object', required: true }), labels: s({ kind: 'strings', max: LIMITS.points }), unit: s({ kind: 'string' }), marker: s({ kind: 'object' }), tone: s({ kind: 'string', oneOf: TONES }) },
    custom: (c, at) => [
      ...list(c.series, `${at}/series`, 1, 2, (x) => lit(x.name) && nums(x.points, LIMITS.points) && x.points.length >= 2 && (x.dashed === undefined || typeof x.dashed === 'boolean'), '{name, points (2+ numbers), dashed?}'),
      ...(c.marker === undefined || (c.marker && typeof c.marker === 'object' && fin((c.marker as any).at) && lit((c.marker as any).label)) ? [] : [{ code: 'VALIDATION_FAILED' as const, path: `${at}/marker`, message: 'marker must be {at, label}' }]),
    ],
  },
  StatGrid: {
    description: '2-4 stat tiles [{label, value, delta?}] that count up together.',
    props: { stats: s({ kind: 'object', required: true }) },
    custom: (c, at) => list(c.stats, `${at}/stats`, 2, 4, (x) => lit(x.label) && lit(x.value) && optLit(x.delta), '{label, value, delta?}'),
  },
  Timeline: {
    description: 'Weeks or phases [{label, state: done|current|next}], up to 12.',
    props: { steps: s({ kind: 'object', required: true }), tone: s({ kind: 'string', oneOf: TONES }) },
    custom: (c, at) => list(c.steps, `${at}/steps`, 1, 12, (x) => lit(x.label) && ['done', 'current', 'next'].includes(x.state), '{label, state: done|current|next}'),
  },
  EffortScale: {
    description: 'Tappable 1-10 scale (RPE, soreness, mood) bound to a number path; words? up to 11 labels by value.',
    props: { label: s({ kind: 'dynString', required: true }), value: s({ kind: 'dynNumber', required: true, bound: true }), min: s({ kind: 'number' }), max: s({ kind: 'number' }), words: s({ kind: 'strings', max: 11 }) },
  },
  // Declarative path only: the server's own card payload, rendered by the existing card view.
  AxiomCard: { description: 'A server-owned card (server only).', serverOnly: true, props: { card: s({ kind: 'object', required: true }) } },
};

const IDENT = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const POINTER = /^(\/[^/~]*(~[01][^/~]*)*)*$|^[A-Za-z_][A-Za-z0-9_]*(\/[^/~]*)*$/;

export function imageAllowed(url: string): boolean {
  try { const u = new URL(url); return u.protocol === 'https:' && !u.username && !u.password && IMAGE_HOSTS.includes(u.hostname); } catch { return false; }
}

function dynOk(v: unknown, kind: PropKind): boolean {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    if ('@path' in o) return Object.keys(o).length === 1 && typeof o['@path'] === 'string' && o['@path'].length <= 200 && POINTER.test(o['@path']);
    if ('@call' in o) return (FUNCTIONS as readonly string[]).includes(String(o['@call'])) && Object.keys(o).every((k) => k === '@call' || k === 'args') && (o.args === undefined || (typeof o.args === 'object' && o.args !== null && !Array.isArray(o.args)))
      && (o['@call'] !== 'sum' || Object.keys((o.args ?? {}) as object).every((k) => (SUM_ARGS as readonly string[]).includes(k)));
    return false;
  }
  if (kind === 'dynString') return typeof v === 'string' || typeof v === 'number';
  if (kind === 'dynNumber') return typeof v === 'number' && Number.isFinite(v);
  if (kind === 'dynBool') return typeof v === 'boolean';
  if (kind === 'dynStrList') return Array.isArray(v) && v.length <= LIMITS.options && v.every((x) => typeof x === 'string');
  return false;
}
const isPath = (v: unknown) => !!v && typeof v === 'object' && '@path' in (v as object);

function strings(v: unknown, at: string, out: A2uiError[]) {
  if (typeof v === 'string') { if (v.length > LIMITS.string) out.push({ code: 'VALIDATION_FAILED', path: at, message: `text longer than ${LIMITS.string} characters` }); return; }
  if (Array.isArray(v)) v.forEach((x, i) => strings(x, `${at}/${i}`, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) strings(x, `${at}/${k}`, out);
}

function childIds(c: A2uiComponent): string[] {
  const out: string[] = [];
  const spec = CATALOG[c.component];
  if (!spec) return out;
  for (const [name, p] of Object.entries(spec.props)) {
    const v = c[name];
    if (p.kind === 'child' && typeof v === 'string') out.push(v);
    if (p.kind === 'children') { if (Array.isArray(v)) out.push(...v.filter((x): x is string => typeof x === 'string')); else if (v && typeof v === 'object' && typeof (v as any).componentId === 'string') out.push((v as any).componentId); }
  }
  if (c.component === 'Tabs' && Array.isArray(c.tabs)) for (const t of c.tabs as any[]) if (typeof t?.child === 'string') out.push(t.child);
  return out;
}

export interface ValidateOptions { allowServerOnly?: boolean }

/** Every reason a surface can't render, in A2UI error format. Empty = safe to render. */
export function validateSurface(input: unknown, opts: ValidateOptions = {}): A2uiError[] {
  const errs: A2uiError[] = [];
  const err = (path: string, message: string, code: A2uiError['code'] = 'VALIDATION_FAILED') => errs.push({ code, path, message });
  if (!input || typeof input !== 'object' || Array.isArray(input)) return [{ code: 'VALIDATION_FAILED', path: '', message: 'surface must be an object' }];
  const sfc = input as Surface;
  let size = 0; try { size = JSON.stringify(input).length; } catch { return [{ code: 'VALIDATION_FAILED', path: '', message: 'surface is not JSON' }]; }
  if (size > LIMITS.bytes) err('', `surface larger than ${LIMITS.bytes} bytes`);
  if (typeof sfc.surfaceId !== 'string' || !IDENT.test(sfc.surfaceId)) err('/surfaceId', 'surfaceId must be an identifier (letters, digits, _)');
  if (sfc.catalogId !== AXIOM_CATALOG_ID) err('/catalogId', `catalogId must be ${AXIOM_CATALOG_ID}`);
  if (sfc.title !== undefined && (typeof sfc.title !== 'string' || sfc.title.length > 80)) err('/title', 'title must be a string of at most 80 characters');
  if (sfc.dataModel !== undefined) {
    if (!sfc.dataModel || typeof sfc.dataModel !== 'object' || Array.isArray(sfc.dataModel)) err('/dataModel', 'dataModel must be an object');
    else if (JSON.stringify(sfc.dataModel).length > LIMITS.dataModelBytes) err('/dataModel', `dataModel larger than ${LIMITS.dataModelBytes} bytes`);
    else strings(sfc.dataModel, '/dataModel', errs);
  }
  if (!Array.isArray(sfc.components) || !sfc.components.length) { err('/components', 'components must be a non-empty list'); return errs; }
  if (sfc.components.length > LIMITS.components) err('/components', `more than ${LIMITS.components} components`);

  const byId = new Map<string, A2uiComponent>();
  sfc.components.forEach((c, i) => {
    const at = `/components/${i}`;
    if (!c || typeof c !== 'object') return err(at, 'component must be an object');
    if (typeof c.id !== 'string' || !IDENT.test(c.id)) return err(`${at}/id`, 'id must be an identifier');
    if (byId.has(c.id)) return err(`${at}/id`, `duplicate id "${c.id}"`, 'INTEGRITY_ERROR');
    byId.set(c.id, c);
    const spec = CATALOG[c.component];
    if (!spec) return err(`${at}/component`, `"${String(c.component)}" is not in ${AXIOM_CATALOG_ID}`);
    if (spec.serverOnly && !opts.allowServerOnly) return err(`${at}/component`, `${c.component} is server-only`);
    for (const key of Object.keys(c)) {
      if (key === 'id' || key === 'component' || key === 'weight') continue;
      if (key === '@accessibility') { const a = c[key] as any; if (!a || typeof a !== 'object' || Object.keys(a).some((k) => k !== 'label' && k !== 'description') || Object.values(a).some((v) => typeof v !== 'string')) err(`${at}/@accessibility`, '@accessibility takes label and description strings'); continue; }
      if (!(key in spec.props)) err(`${at}/${key}`, `${c.component} has no property "${key}"`);
    }
    for (const [name, p] of Object.entries(spec.props)) {
      const v = c[name];
      const pat = `${at}/${name}`;
      if (v === undefined) { if (p.required) err(pat, `${c.component}.${name} is required`); continue; }
      if (p.oneOf && !p.oneOf.includes(v as string)) { err(pat, `must be one of ${p.oneOf.join(', ')}`); continue; }
      switch (p.kind) {
        case 'dynString': case 'dynNumber': case 'dynBool': case 'dynStrList':
          if (!dynOk(v, p.kind)) err(pat, `${name} must be a ${p.kind.slice(3).toLowerCase()} literal, {"@path"} or an allowed {"@call"} (${FUNCTIONS.join(', ')})`, isCall(v) ? 'INVALID_FUNCTION_CALL' : 'VALIDATION_FAILED');
          else if (p.bound && !isPath(v)) err(pat, `${name} must be bound with {"@path"}`);
          break;
        case 'child': if (typeof v !== 'string') err(pat, 'child must be a component id'); break;
        case 'children': if (!(Array.isArray(v) && v.every((x) => typeof x === 'string')) && !(v && typeof v === 'object' && typeof (v as any).componentId === 'string' && typeof (v as any).path === 'string' && POINTER.test((v as any).path))) err(pat, 'children must be a list of ids or {componentId, path}'); break;
        case 'action': actionErrors(v, pat).forEach((e) => errs.push(e)); break;
        case 'string': if (typeof v !== 'string') err(pat, `${name} must be a string`); break;
        case 'number': if (typeof v !== 'number' || !Number.isFinite(v)) err(pat, `${name} must be a number`); break;
        case 'boolean': if (typeof v !== 'boolean') err(pat, `${name} must be true or false`); break;
        case 'numbers': if (!Array.isArray(v) || !v.length || v.length > (p.max ?? 100) || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) err(pat, `${name} must be 1-${p.max} numbers`); break;
        case 'strings': if (!Array.isArray(v) || v.length > (p.max ?? 100) || !v.every((x) => typeof x === 'string')) err(pat, `${name} must be up to ${p.max} strings`); break;
        case 'object': break; // checked by the component's custom rule
      }
    }
    if (spec.custom) spec.custom(c, at).forEach((e) => errs.push(e));
    if (!spec.serverOnly) strings(c, at, errs);
  });

  if (!byId.has('root')) err('/components', 'one component must have id "root"', 'INTEGRITY_ERROR');
  sfc.components.forEach((c, i) => {
    if (!c || typeof c !== 'object' || !byId.has(c.id)) return;
    // The server sends a tapped button's label as the user's words, so the label
    // must be exactly what the user saw: a Text child with literal text (audit run-1, B).
    if ((c.component === 'Button' || c.component === 'HoldButton') && typeof c.child === 'string') {
      const label = byId.get(c.child);
      if (!label || label.component !== 'Text' || !(typeof label.text === 'string' || typeof label.text === 'number') || !String(label.text).trim()) err(`/components/${i}/child`, `a ${c.component}'s child must be a Text with literal, non-empty text (its label)`);
    }
    if (c.component === 'Widget' && c.id !== 'root') err(`/components/${i}/component`, 'Widget is only ever the root (render_ui adds it)', 'UNALLOWED_CHILD');
    for (const ref of childIds(c)) {
      if (!byId.has(ref)) err(`/components/${i}`, `child "${ref}" does not exist`, 'INTEGRITY_ERROR');
      else if (ref === 'root') err(`/components/${i}`, 'root cannot be a child', 'UNALLOWED_CHILD');
    }
  });
  // Cycles and depth, from root, in one linear pass: each component is
  // visited once (DFS colouring), its height memoised, so shared children
  // can't make the walk exponential (review of trail #4). Unreachable
  // components are allowed (A2UI renders lazily) but count toward the limit.
  let edges = 0;
  for (const c of sfc.components) if (c && typeof c === 'object' && byId.has(c.id)) edges += childIds(c).length;
  if (edges > LIMITS.edges) err('/components', `more than ${LIMITS.edges} child references`);
  else if (byId.has('root')) {
    const state = new Map<string, 1 | 2>(); // 1 = on the current path, 2 = done
    const height = new Map<string, number>();
    let cycle = false;
    const visit = (id: string): number => {
      const s = state.get(id);
      if (s === 2) return height.get(id)!;
      if (s === 1) { if (!cycle) err('/components', `cycle through "${id}"`, 'INTEGRITY_ERROR'); cycle = true; return 0; }
      state.set(id, 1);
      let h = 0;
      const c = byId.get(id);
      if (c) for (const ref of childIds(c)) if (byId.has(ref) && ref !== 'root') h = Math.max(h, 1 + visit(ref));
      state.set(id, 2); height.set(id, h);
      return h;
    };
    if (visit('root') > LIMITS.depth) err('/components', `nesting deeper than ${LIMITS.depth}`);
  }
  // Touch is the point: an open-form surface with nothing to tap or drag is a preset card's job, or words.
  if (!opts.allowServerOnly && !sfc.components.some((c) => c && (INTERACTIVE as readonly string[]).includes(c.component))) {
    err('/components', `nothing to touch: add one of ${INTERACTIVE.join(', ')}, or answer in words`);
  }
  return dedupe(errs);
}

const isCall = (v: unknown) => !!v && typeof v === 'object' && '@call' in (v as object);
function dedupe(errs: A2uiError[]) { const seen = new Set<string>(); return errs.filter((e) => { const k = `${e.path}|${e.message}`; if (seen.has(k)) return false; seen.add(k); return true; }); }

function actionErrors(v: unknown, at: string): A2uiError[] {
  const out: A2uiError[] = [];
  const a = v as A2uiAction;
  if (!a || typeof a !== 'object' || Array.isArray(a)) return [{ code: 'VALIDATION_FAILED', path: at, message: 'action must be {event: {name, context?, userMessage?}}' }];
  if ('functionCall' in (a as object)) return [{ code: 'INVALID_FUNCTION_CALL', path: `${at}/functionCall`, message: 'client-side function actions are not allowed; use an event' }];
  const e = a.event;
  if (!e || typeof e !== 'object' || Object.keys(a).some((k) => k !== 'event')) return [{ code: 'VALIDATION_FAILED', path: at, message: 'action must be {event: {...}}' }];
  if (typeof e.name !== 'string' || !IDENT.test(e.name)) out.push({ code: 'VALIDATION_FAILED', path: `${at}/event/name`, message: 'event name must be an identifier' });
  if (e.userMessage !== undefined && !dynOk(e.userMessage, 'dynString')) out.push({ code: 'VALIDATION_FAILED', path: `${at}/event/userMessage`, message: 'userMessage must be text or a binding' });
  if (e.context !== undefined) {
    if (!e.context || typeof e.context !== 'object' || Array.isArray(e.context)) out.push({ code: 'VALIDATION_FAILED', path: `${at}/event/context`, message: 'context must be an object' });
    else {
      const keys = Object.keys(e.context);
      if (keys.length > LIMITS.contextKeys) out.push({ code: 'VALIDATION_FAILED', path: `${at}/event/context`, message: `at most ${LIMITS.contextKeys} context keys` });
      for (const k of keys) {
        const cv = e.context[k];
        if (!IDENT.test(k)) out.push({ code: 'VALIDATION_FAILED', path: `${at}/event/context/${k}`, message: 'context keys must be identifiers' });
        else if (!(cv === null || ['string', 'number', 'boolean'].includes(typeof cv) || (isPath(cv) && dynOk(cv, 'dynString')))) out.push({ code: 'VALIDATION_FAILED', path: `${at}/event/context/${k}`, message: 'context values must be literals or {"@path"}' });
      }
    }
  }
  if (Object.keys(e).some((k) => !['name', 'userMessage', 'context'].includes(k))) out.push({ code: 'VALIDATION_FAILED', path: `${at}/event`, message: 'event takes name, userMessage and context only' });
  return out;
}

// ── Data binding ────────────────────────────────────────────────────────────

const unescape = (s: string) => s.replace(/~1/g, '/').replace(/~0/g, '~');
/** JSON Pointer read. Relative paths (no leading /) resolve under `scope` (a template item path). */
export function getPath(model: unknown, path: string, scope = ''): unknown {
  const full = path.startsWith('/') ? path : `${scope}/${path}`;
  if (full === '' || full === '/') return model;
  let cur: any = model;
  for (const part of full.split('/').slice(1).map(unescape)) {
    if (part === '__proto__' || part === 'constructor' || part === 'prototype') return undefined;
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

/** Immutable JSON Pointer write (two-way binding). Creates objects along the way; refuses prototype keys. */
export function setPath<T>(model: T, path: string, value: unknown, scope = ''): T {
  const full = path.startsWith('/') ? path : `${scope}/${path}`;
  const parts = full.split('/').slice(1).map(unescape);
  if (!parts.length || parts.some((p) => p === '__proto__' || p === 'constructor' || p === 'prototype')) return model;
  const write = (node: any, i: number): any => {
    const key = parts[i];
    const base = Array.isArray(node) ? [...node] : { ...(node && typeof node === 'object' ? node : {}) };
    base[key] = i === parts.length - 1 ? value : write(base[key], i + 1);
    return base;
  };
  return write(model, 0);
}

function fmt(name: string, args: Record<string, unknown>, model: unknown, scope: string): string {
  const a = (k: string) => resolveValue(args[k] as DynamicValue, model, scope);
  switch (name) {
    case 'formatNumber': { const n = Number(a('value')); const d = Number(a('decimals') ?? 0); return Number.isFinite(n) ? n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : ''; }
    case 'formatDate': { const v = String(a('value') ?? ''); const t = Date.parse(v.length === 10 ? `${v}T12:00:00` : v); return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : ''; }
    case 'pluralize': { const n = Number(a('count')); return `${Number.isFinite(n) ? n : 0} ${n === 1 ? String(a('one') ?? '') : String(a('other') ?? a('one') ?? '')}`.trim(); }
    case 'sum': { let n = 0; for (const k of Object.keys(args)) { const v = Number(a(k)); if (Number.isFinite(v)) n += v; } return String(Math.round(n * 100) / 100); }
    case 'formatString': return String(a('template') ?? '').replace(/\{(\w+)\}/g, (_, k) => { const v = a(k); return v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); });
    default: return '';
  }
}

/** A dynamic value as the renderer shows it. */
export function resolveValue(v: DynamicValue | undefined, model: unknown, scope = ''): unknown {
  if (v && typeof v === 'object') {
    if ('@path' in v) return getPath(model, v['@path'], scope);
    if ('@call' in v) return (FUNCTIONS as readonly string[]).includes(v['@call']) ? fmt(v['@call'], (v.args ?? {}) as Record<string, unknown>, model, scope) : '';
  }
  return v;
}
export function resolveText(v: DynamicValue | undefined, model: unknown, scope = ''): string {
  const r = resolveValue(v, model, scope);
  return r == null ? '' : typeof r === 'object' ? JSON.stringify(r) : String(r);
}

/** Every event a surface can fire, with its declared context keys: the server's check on a tap. */
export function declaredActions(surface: Surface): Map<string, { contextKeys: string[]; components: string[] }> {
  const out = new Map<string, { contextKeys: string[]; components: string[] }>();
  for (const c of surface.components) {
    const e = (c.action as A2uiAction | undefined)?.event;
    if (!e?.name) continue;
    const cur = out.get(e.name) ?? { contextKeys: [], components: [] };
    for (const k of Object.keys(e.context ?? {})) if (!cur.contextKeys.includes(k)) cur.contextKeys.push(k);
    cur.components.push(c.id);
    out.set(e.name, cur);
  }
  return out;
}

/** What a tap sends: the action's context and message resolved against the current data model. */
export function resolveAction(action: A2uiAction, model: unknown, scope = ''): { name: string; userMessage: string | null; context: Record<string, JsonPrimitive> } {
  const context: Record<string, JsonPrimitive> = {};
  for (const [k, v] of Object.entries(action.event.context ?? {})) {
    const r = resolveValue(v, model, scope);
    context[k] = r == null ? null : typeof r === 'object' ? JSON.stringify(r).slice(0, LIMITS.string) : typeof r === 'string' ? r.slice(0, LIMITS.string) : (r as JsonPrimitive);
  }
  const msg = action.event.userMessage === undefined ? null : resolveText(action.event.userMessage, model, scope).slice(0, LIMITS.string) || null;
  return { name: action.event.name, userMessage: msg, context };
}

// ── Wire format ─────────────────────────────────────────────────────────────

/** A2UI 1.0 messages that create the surface (components and data in one createSurface). */
export function toA2uiMessages(surface: Surface): Record<string, unknown>[] {
  return [{ version: A2UI_VERSION, createSurface: { surfaceId: surface.surfaceId, catalogId: surface.catalogId, components: surface.components, ...(surface.dataModel ? { dataModel: surface.dataModel } : {}) } }];
}

/** Declarative path: a server-owned card as a one-component surface. */
export function cardToSurface(card: { id: string; meta?: { label?: string } }): Surface {
  const id = `card_${String(card.id).replace(/[^A-Za-z0-9_]/g, '_')}`.slice(0, 64);
  return { surfaceId: id, catalogId: AXIOM_CATALOG_ID, title: card.meta?.label?.slice(0, 80), components: [{ id: 'root', component: 'AxiomCard', card }] };
}

/** The catalog as the agent sees it (tool description), without server-only parts. */
export function catalogForPrompt(): string {
  return Object.entries(CATALOG).filter(([, s]) => !s.serverOnly).map(([name, spec]) => {
    const props = Object.entries(spec.props).map(([p, ps]) => `${p}${ps.required ? '' : '?'}${ps.oneOf ? `(${ps.oneOf.join('|')})` : ''}`).join(', ');
    return `- ${name}: ${spec.description} Props: ${props}.`;
  }).join('\n');
}
