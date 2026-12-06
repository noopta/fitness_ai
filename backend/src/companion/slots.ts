// Slot-filled messages. The model never writes a number, a time, a price or a
// place name into a message. It writes a template with named {{slots}} and,
// for each slot, says which receipt (and which option record) the value comes
// from and how to format it. Code reads the value out of the ledger and
// formats it. So:
//
//   - a number no tool returned cannot appear (any digit outside a slot is refused);
//   - one option's facts all come from one record (no mixing place A with item B);
//   - "20:00" becomes "8 pm" and kilograms become the user's unit here, not in the model.
//
// What this does NOT stop: a fact stated in plain words in the template (a
// place name typed out, "open now", "in stock"). Those are caught by prompt
// rules, the banned-claims list below and human review of the shadow log.

import { FactLedger, findRecord, readPath } from './ledger.js';

export type SlotFormat = 'text' | 'int' | 'number' | 'grams' | 'mg' | 'kcal' | 'duration_min' | 'time_local_12h' | 'weight' | 'distance' | 'money' | 'percent' | 'date_local' | 'hours' | 'days';

export const SLOT_FORMATS: SlotFormat[] = ['text', 'int', 'number', 'grams', 'mg', 'kcal', 'duration_min', 'time_local_12h', 'weight', 'distance', 'money', 'percent', 'date_local', 'hours', 'days'];

export interface SlotRef {
  receiptId: string;
  /** The option record inside that receipt, when the value belongs to one. */
  recordId?: string;
  field: string;
  format: SlotFormat;
  /** Slots about the same option share a group; one group = one record. Default "main". */
  group?: string;
}

export interface Template { template: string; slots?: Record<string, SlotRef> }

export interface RenderCtx { unit: 'metric' | 'imperial'; tz: string; currency?: string }

export type RenderResult = { ok: true; text: string; values: Record<string, string> } | { ok: false; reason: string };

export const MAX_TEMPLATE_CHARS = 420;
export const MAX_RENDERED_CHARS = 520;

const PLACEHOLDER = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g;

/** Claims no tool can back today (stock, guarantees) and anything that names a source site. */
const BANNED_CLAIMS = /\b(in stock|guaranteed?|on sale|discount(ed)?|cheapest|best price|doctor[- ]approved|clinically proven)\b/i;
// A name can be quoted from a third-party listing: no links, domains, handles or phone numbers ride along.
// A full stop followed by a space starts a sentence ("left. To close it"), so only "name.ending" and "name .ending" count as a domain.
export const SOURCE_LEAK = /([a-z]{2,}:\/\/|www\.|(?<![\p{L}\p{N}-])[\p{L}\p{N}-]+\s?\.(com|ca|org|net|io|co|xyz|app|dev|me|ly|gg|uk|us|biz|info|shop|store|link|site|online|ai|fit|tv|gd|to|cc|de|fr)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}-])[\p{L}\p{N}-]{3,}\s?\.\p{L}{2,}(?!\p{L})|\(\.\)|@[\p{L}\p{N}_]|(?:\d[^\p{L}\d]{0,4}){6,}\d)/iu;
/** The link, domain and handle part alone, for a whole rendered message (which is full of real numbers). */
const LINKISH = /([a-z]{2,}:\/\/|www\.|(?<![\p{L}\p{N}-])[\p{L}\p{N}-]+\s?\.(com|ca|org|net|io|co|xyz|app|dev|me|ly|gg|uk|us|biz|info|shop|store|link|site|online|ai|fit|tv|gd|to|cc|de|fr)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}-])[\p{L}\p{N}-]{3,}\s?\.\p{L}{2,}(?!\p{L})|\(\.\)|@[\p{L}\p{N}_])/iu;
/** Wording that reads as an order to a model. Checked on quoted values only, where a sentence has no business being. */
const INSTRUCTION = /\b(ignor\w*|disregard\w*|forget)\b.*\b(above|previous|prior|instructions?|rules?)\b/i;

/** Look-alike and invisible characters folded to what they imitate, so a pattern sees what a reader sees. */
export function fold(text: string): string {
  return text.normalize('NFKC')
    .replace(/[\p{Cf}\p{Mn}\p{Me}\u034f\u2028\u2029\ufe00-\ufe0f]/gu, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u3002\uff61\u2024\u00b7\u2022]/g, '.')
    .replace(/\p{Nd}/gu, (d) => { const n = '0123456789'.indexOf(d); return n >= 0 ? d : String((d.codePointAt(0)! - zeroOf(d.codePointAt(0)!)) % 10); });
}
/** The code point of the zero in a digit's block (Unicode decimal digits come in runs of ten). */
function zeroOf(cp: number): number { let z = cp; while (/\p{Nd}/u.test(String.fromCodePoint(z - 1))) z--; return z; }

/** True when text carries a link, domain, handle, email or phone number. */
export function leaksSource(text: string): boolean {
  return SOURCE_LEAK.test(fold(text));
}

const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f{}<>\u00ad\u200b-\u200f\u2028-\u202f\u2060-\u2064\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();

function fmtNumber(n: number, digits = 0): string {
  const r = digits ? Math.round(n * 10 ** digits) / 10 ** digits : Math.round(n);
  return r.toLocaleString('en-US', { maximumFractionDigits: digits });
}

/** "20:00" or an ISO instant → "8 pm" / "8:30 pm" in the user's zone. */
export function time12h(value: unknown, tz: string): string | null {
  let h: number, m: number;
  const s = String(value);
  const hm = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (hm) { h = Number(hm[1]); m = Number(hm[2]); }
  else {
    const t = Date.parse(s);
    if (Number.isNaN(t)) return null;
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    h = Number(p.hour) % 24; m = Number(p.minute);
  }
  if (!(h >= 0 && h <= 24) || !(m >= 0 && m < 60)) return null;
  h %= 24;
  if (h === 0 && m === 0) return 'midnight';
  if (h === 12 && m === 0) return 'noon';
  const suffix = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m ? `${h12}:${String(m).padStart(2, '0')} ${suffix}` : `${h12} ${suffix}`;
}

/**
 * Pure: the formats that may print a field, from the unit in its name. A
 * value can trace to a real receipt and still be wrong if days are printed
 * as minutes, so the unit is checked in code, not left to the model. Null
 * means the name carries no unit and any format is allowed.
 */
export function formatsFor(field: string): SlotFormat[] | null {
  const full = leafOf(field);
  // "proteinMin", "hr_max": a lower or upper bound, not minutes. The unit, if any, is in the rest of the name.
  const bound = /(protein|carbs?|fat|fiber|kcal|calories|weight|load|target|range|reps?|sets?|hr|bpm|rate|temp|temperature|g|kg|lb|lbs)_(min|max)$/.test(full);
  // A rate ("protein_per_kg", "price_per_kg") or a share ("body_fat", "calories_from_fat") is not the unit its last word suggests.
  if (/_per_|_from_|(^|_)body_fat/.test(full) && !/(_pct|percent)$/.test(full)) return /days_per_week$/.test(full) ? ['int', 'number'] : null;
  // "calories_today", "protein_g_remaining": the qualifier comes after the unit.
  const leaf = full.replace(/_(min|max)$/, (m) => (bound ? '' : m)).replace(/_(today|so_far|total|avg|average|target|remaining|left|goal|eaten|logged)$/, '');
  if (/(^|_)(kcal|calories|tdee)$/.test(leaf)) return ['kcal', 'int', 'number'];
  if (/(^|_)mg$/.test(leaf)) return ['mg', 'int', 'number'];
  if (/(^|_)(g|grams|protein|carbs|carbohydrates|fat|fiber|fibre|sugar)$/.test(leaf)) return ['grams', 'int', 'number'];
  // The weight format converts from kilograms, so a value already in pounds may only be printed as it is.
  // A change in weight can be zero or negative, which the weight format (a body or bar weight) refuses: print it as a number followed by "kg".
  if (/(^|_)(delta|change|diff)(_|$)/.test(leaf) && /(^|_)kg$/.test(leaf)) return ['number', 'int'];
  // "current1RMkg" splits as "current1_rmkg".
  if (/(^|_|rm)kg$/.test(leaf)) return ['weight', 'number'];
  if (/(^|_)(lb|lbs)$/.test(leaf)) return ['number', 'int'];
  if (bound) return null;
  if (/(_min|_min_ago|(^|_)minutes|minutes_ago|duration_min)$/.test(leaf)) return ['duration_min', 'int', 'number'];
  if (/(^|_)(hours|hrs)$/.test(leaf)) return ['hours', 'number'];
  if (/(days_ago|_days|^days)$/.test(leaf)) return ['days', 'int', 'number'];
  if (/(^|_)weeks(_ago)?$/.test(leaf)) return ['int', 'number'];
  if (/(days_per_week|_last_7|_last_14d|_count|(^|_)meals|(^|_)hour|(^|_)steps)$/.test(leaf) || /^sessions_/.test(leaf) || /_today$/.test(full)) return ['int', 'number'];
  if (/(_hr|_ms|_bpm|streak|days_this_week)$/.test(leaf)) return ['int', 'number'];
  if (/(_at|(^|_)(date|due|opens|closes))$/.test(leaf)) return ['time_local_12h', 'date_local'];
  if (/(^|_)m$/.test(leaf) || /_meters$/.test(leaf)) return ['distance', 'int', 'number'];
  if (/(^|_)(km|mi|miles)$/.test(leaf)) return ['number', 'int'];
  if (/(price|cost)$/.test(leaf)) return ['money', 'number'];
  if (/(_pct|percent)$/.test(leaf) || /(^|_)(pct|percent)_of(_[a-z_]+)?$/.test(full)) return ['percent', 'number', 'int'];
  if (/(title|name|label)$/.test(leaf)) return ['text'];
  return null;
}

/** Formats that print a unit with the number. */
export const UNIT_FORMATS: SlotFormat[] = ['grams', 'mg', 'kcal', 'duration_min', 'hours', 'days', 'distance', 'weight', 'money', 'percent'];

/** Formats that claim nothing about what the number measures. A field whose name says nothing about its unit may use only these. */
export const UNITLESS_FORMATS: SlotFormat[] = ['text', 'int', 'number'];

function leafOf(field: string): string {
  // The last named part: "weightsKg.0" and "weightsKg[0]" are both about weightsKg.
  const raw = field.split('.').map((p) => p.replace(/\[\d+\]$/, '')).filter((p) => p && !/^\d+$/.test(p)).pop() ?? '';
  // The registry's read tools use camelCase (proteinG, weightKg, restingHr); the engine's own records use snake_case.
  return raw.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

/** Pure: the exact unit a field's name states ("kg", "min", "m"), "count" for plain counts, "other" for text and times, or null when the name states none. */
export function unitOf(field: string): string | null {
  const leaf = leafOf(field);
  const f = formatsFor(field);
  if (!f) return null;
  switch (f[0]) {
    case 'kcal': return 'kcal'; case 'mg': return 'mg'; case 'grams': return 'g'; case 'weight': return 'kg';
    case 'duration_min': return 'min'; case 'hours': return 'h'; case 'days': return 'day'; case 'distance': return 'm';
    case 'money': return 'money'; case 'percent': return 'pct';
    case 'text': case 'time_local_12h': return 'other';
  }
  if (/(^|_)(lb|lbs)(_|$)/.test(leaf)) return 'lb';
  if (/(^|_)kg$/.test(leaf)) return 'kg';
  if (/(^|_)km(_|$)/.test(leaf)) return 'km';
  if (/(^|_)(mi|miles)(_|$)/.test(leaf)) return 'mi';
  if (/(^|_)weeks(_|$)/.test(leaf)) return 'week';
  if (/(_hr|_bpm)$/.test(leaf)) return 'bpm';
  if (/(^|_)steps$/.test(leaf)) return 'steps';
  return 'count';
}

const UNIT_WORDS: [RegExp, string][] = [
  [/^(min|mins|minutes?)$/i, 'min'], [/^(h|hr|hrs|hours?)$/i, 'h'], [/^(days?)$/i, 'day'], [/^(s|secs?|seconds?)$/i, 'sec'], [/^(weeks?|wks?)$/i, 'week'], [/^(months?)$/i, 'month'], [/^(years?|yrs?)$/i, 'year'],
  [/^(g|grams?|grammes?)$/i, 'g'], [/^(mg|milligrams?|milligrammes?)$/i, 'mg'], [/^(kcals?|cals?|calories?|kilocalories?)$/i, 'kcal'], [/^(kj|kilojoules?)$/i, 'kj'],
  [/^(m|meters?|metres?)$/i, 'm'], [/^(km|kms|kilometers?|kilometres?)$/i, 'km'], [/^(mi|miles?)$/i, 'mi'], [/^(ft|feet|yards?|yds?)$/i, 'ft'],
  [/^(kgs?|kilos?|kilograms?|kilogrammes?)$/i, 'kg'], [/^(lbs?|pounds?)$/i, 'lb'], [/^(oz|ounces?)$/i, 'oz'], [/^(percent|pct)$/i, 'pct'], [/^(dollars?|bucks?)$/i, 'money'], [/^(k|thousand)$/i, 'scale'], [/^(ml|l|litres?|liters?)$/i, 'ml'], [/^(bpm)$/i, 'bpm'], [/^(steps?)$/i, 'steps'], [/^(nights?)$/i, 'night'],
];

/**
 * Pure: a slot printed as a plain number and followed, within the same
 * clause, by a unit word in the next two words ("{{n}} min ago", "{{n}} (km)",
 * "{{n}} quick minutes", "{{n}}K") must have that word be the exact unit in
 * the field's name. A field with no unit in its name may not be given one in
 * words. Returns the offending word, or null.
 */
export function unitWordProblem(template: string, name: string, field: string, format: SlotFormat): string | null {
  if (format !== 'int' && format !== 'number') return null;
  const unit = unitOf(field);
  if (unit === 'other') return null;
  const esc = name.replace(/[^a-zA-Z0-9_]/g, '');
  const folded = fold(template);
  // A symbol states a unit as surely as a word: "{{n}}%", "{{n}} per cent", "${{n}}", "{{n}}$".
  const slot = `\\{\\{\\s*${esc}\\s*\\}\\}`;
  if (unit !== 'pct' && new RegExp(`${slot}\\s*(%|per\\s?cent\\b)`, 'i').test(folded)) return '%';
  if (unit !== 'money' && new RegExp(`[$\\u00a3\\u20ac\\u00a5]\\s?${slot}|${slot}\\s?[$\\u00a3\\u20ac\\u00a5]`).test(folded)) return '$';
  const leaf = leafOf(field);
  // A change in weight is a plain number in kilograms: it must say so, right after the number.
  if (unit === 'kg' && !new RegExp(`${slot}\\s?kg\\b`, 'i').test(folded)) return 'a missing "kg" after the number';
  // A possessive or quoted unit is still that unit ("minutes' walk", "km's"); a contraction is its own word ("that's" is not "s").
  const bare = (w: string) => w.replace(/^'+/, '').replace(/'s?$/, '');
  const hitOf = (w: string | undefined) => (w ? UNIT_WORDS.find(([re]) => re.test(bare(w))) : undefined);
  const RANK: Record<string, number> = { sec: 0, min: 1, h: 2, day: 3, night: 3, week: 4, month: 5, year: 6 };
  const daysCount = unit === 'count' && /days|streak|sessions|logged/.test(leaf);
  // Up to two words after the slot; sentence punctuation ends the clause, brackets and spaces do not.
  // An apostrophe is part of its word, so the "s" of "that's" is not read as seconds.
  for (const m of folded.matchAll(new RegExp(`${slot}[^a-zA-Z'{.!?;:,]*([a-zA-Z']+)(?:[^a-zA-Z'{.!?;:,]+([a-zA-Z']+))?`, 'g'))) {
    const first = hitOf(m[1]), second = hitOf(m[2]);
    if (first && first[1] !== unit) {
      // A count of days or sessions may be followed by "days".
      if (!(daysCount && first[1] === 'day')) return m[1];
    }
    if (second && second[1] !== unit) {
      // "{{n}} training days a week", "{{n}} logged days this week".
      if (daysCount && second[1] === 'day') continue;
      const period = second[1] in RANK;
      // A rate over a period: "{{n}} per week", "{{n}} a day", "{{n}} hours a night". For a value that is itself a time,
      // only over a longer period, and "a"/"an" only with night ("{{min}} an hour" and "{{days}} a week ago" are wrong).
      if (/^(last|all|next)$/i.test(m[1]) && ['night', 'week', 'month', 'year'].includes(second[1]) && /^(nights?|weeks?|months?|years?)$/i.test(bare(m[2]!)) && !/s$/i.test(bare(m[2]!)) && !(unit! in RANK)) continue;
      if (period && /^(per|each|every|this)$/i.test(m[1]) && (!(unit! in RANK) || RANK[second[1]] > RANK[unit!])) continue;
      if (period && /^(a|an)$/i.test(m[1]) && (!(unit! in RANK) || second[1] === 'night')) continue;
      // "a {{n}}-day week", "{{n}} sessions a week" written as "sessions/week".
      if (unit === 'count' && ['week', 'month', 'year'].includes(second[1]) && (first?.[1] === 'day' || /^(sessions?|workouts?|times?|days?)$/i.test(m[1]))) continue;
      return m[2];
    }
  }
  return null;
}

/** Format one value. Null when the value does not fit the format (a string where a number is needed, and so on). */
export function formatValue(value: unknown, format: SlotFormat, ctx: RenderCtx): string | null {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : NaN;
  const needNum = () => (Number.isFinite(num) ? num : null);
  switch (format) {
    case 'text': {
      if (typeof value !== 'string') return null;
      const t = clean(value);
      if (!t || t.length > 80 || leaksSource(value) || leaksSource(t) || INSTRUCTION.test(fold(value))) return null;
      return t;
    }
    case 'int': { const n = needNum(); return n == null ? null : fmtNumber(n); }
    case 'number': { const n = needNum(); return n == null ? null : fmtNumber(n, 1); }
    case 'grams': { const n = needNum(); return n == null || n < 0 ? null : `${fmtNumber(n)} g`; }
    case 'mg': { const n = needNum(); return n == null || n < 0 ? null : `${fmtNumber(n)} mg`; }
    case 'kcal': { const n = needNum(); return n == null || n < 0 ? null : `${fmtNumber(n)} kcal`; }
    case 'percent': { const n = needNum(); return n == null ? null : `${fmtNumber(n)}%`; }
    case 'days': { const n = needNum(); if (n == null || n < 0) return null; const d = Math.round(n); return `${d} ${d === 1 ? 'day' : 'days'}`; }
    case 'hours': { const n = needNum(); return n == null || n < 0 ? null : `${fmtNumber(n, 1)} h`; }
    case 'duration_min': {
      const n = needNum();
      if (n == null || n < 0) return null;
      const mins = Math.round(n);
      if (mins < 60) return `${mins} min`;
      const h = Math.floor(mins / 60), r = mins % 60;
      return r ? `${h} h ${r} min` : `${h} h`;
    }
    case 'time_local_12h': return time12h(value, ctx.tz);
    case 'weight': {
      // Canonical kilograms in, the user's unit out.
      const n = needNum();
      if (n == null || n <= 0) return null;
      return ctx.unit === 'metric' ? `${fmtNumber(n, 1)} kg` : `${fmtNumber(n * 2.2046226218)} lb`;
    }
    case 'distance': {
      // Metres in.
      const n = needNum();
      if (n == null || n < 0) return null;
      if (ctx.unit === 'metric') return n < 950 ? `${fmtNumber(Math.round(n / 50) * 50)} m` : `${fmtNumber(n / 1000, 1)} km`;
      const mi = n / 1609.344;
      return mi < 0.2 ? `${fmtNumber(Math.round((n * 3.28084) / 50) * 50)} ft` : `${fmtNumber(mi, 1)} mi`;
    }
    case 'money': {
      const n = needNum();
      if (n == null || n < 0) return null;
      return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
    case 'date_local': {
      const s = String(value);
      const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T12:00:00Z`) : Date.parse(s);
      if (Number.isNaN(t)) return null;
      return new Intl.DateTimeFormat('en-GB', { timeZone: /^\d{4}-\d{2}-\d{2}$/.test(s) ? 'UTC' : ctx.tz, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(t));
    }
    default: return null;
  }
}

/** A caveat code attached to a record's field ("holiday hours may differ"), appended by code so the hedge cannot be left out. */
function caveatFor(record: Record<string, unknown> | null, field: string): string {
  const c = record && (record as any).caveats;
  const text = c && typeof c === 'object' ? (c as Record<string, unknown>)[field] : null;
  return typeof text === 'string' && text.trim() ? ` (${clean(text).slice(0, 60)})` : '';
}

/** Render one template against the ledger, or say why it cannot be rendered. */
export function renderTemplate(t: Template, ledger: FactLedger, ctx: RenderCtx): RenderResult {
  const template = typeof t?.template === 'string' ? t.template : '';
  if (!template.trim()) return { ok: false, reason: 'empty_template' };
  if (template.length > MAX_TEMPLATE_CHARS) return { ok: false, reason: 'template_too_long' };
  const slots = t.slots && typeof t.slots === 'object' ? t.slots : {};

  const bare = template.replace(PLACEHOLDER, ' ');
  if (/[{}]/.test(bare)) return { ok: false, reason: 'malformed_placeholder' };
  // The rule that makes an uncited number impossible.
  if (/[\p{N}]/u.test(bare)) return { ok: false, reason: 'raw_digit' };
  if (BANNED_CLAIMS.test(bare)) return { ok: false, reason: 'banned_claim' };
  if (leaksSource(bare)) return { ok: false, reason: 'source_leak' };

  const used = new Set<string>();
  for (const m of template.matchAll(PLACEHOLDER)) used.add(m[1]);
  for (const name of used) if (!slots[name]) return { ok: false, reason: `unbound_slot:${name}` };

  // One group = one record.
  const groups = new Map<string, string>();
  for (const name of used) {
    const s = slots[name];
    if (!s.recordId) continue;
    const g = s.group ?? 'main';
    const key = `${s.receiptId}/${s.recordId}`;
    const seen = groups.get(g);
    if (seen && seen !== key) return { ok: false, reason: `mixed_records:${g}` };
    groups.set(g, key);
  }

  const values: Record<string, string> = {};
  for (const name of used) {
    const s = slots[name];
    if (!s || typeof s.receiptId !== 'string' || typeof s.field !== 'string') return { ok: false, reason: `bad_slot:${name}` };
    if (!SLOT_FORMATS.includes(s.format)) return { ok: false, reason: `bad_format:${name}` };
    const entry = ledger.get(s.receiptId);
    if (!entry) return { ok: false, reason: `no_receipt:${s.receiptId}` };
    let root: unknown = entry.result;
    let record: Record<string, unknown> | null = null;
    if (s.recordId) {
      record = findRecord(entry.result, s.recordId);
      if (!record) return { ok: false, reason: `no_record:${s.recordId}` };
      root = record;
    }
    const r = readPath(root, s.field);
    if (!r.ok) return { ok: false, reason: `${r.error}:${name}` };
    const allowed = formatsFor(s.field);
    // A field whose name states a unit is printed by that unit's format and no other, so the number always carries its own unit.
    const must = allowed && UNIT_FORMATS.includes(allowed[0]) ? [allowed[0]] : allowed;
    if (must && !must.includes(s.format)) return { ok: false, reason: `unit_mismatch:${name}: ${s.field} must use format ${must.join(' or ')}${must !== allowed ? ' (it prints the unit; do not write the unit in words)' : ''}` };
    if (!allowed && !UNITLESS_FORMATS.includes(s.format)) return { ok: false, reason: `unit_mismatch:${name}: the unit of ${s.field} is not known; use format number with no unit word, or cite a field whose name carries its unit` };
    const word = unitWordProblem(template, name, s.field, s.format);
    if (word) return { ok: false, reason: `unit_mismatch:${name}: ${s.field} is not in "${word}"; ${allowed && !['int', 'number'].includes(allowed[0]) ? `use format ${allowed[0]} and drop the unit word` : 'drop the unit word'}` };
    const text = formatValue(r.value, s.format, ctx);
    if (text == null) return { ok: false, reason: `format_mismatch:${name}` };
    values[name] = text + caveatFor(record, s.field);
  }

  const text = template.replace(PLACEHOLDER, (_m, name: string) => values[name]).replace(/\s+/g, ' ').trim();
  if (text.length > MAX_RENDERED_CHARS) return { ok: false, reason: 'rendered_too_long' };
  // Checked again on the whole message: a template and a value can each be clean and still spell a domain or handle together.
  if (LINKISH.test(fold(text))) return { ok: false, reason: 'source_leak' };
  return { ok: true, text, values };
}

/** Receipts a template draws on, in order of first use (shown under the turn as what was checked). */
export function receiptsUsed(t: Template): string[] {
  const out: string[] = [];
  for (const m of (t.template ?? '').matchAll(PLACEHOLDER)) {
    const s = t.slots?.[m[1]];
    if (s && !out.includes(s.receiptId)) out.push(s.receiptId);
  }
  return out;
}
