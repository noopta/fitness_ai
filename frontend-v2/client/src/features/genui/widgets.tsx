// Widget primitives for generative UI on the web (design: "Axiom gen-UI
// widgets v2" canvas). Same look and behaviour as the app's widgets.tsx:
// the agent picks a tone and a shell; these own colors, motion and feel.
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type PointerEvent as RPointerEvent } from 'react';
import { TONE_COLORS, MACRO_COLORS, type Tone, type Shell, type MacroKey } from '@axiom/genui-core';

export interface WidgetTheme { tone: Tone; dark: boolean; tinted: boolean }
const ThemeCtx = createContext<WidgetTheme>({ tone: 'neutral', dark: false, tinted: false });
export const useWidgetTheme = () => useContext(ThemeCtx);
const toneOf = (t?: string): Tone => (t && t in TONE_COLORS ? (t as Tone) : 'neutral');
const fmt = (n: number) => (Number.isInteger(n) ? n.toLocaleString('en-US') : n.toFixed(1));
const ink = (t: WidgetTheme) => (t.dark ? '#fafafa' : '#09090b');
const muted = (t: WidgetTheme) => (t.dark ? '#a1a1aa' : '#71717a');
const track = (t: WidgetTheme) => (t.dark ? 'rgba(255,255,255,0.1)' : t.tinted ? 'rgba(255,255,255,0.7)' : '#f4f4f5');
const line = (t: WidgetTheme) => (t.dark ? 'rgba(255,255,255,0.14)' : '#e4e4e7');
const EASE = 'cubic-bezier(.16,1,.3,1)';

/** 0 on the first paint, then the value: lets CSS transitions draw rings and fill bars on entry. */
function useEntered<T>(value: T, from: T): T {
  const [v, setV] = useState(from);
  useEffect(() => { const id = requestAnimationFrame(() => setV(value)); return () => cancelAnimationFrame(id); }, [value]);
  return v;
}

const GLYPH: Record<Tone, ReactNode> = {
  train: <path d="M6 7v10M18 7v10M3 10v4M21 10v4M6 12h12" />,
  recover: <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />,
  fuel: <path d="M12 3c4 4 6 7 6 10a6 6 0 0 1-12 0c0-3 2-6 6-10z" />,
  body: <path d="M4 18l6-6 4 4 6-8" />,
  neutral: <path d="M12 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" />,
};

export function WidgetShell({ tone: toneIn, shell = 'raised', label, live, children }: { tone?: string; shell?: Shell; label?: string; live?: boolean; children: ReactNode }) {
  const tone = toneOf(toneIn);
  const c = TONE_COLORS[tone];
  const dark = shell === 'hero';
  const ground = dark ? { background: '#141416', borderRadius: 28 } : shell === 'tinted' ? { background: c.tint } : { background: '#fff', border: '1px solid #e4e4e7', boxShadow: '0 1px 2px rgba(9,9,11,.04), 0 12px 28px -16px rgba(9,9,11,.18)' };
  return (
    <ThemeCtx.Provider value={{ tone, dark, tinted: shell === 'tinted' }}>
      <section data-widget-tone={tone} data-widget-shell={shell} className="axiom-widget flex flex-col gap-4 rounded-3xl p-[18px]" style={{ ...ground, color: dark ? '#fafafa' : '#09090b' }}>
        {label ? (
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-[9px]" style={{ background: dark ? 'rgba(255,255,255,.12)' : shell === 'tinted' ? '#fff' : c.tint }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={dark ? c.soft : c.solid} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{GLYPH[tone]}</svg>
            </span>
            <span className="flex-1 truncate text-[11px] font-bold uppercase leading-[14px] tracking-[0.12em]" style={{ color: dark ? c.soft : c.text }}>{label}</span>
            {live ? <span aria-label="Live" className="h-[7px] w-[7px] animate-pulse rounded-full" style={{ background: dark ? c.soft : c.solid }} /> : null}
          </div>
        ) : null}
        {children}
      </section>
    </ThemeCtx.Provider>
  );
}

// ── Ring ─────────────────────────────────────────────────────────────────────
export function RingWidget({ rings, center, centerLabel }: { rings: { label: string | number; value: number; max: number; tone?: string }[]; center?: string; centerLabel?: string }) {
  const t = useWidgetTheme();
  const [focus, setFocus] = useState<number | null>(null);
  const size = 132, stroke = 11;
  const drawn = useEntered(1, 0);
  const focused = focus != null ? rings[focus] : null;
  return (
    <div className="flex items-center gap-4">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} aria-hidden>
          {rings.map((r, i) => {
            const rad = size / 2 - stroke / 2 - i * (stroke + 5);
            const circ = 2 * Math.PI * rad;
            const pct = Math.max(0, Math.min(1, r.value / r.max)) * drawn;
            const col = TONE_COLORS[toneOf(r.tone ?? t.tone)][t.dark ? 'soft' : 'solid'];
            return (
              <g key={i}>
                <circle cx={size / 2} cy={size / 2} r={rad} fill="none" stroke={track(t)} strokeWidth={stroke} />
                <circle cx={size / 2} cy={size / 2} r={rad} fill="none" stroke={col} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - pct)}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: `stroke-dashoffset .8s ${EASE}, opacity .25s`, opacity: focus != null && focus !== i ? 0.25 : 1 }} />
              </g>
            );
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-[30px] font-bold leading-[34px] tracking-[-0.03em] tabular-nums">{focused ? fmt(focused.value) : center ?? ''}</span>
          {focused || centerLabel ? <span className="text-xs" style={{ color: muted(t) }}>{focused ? String(focused.label) : centerLabel}</span> : null}
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-1">
        {rings.map((r, i) => {
          const on = focus === i;
          return (
            <button key={i} type="button" aria-pressed={on} onClick={() => setFocus(on ? null : i)}
              className="flex min-h-10 items-center gap-2.5 rounded-[14px] px-2.5 text-left transition-[background-color,opacity] active:scale-[.97]"
              style={{ background: on ? (t.dark ? 'rgba(255,255,255,.12)' : '#f4f4f5') : 'transparent', opacity: focus != null && !on ? 0.5 : 1, color: ink(t) }}>
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: TONE_COLORS[toneOf(r.tone ?? t.tone)][t.dark ? 'soft' : 'solid'] }} />
              <span className="flex-1 truncate text-[13px] font-semibold">{String(r.label)}</span>
              <span className="text-[13px] font-bold tabular-nums">{fmt(r.value)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Meter and MacroBars ──────────────────────────────────────────────────────
function Fill({ pct, color, delay = 0, faded }: { pct: number; color: string; delay?: number; faded?: boolean }) {
  const w = useEntered(Math.max(0, Math.min(100, pct)), 0);
  return <span className="block h-full" style={{ width: `${w}%`, background: color, opacity: faded ? 0.4 : 1, transition: `width .7s ${EASE} ${delay}ms` }} />;
}

export function MeterView({ label, value, max, unit, macro }: { label: string; value: number; max: number; unit?: string; macro?: MacroKey }) {
  const t = useWidgetTheme();
  const col = macro ? MACRO_COLORS[macro] : TONE_COLORS[t.tone];
  const v = Number.isFinite(value) ? value : 0;
  const diff = Math.round(v - max);
  const u = unit ? ` ${unit}` : '';
  return (
    <div className="flex flex-col gap-2" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={v}>
      <div className="flex items-baseline gap-1.5">
        <span className="text-4xl font-bold leading-10 tracking-[-0.04em] tabular-nums">{fmt(v)}</span>
        <span className="text-[15px] font-semibold" style={{ color: muted(t) }}>/ {fmt(max)}{u}</span>
        <span className="ml-auto rounded-full px-2.5 py-1 text-xs font-bold" style={diff === 0 ? { background: '#09090b', color: '#fff' } : { background: t.dark ? 'rgba(255,255,255,.12)' : col.tint, color: t.dark ? '#fafafa' : col.text }}>
          {diff === 0 ? 'On target' : diff < 0 ? `${-diff}${u} to go` : `${diff}${u} over`}
        </span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-[5px]" style={{ background: t.dark ? 'rgba(255,255,255,.1)' : col.tint }}><Fill pct={(v / Math.max(1, max)) * 100} color={col.solid} /></div>
      <span className="text-xs" style={{ color: muted(t) }}>{label}</span>
    </div>
  );
}

export interface MacroBarRow { macro: MacroKey; have: number; add?: number; plan?: number; goal: number }
export function MacroBarsView({ rows }: { rows: MacroBarRow[] }) {
  const t = useWidgetTheme();
  const anyAdd = rows.some((r) => r.add), anyPlan = rows.some((r) => r.plan);
  return (
    <div className="flex flex-col gap-3" data-macro-bars>
      {anyAdd || anyPlan ? (
        <div className="flex gap-3 text-[11px]" style={{ color: muted(t) }} aria-hidden>
          <span className="inline-flex items-center gap-1"><span className="h-1.5 w-2.5 rounded-sm bg-zinc-400" />Before</span>
          {anyAdd ? <span className="inline-flex items-center gap-1"><span className="h-1.5 w-2.5 rounded-sm" style={{ background: ink(t) }} />This meal</span> : null}
          {anyPlan ? <span className="inline-flex items-center gap-1"><span className="h-1.5 w-2.5 rounded-sm border-[1.5px] border-dashed" style={{ borderColor: ink(t) }} />Planned</span> : null}
        </div>
      ) : null}
      {rows.map((r, i) => {
        const c = MACRO_COLORS[r.macro];
        const total = r.have + (r.add ?? 0) + (r.plan ?? 0);
        const left = Math.round(r.goal - total);
        const pct = (n: number) => Math.max(0, (n / r.goal) * 100);
        const before = Math.min(100, pct(r.have));
        const add = Math.min(100 - before, pct(r.add ?? 0));
        const plan = Math.min(100 - before - add, pct(r.plan ?? 0));
        const u = c.unit ? ` ${c.unit}` : '';
        const leftText = left >= 0 ? `${fmt(left)}${u} left` : `${fmt(-left)}${u} over`;
        return (
          <div key={r.macro} className="flex flex-col gap-1.5" aria-label={`${c.label}: ${fmt(total)} of ${fmt(r.goal)}${u}${r.add ? `, ${fmt(r.add)} from this meal` : ''}, ${leftText}`}>
            <div className="flex items-baseline justify-between gap-2 text-[13px]">
              <span className="font-bold">{c.label}{r.add ? <span className="ml-1.5 font-semibold" style={{ color: t.dark ? c.solid : c.text }}>+{fmt(r.add)}{c.unit}</span> : null}</span>
              <span style={{ color: muted(t) }}><b className="font-semibold" style={{ color: ink(t) }}>{fmt(total)}</b> / {fmt(r.goal)}{c.unit} · <span style={left < 0 ? { color: MACRO_COLORS.fat.text, fontWeight: 600 } : undefined}>{leftText}</span></span>
            </div>
            <div className="flex h-2.5 overflow-hidden rounded-[5px]" style={{ background: track(t) }}>
              <Fill pct={before} color={c.solid} delay={i * 60} faded={!!(r.add || r.plan)} />
              {r.add ? <Fill pct={add} color={c.solid} delay={i * 60 + 150} /> : null}
              {r.plan ? <span className="block h-full rounded-r-[5px] border-[1.5px] border-l-0 border-dashed" style={{ width: `${plan}%`, borderColor: c.solid }} /> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── ChoiceCard, Chips ────────────────────────────────────────────────────────
export function ChoiceCards({ options, value, onPick }: { options: { value: string; title: string | number; stat?: string | number; note?: string | number; bars?: number[] }[]; value: string | null; onPick: (v: string) => void }) {
  const t = useWidgetTheme();
  const c = TONE_COLORS[t.tone];
  return (
    <div role="radiogroup" className="grid gap-2.5" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => {
        const on = value === o.value;
        const hi = Math.max(1, ...(o.bars ?? [1]));
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} onClick={() => onPick(o.value)}
            className="flex min-h-[120px] flex-col items-start gap-1.5 rounded-[18px] p-[13px] text-left transition active:scale-[.97]"
            style={{ border: on ? `2px solid ${ink(t)}` : `1px solid ${line(t)}`, padding: on ? 13 : 14, background: t.dark ? (on ? 'rgba(255,255,255,.08)' : 'transparent') : on ? '#fff' : '#fafafa', opacity: value != null && !on ? 0.55 : 1, color: ink(t), boxShadow: on && !t.dark ? '0 10px 24px -14px rgba(9,9,11,.45)' : undefined }}>
            <span className="flex w-full items-center justify-between gap-2">
              <span className="text-[13px] font-bold leading-[18px]">{String(o.title)}</span>
              <span className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full" style={on ? { background: ink(t) } : { border: `1.5px solid ${t.dark ? '#52525b' : '#d4d4d8'}` }}>
                {on ? <span className="h-1.5 w-1.5 rounded-full" style={{ background: t.dark ? '#09090b' : '#fff' }} /> : null}
              </span>
            </span>
            {o.stat != null ? <span className="text-[28px] font-bold leading-8 tracking-[-0.03em] tabular-nums">{String(o.stat)}</span> : null}
            {o.bars?.length ? (
              <span className="flex h-10 w-full items-end gap-1" aria-hidden>
                {o.bars.map((b, i) => <span key={i} className="flex-1 rounded" style={{ height: `${Math.max(8, (b / hi) * 100) * (on || value == null ? 1 : 0.6)}%`, background: on ? (i === o.bars!.length - 1 ? c.solid : c.soft) : line(t), transition: `height .5s ${EASE}` }} />)}
              </span>
            ) : null}
            {o.note != null ? <span className="text-xs" style={{ color: muted(t) }}>{String(o.note)}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

export function ChipsView({ label, options, value, multi, onChange }: { label?: string; options: { label: string | number; value: string }[]; value: string[]; multi?: boolean; onChange: (v: string[]) => void }) {
  const t = useWidgetTheme();
  const solid = t.tone === 'neutral' || t.dark ? ink(t) : TONE_COLORS[t.tone].solid;
  return (
    <div className="flex flex-col gap-2">
      {label ? <span className="text-[13px] font-semibold" style={{ color: muted(t) }}>{label}</span> : null}
      <div className="flex flex-wrap gap-1.5" role={multi ? 'group' : 'radiogroup'} aria-label={label}>
        {options.map((o) => {
          const on = value.includes(o.value);
          return (
            <button key={o.value} type="button" role={multi ? 'checkbox' : 'radio'} aria-checked={on}
              onClick={() => onChange(multi ? (on ? value.filter((x) => x !== o.value) : [...value, o.value]) : [o.value])}
              className="min-h-10 rounded-full px-3.5 text-sm font-semibold transition active:scale-95"
              style={on ? { background: solid, border: `1px solid ${solid}`, color: t.dark ? '#09090b' : '#fff' } : { border: `1px solid ${line(t)}`, background: t.dark ? 'transparent' : '#fff', color: ink(t) }}>
              {String(o.label)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Dial, EffortScale ────────────────────────────────────────────────────────
export function DialView({ label, value, min = 0, max, step = 1, unit, presets, onChange }: { label: string; value: number; min?: number; max: number; step?: number; unit?: string; presets?: number[]; onChange: (n: number) => void }) {
  const t = useWidgetTheme();
  const v = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
  const to = (n: number) => onChange(Math.round(Math.min(max, Math.max(min, n)) * 100) / 100);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3.5 rounded-[20px] p-2.5" style={{ background: t.dark ? 'rgba(255,255,255,.06)' : '#fafafa' }}>
        <button type="button" aria-label={`Less ${label}`} disabled={v <= min} onClick={() => to(v - step)} className="h-12 w-12 rounded-full text-[22px] transition active:scale-95 disabled:opacity-40" style={{ border: `1px solid ${line(t)}`, background: t.dark ? 'transparent' : '#fff', color: ink(t) }}>−</button>
        <div className="flex flex-1 flex-col items-center" role="status" aria-live="polite" aria-label={label}>
          <span className="text-[40px] font-bold leading-[44px] tracking-[-0.04em] tabular-nums">{fmt(v)}</span>
          <span className="truncate text-xs" style={{ color: muted(t) }}>{unit ? `${unit} · ${label}` : label}</span>
        </div>
        <button type="button" aria-label={`More ${label}`} disabled={v >= max} onClick={() => to(v + step)} className="h-12 w-12 rounded-full text-[22px] transition active:scale-95 disabled:opacity-40" style={{ background: ink(t), color: t.dark ? '#09090b' : '#fff' }}>+</button>
      </div>
      {presets?.length ? (
        <div className="flex gap-1.5">
          {presets.map((p) => (
            <button key={p} type="button" aria-pressed={p === v} onClick={() => to(p)} className="min-h-9 flex-1 rounded-full text-[13px] font-semibold transition active:scale-95"
              style={p === v ? { background: ink(t), color: t.dark ? '#09090b' : '#fff' } : { border: `1px solid ${line(t)}`, color: muted(t) }}>{fmt(p)}{unit && unit.length <= 3 ? unit : ''}</button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function EffortScaleView({ label, value, min = 1, max = 10, words, onChange }: { label: string; value: number; min?: number; max?: number; words?: string[]; onChange: (n: number) => void }) {
  const t = useWidgetTheme();
  const c = TONE_COLORS[t.tone];
  const lo = Math.round(min), hi = Math.max(lo + 1, Math.min(lo + 11, Math.round(max)));
  const v = Number.isFinite(value) ? Math.round(value) : lo;
  const steps = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  const word = words?.[v] ?? words?.[v - lo];
  const solid = t.tone === 'neutral' ? '#09090b' : c.solid;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <span className="text-[13px] font-semibold" style={{ color: muted(t) }}>{label}</span>
        <span className="text-[13px] font-bold" style={{ color: t.dark ? c.soft : c.text }}>{v}{word ? ` · ${word}` : ''}</span>
      </div>
      <div className="flex h-[52px] items-end gap-1" role="radiogroup" aria-label={label}>
        {steps.map((n, i) => (
          <button key={n} type="button" role="radio" aria-checked={n === v} aria-label={String(n)} onClick={() => onChange(n)} className="flex h-full flex-1 items-end">
            <span className="block w-full rounded-md" style={{ height: `${30 + (i / Math.max(1, steps.length - 1)) * 70}%`, background: n === v ? solid : n < v ? c.soft : track(t), transition: 'background-color .15s' }} />
          </button>
        ))}
      </div>
    </div>
  );
}

// ── HoldButton ───────────────────────────────────────────────────────────────
const HOLD_MS = 700;
export function HoldButtonView({ label, onDone }: { label: string; onDone: () => void }) {
  const [p, setP] = useState(0);
  const [done, setDone] = useState(false);
  const raf = useRef(0);
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const finish = () => { setDone(true); setP(1); onDone(); };
  const start = () => {
    if (done) return;
    if (reduced) { finish(); return; }
    const t0 = performance.now();
    const tick = (now: number) => { const x = Math.min(1, (now - t0) / HOLD_MS); setP(x); if (x >= 1) finish(); else raf.current = requestAnimationFrame(tick); };
    raf.current = requestAnimationFrame(tick);
  };
  const stop = () => { cancelAnimationFrame(raf.current); if (!done) setP(0); };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const lower = `${label.charAt(0).toLowerCase()}${label.slice(1)}`;
  return (
    <button type="button" aria-label={label} aria-description={reduced ? undefined : 'Press and hold to confirm'} disabled={done}
      onPointerDown={(e: RPointerEvent) => { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); start(); }} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); start(); } }} onKeyUp={stop}
      className="relative min-h-[52px] select-none overflow-hidden rounded-full text-[15px] font-bold disabled:opacity-60" style={{ background: '#f4e4e7', touchAction: 'none' }}>
      <span className="absolute inset-y-0 left-0" style={{ width: `${p * 100}%`, background: '#A51C30', transition: p === 0 ? 'width .2s ease' : undefined }} />
      <span className="relative" style={{ color: p > 0.45 ? '#fff' : '#7d1524' }}>{done ? `${label}…` : p > 0 ? 'Keep holding…' : `Hold to ${lower}`}</span>
    </button>
  );
}

// ── Scrubber ─────────────────────────────────────────────────────────────────
export function ScrubberView({ series, labels, unit, marker, tone }: { series: { name: string | number; points: number[]; dashed?: boolean }[]; labels?: string[]; unit?: string; marker?: { at: number; label: string | number }; tone?: string }) {
  const t = useWidgetTheme();
  const c = TONE_COLORS[toneOf(tone ?? t.tone)];
  const n = Math.max(...series.map((s) => s.points.length));
  const [idx, setIdx] = useState(n - 1);
  const box = useRef<HTMLDivElement>(null);
  const W = 350, H = 130, pad = 8;
  const all = series.flatMap((s) => s.points);
  const lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
  const x = (i: number) => pad + (i * (W - pad * 2)) / Math.max(1, n - 1);
  const y = (v: number) => H - 10 - ((v - lo) / span) * (H - 24);
  const pick = (clientX: number) => {
    const r = box.current?.getBoundingClientRect(); if (!r) return;
    setIdx(Math.max(0, Math.min(n - 1, Math.round((((clientX - r.left) / r.width) * W - pad) / (W - pad * 2) * (n - 1)))));
  };
  const main = series[0];
  const val = main.points[Math.min(idx, main.points.length - 1)];
  const u = unit ? ` ${unit}` : '';
  const at = labels?.[idx] ?? (idx === n - 1 ? 'Latest' : `${n - 1 - idx} back`);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <span className="text-xs" style={{ color: muted(t) }}>{at}</span>
        <span className="text-[17px] font-bold tabular-nums">{fmt(val)}{u}{series[1] ? <span className="ml-1.5 text-xs font-normal" style={{ color: muted(t) }}>vs {fmt(series[1].points[Math.min(idx, series[1].points.length - 1)])}</span> : null}</span>
      </div>
      <div ref={box} role="slider" tabIndex={0} aria-label={String(main.name)} aria-valuemin={0} aria-valuemax={n - 1} aria-valuenow={idx} aria-valuetext={`${at}, ${fmt(val)}${u}`}
        onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); pick(e.clientX); }} onPointerMove={(e) => { if (e.buttons || e.pointerType === 'mouse') pick(e.clientX); }}
        onKeyDown={(e) => { if (e.key === 'ArrowLeft') setIdx((i) => Math.max(0, i - 1)); if (e.key === 'ArrowRight') setIdx((i) => Math.min(n - 1, i + 1)); }}
        className="cursor-crosshair outline-none focus-visible:ring-2 focus-visible:ring-zinc-400" style={{ touchAction: 'none' }}>
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-[130px] w-full" preserveAspectRatio="none" aria-hidden>
          <line x1={0} y1={H - 4} x2={W} y2={H - 4} stroke={line(t)} />
          {marker && marker.at >= 0 && marker.at < n ? <line x1={x(marker.at)} y1={0} x2={x(marker.at)} y2={H - 4} stroke={muted(t)} strokeDasharray="2 4" /> : null}
          {series.map((s, si) => (
            <polyline key={si} points={s.points.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke={si === 0 ? (t.dark ? c.soft : c.solid) : muted(t)}
              strokeWidth={si === 0 ? 3 : 2.5} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={s.dashed ? '7 6' : undefined} vectorEffect="non-scaling-stroke" />
          ))}
          <line x1={x(idx)} y1={0} x2={x(idx)} y2={H - 4} stroke={ink(t)} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
          <circle cx={x(idx)} cy={y(val)} r={6} fill={t.dark ? '#141416' : '#fff'} stroke={t.dark ? c.soft : c.solid} strokeWidth={3} />
        </svg>
      </div>
      <div className="flex flex-wrap gap-3.5 text-[11px]" style={{ color: muted(t) }}>
        {series.length > 1 ? series.map((s, si) => <span key={si}>{si === 0 ? '—' : '- -'} {String(s.name)}</span>) : null}
        {marker ? <span>┊ {String(marker.label)}</span> : null}
        <span className="ml-auto">Drag to read</span>
      </div>
    </div>
  );
}

// ── StatGrid, Timeline ───────────────────────────────────────────────────────
export function StatGridView({ stats }: { stats: { label: string | number; value: string | number; delta?: string | number }[] }) {
  const t = useWidgetTheme();
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))` }}>
      {stats.map((s, i) => (
        <div key={i} className="flex flex-col gap-0.5 rounded-2xl p-3" style={{ background: t.dark ? 'rgba(255,255,255,.06)' : t.tinted ? '#fff' : '#fafafa' }}>
          <span className="truncate text-[11px]" style={{ color: muted(t) }}>{String(s.label)}</span>
          <span className="text-xl font-bold tracking-[-0.02em] tabular-nums">{String(s.value)}</span>
          {s.delta != null ? <span className="truncate text-[11px] font-semibold" style={{ color: t.dark ? TONE_COLORS[t.tone].soft : TONE_COLORS[t.tone].text }}>{String(s.delta)}</span> : null}
        </div>
      ))}
    </div>
  );
}

export function TimelineView({ steps, tone }: { steps: { label: string | number; state: 'done' | 'current' | 'next' }[]; tone?: string }) {
  const t = useWidgetTheme();
  const c = TONE_COLORS[toneOf(tone ?? t.tone)];
  return (
    <ol className="m-0 grid list-none gap-1 p-0" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
      {steps.map((s, i) => (
        <li key={i} className="flex flex-col gap-1.5" aria-current={s.state === 'current' ? 'step' : undefined}>
          <span className={`block h-2 rounded ${s.state === 'current' ? 'animate-pulse' : ''}`} style={{ background: s.state === 'next' ? line(t) : s.state === 'current' ? c.solid : c.soft }} />
          <span className="truncate text-[11px]" style={{ color: s.state === 'current' ? ink(t) : muted(t), fontWeight: s.state === 'current' ? 600 : 400 }}>{String(s.label)}</span>
        </li>
      ))}
    </ol>
  );
}
