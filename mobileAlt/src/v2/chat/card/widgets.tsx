// Widget primitives for generative UI (design: "Axiom gen-UI widgets v2"
// canvas). Each owns its look, motion and haptics; the agent only picks a
// tone and a shell, so a surface it composes can't come out flat.
//
// Reanimated rule (v2 gotcha): animated styles and props read shared values
// with inline math only, never a helper function.

import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Polyline, Line } from 'react-native-svg';
import Animated, { useSharedValue, useAnimatedProps, useAnimatedStyle, withTiming, cancelAnimation, runOnJS, useReducedMotion, Easing } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { TONE_COLORS, MACRO_COLORS, type Tone, type Shell, type MacroKey } from '@axiom/agent-ui-core';
import { Pressable } from '../../primitives/Pressable';
import { haptics } from '../../haptics';
import { v2 } from '../../theme';
import { K } from './tokens';

const ENTER = Easing.bezier(0.16, 1, 0.3, 1);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

// ── Theme: the shell's tone and ground, read by every primitive ────────────
export interface WidgetTheme { tone: Tone; dark: boolean; tinted: boolean }
const ThemeCtx = createContext<WidgetTheme>({ tone: 'neutral', dark: false, tinted: false });
export const useWidgetTheme = () => useContext(ThemeCtx);
const ink = (t: WidgetTheme) => (t.dark ? '#fafafa' : K.ink);
const muted = (t: WidgetTheme) => (t.dark ? '#a1a1aa' : K.muted);
const track = (t: WidgetTheme) => (t.dark ? 'rgba(255,255,255,0.1)' : t.tinted ? 'rgba(255,255,255,0.7)' : K.surface);
const line = (t: WidgetTheme) => (t.dark ? 'rgba(255,255,255,0.14)' : K.hairline);
const toneOf = (t?: string): Tone => (t && t in TONE_COLORS ? (t as Tone) : 'neutral');
const fmt = (n: number) => (Number.isInteger(n) ? n.toLocaleString('en-US') : n.toFixed(1));

const GLYPH: Record<Tone, keyof typeof Ionicons.glyphMap> = { train: 'barbell-outline', recover: 'moon-outline', fuel: 'water-outline', body: 'body-outline', neutral: 'sparkles-outline' };

export function WidgetShell({ tone: toneIn, shell = 'raised', label, live, children }: { tone?: string; shell?: Shell; label?: string; live?: boolean; children: React.ReactNode }) {
  const tone = toneOf(toneIn);
  const c = TONE_COLORS[tone];
  const theme = useMemo<WidgetTheme>(() => ({ tone, dark: shell === 'hero', tinted: shell === 'tinted' }), [tone, shell]);
  const reduced = useReducedMotion();
  const rise = useSharedValue(reduced ? 1 : 0);
  useEffect(() => { rise.value = withTiming(1, { duration: 450, easing: ENTER }); }, [rise]);
  const enter = useAnimatedStyle(() => ({ opacity: rise.value, transform: [{ translateY: (1 - rise.value) * 12 }] }));
  const ground = shell === 'hero' ? st.hero : shell === 'tinted' ? [st.tinted, { backgroundColor: c.tint }] : st.raised;
  return (
    <ThemeCtx.Provider value={theme}>
      <Animated.View style={[st.shell, ground, enter]}>
        {label ? (
          <View style={st.head}>
            <View style={[st.chip, { backgroundColor: shell === 'hero' ? 'rgba(255,255,255,0.12)' : shell === 'tinted' ? '#fff' : c.tint }]}>
              <Ionicons name={GLYPH[tone]} size={15} color={shell === 'hero' ? c.soft : c.solid} />
            </View>
            <Text style={[st.eyebrow, { color: shell === 'hero' ? c.soft : c.text }]} numberOfLines={1}>{label}</Text>
            {live ? <LiveDot color={shell === 'hero' ? c.soft : c.solid} /> : null}
          </View>
        ) : null}
        {children}
      </Animated.View>
    </ThemeCtx.Provider>
  );
}

function LiveDot({ color }: { color: string }) {
  return <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} accessibilityLabel="Live" />;
}

// ── Ring: up to 3 nested, tap a row to focus one ───────────────────────────
export function RingWidget({ rings, center, centerLabel }: { rings: { label: string | number; value: number; max: number; tone?: string }[]; center?: string; centerLabel?: string }) {
  const t = useWidgetTheme();
  const [focus, setFocus] = useState<number | null>(null);
  const size = 132, stroke = 11;
  const radii = rings.map((_, i) => size / 2 - stroke / 2 - i * (stroke + 5));
  const focused = focus != null ? rings[focus] : null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
      <View style={{ width: size, height: size }}>
        <Svg width={size} height={size} accessibilityElementsHidden>
          {rings.map((r, i) => (
            <RingArc key={i} r={radii[i]} size={size} stroke={stroke} pct={Math.max(0, Math.min(1, r.value / r.max))}
              color={TONE_COLORS[toneOf(r.tone ?? t.tone)][t.dark ? 'soft' : 'solid']} trackColor={track(t)} dim={focus != null && focus !== i} />
          ))}
        </Svg>
        <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
          <Text style={[st.ringCenter, { color: ink(t) }]}>{focused ? fmt(focused.value) : center ?? ''}</Text>
          {(focused || centerLabel) ? <Text style={[st.small, { color: muted(t) }]}>{focused ? String(focused.label) : centerLabel}</Text> : null}
        </View>
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        {rings.map((r, i) => {
          const on = focus === i;
          return (
            <Pressable key={i} onPress={() => { haptics.select(); setFocus(on ? null : i); }} accessibilityRole="button" accessibilityState={{ selected: on }}
              accessibilityLabel={`${r.label}, ${fmt(r.value)} of ${fmt(r.max)}`}
              style={[st.ringRow, on && { backgroundColor: t.dark ? 'rgba(255,255,255,0.12)' : K.surface }, focus != null && !on && { opacity: 0.5 }]}>
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: TONE_COLORS[toneOf(r.tone ?? t.tone)][t.dark ? 'soft' : 'solid'] }} />
              <Text style={[st.rowLabel, { color: ink(t), flex: 1 }]} numberOfLines={1}>{String(r.label)}</Text>
              <Text style={[st.rowNum, { color: ink(t) }]}>{fmt(r.value)}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function RingArc({ r, size, stroke, pct, color, trackColor, dim }: { r: number; size: number; stroke: number; pct: number; color: string; trackColor: string; dim: boolean }) {
  const c = 2 * Math.PI * r;
  const reduced = useReducedMotion();
  const p = useSharedValue(reduced ? pct : 0);
  useEffect(() => { p.value = withTiming(pct, { duration: 800, easing: ENTER }); }, [pct, p]);
  const props = useAnimatedProps(() => ({ strokeDashoffset: c * (1 - p.value) }));
  return (
    <>
      <Circle cx={size / 2} cy={size / 2} r={r} stroke={trackColor} strokeWidth={stroke} fill="none" />
      <AnimatedCircle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={stroke} fill="none" strokeLinecap="round"
        strokeDasharray={`${c} ${c}`} animatedProps={props} rotation={-90} originX={size / 2} originY={size / 2} opacity={dim ? 0.25 : 1} />
    </>
  );
}

// ── Meter and MacroBars ──────────────────────────────────────────────────────
function Fill({ pct, color, delay = 0, style }: { pct: number; color: string; delay?: number; style?: object }) {
  const reduced = useReducedMotion();
  const w = useSharedValue(reduced ? pct : 0);
  useEffect(() => {
    const id = setTimeout(() => { w.value = withTiming(pct, { duration: 700, easing: ENTER }); }, delay);
    return () => clearTimeout(id);
  }, [pct, delay, w]);
  const a = useAnimatedStyle(() => ({ width: `${Math.max(0, Math.min(100, w.value))}%` }));
  return <Animated.View style={[{ height: '100%', backgroundColor: color }, style, a]} />;
}

export function MeterView({ label, value, max, unit, macro }: { label: string; value: number; max: number; unit?: string; macro?: MacroKey }) {
  const t = useWidgetTheme();
  const col = macro ? MACRO_COLORS[macro] : { solid: TONE_COLORS[t.tone].solid, tint: TONE_COLORS[t.tone].tint, text: TONE_COLORS[t.tone].text };
  const v = Number.isFinite(value) ? value : 0;
  const diff = Math.round(v - max);
  const u = unit ? ` ${unit}` : '';
  return (
    <View style={{ gap: 8 }} accessible accessibilityLabel={`${label}: ${fmt(v)} of ${fmt(max)}${u}`}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
        <Text style={[st.meterNum, { color: ink(t) }]}>{fmt(v)}</Text>
        <Text style={[st.unit, { color: muted(t) }]}>/ {fmt(max)}{u}</Text>
        <View style={[st.pill, { marginLeft: 'auto', backgroundColor: diff === 0 ? K.ink : t.dark ? 'rgba(255,255,255,0.12)' : col.tint }]}>
          <Text style={[st.pillText, { color: diff === 0 ? '#fff' : t.dark ? '#fafafa' : col.text }]}>{diff === 0 ? 'On target' : diff < 0 ? `${-diff}${u} to go` : `${diff}${u} over`}</Text>
        </View>
      </View>
      <View style={[st.bar, { backgroundColor: t.dark ? 'rgba(255,255,255,0.1)' : col.tint }]}><Fill pct={(v / Math.max(1, max)) * 100} color={col.solid} style={{ borderRadius: 5 }} /></View>
      <Text style={[st.small, { color: muted(t) }]}>{label}</Text>
    </View>
  );
}

export interface MacroBarRow { macro: MacroKey; have: number; add?: number; plan?: number; goal: number }
/** One bar per macro: before (faded), this meal (solid), a previewed meal (outlined), what's left in words. */
export function MacroBarsView({ rows }: { rows: MacroBarRow[] }) {
  const t = useWidgetTheme();
  const anyAdd = rows.some((r) => r.add), anyPlan = rows.some((r) => r.plan);
  return (
    <View style={{ gap: 12 }}>
      {(anyAdd || anyPlan) ? (
        <View style={{ flexDirection: 'row', gap: 12 }} accessibilityElementsHidden>
          <Legend label="Before" style={{ backgroundColor: K.faint }} t={t} />
          {anyAdd ? <Legend label="This meal" style={{ backgroundColor: ink(t) }} t={t} /> : null}
          {anyPlan ? <Legend label="Planned" style={{ borderWidth: 1.5, borderStyle: 'dashed', borderColor: ink(t) }} t={t} /> : null}
        </View>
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
          <View key={r.macro} style={{ gap: 5 }} accessible accessibilityLabel={`${c.label}: ${fmt(total)} of ${fmt(r.goal)}${u}${r.add ? `, ${fmt(r.add)} from this meal` : ''}, ${leftText}`}>
            <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
              <Text style={[st.rowLabel, { color: ink(t), flex: 1 }]}>
                {c.label}{r.add ? <Text style={{ color: t.dark ? c.solid : c.text }}>  +{fmt(r.add)}{c.unit}</Text> : null}
              </Text>
              <Text style={[st.small, { color: muted(t) }]}>
                <Text style={{ color: ink(t), fontFamily: v2.font.semibold }}>{fmt(total)}</Text> / {fmt(r.goal)}{c.unit} · <Text style={left < 0 ? { color: MACRO_COLORS.fat.text, fontFamily: v2.font.semibold } : undefined}>{leftText}</Text>
              </Text>
            </View>
            <View style={[st.bar, { flexDirection: 'row', backgroundColor: track(t) }]}>
              <Fill pct={before} color={c.solid} delay={i * 60} style={{ opacity: r.add || r.plan ? 0.4 : 1 }} />
              {r.add ? <Fill pct={add} color={c.solid} delay={i * 60 + 150} /> : null}
              {r.plan ? <View style={{ width: `${plan}%`, height: '100%', borderWidth: 1.5, borderStyle: 'dashed', borderColor: c.solid, borderLeftWidth: 0, borderTopRightRadius: 5, borderBottomRightRadius: 5 }} /> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
function Legend({ label, style, t }: { label: string; style: object; t: WidgetTheme }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}><View style={[{ width: 10, height: 6, borderRadius: 2 }, style]} /><Text style={[st.tiny, { color: muted(t) }]}>{label}</Text></View>;
}

// ── ChoiceCard ───────────────────────────────────────────────────────────────
export function ChoiceCards({ options, value, onPick, live }: { options: { value: string; title: string | number; stat?: string | number; note?: string | number; bars?: number[] }[]; value: string | null; onPick: (v: string) => void; live: boolean }) {
  const t = useWidgetTheme();
  const c = TONE_COLORS[t.tone];
  return (
    <View style={{ flexDirection: 'row', gap: 10 }} accessibilityRole="radiogroup">
      {options.map((o) => {
        const on = value === o.value;
        const dim = value != null && !on;
        const hi = Math.max(1, ...(o.bars ?? [1]));
        return (
          <Pressable key={o.value} disabled={!live} onPress={() => { haptics.select(); onPick(o.value); }} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: !live }}
            accessibilityLabel={[o.title, o.stat, o.note].filter((x) => x != null).join(', ')}
            style={[st.choice, { borderColor: on ? ink(t) : line(t), borderWidth: on ? 2 : 1, backgroundColor: t.dark ? (on ? 'rgba(255,255,255,0.08)' : 'transparent') : on ? '#fff' : '#fafafa' }, dim && { opacity: 0.55 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={[st.choiceTitle, { color: ink(t), flex: 1 }]} numberOfLines={2}>{String(o.title)}</Text>
              <View style={[st.radio, on ? { backgroundColor: ink(t), borderWidth: 0 } : { borderColor: t.dark ? '#52525b' : '#d4d4d8' }]}>{on ? <View style={[st.radioDot, { backgroundColor: t.dark ? K.ink : '#fff' }]} /> : null}</View>
            </View>
            {o.stat != null ? <Text style={[st.choiceStat, { color: ink(t) }]} numberOfLines={1} adjustsFontSizeToFit>{String(o.stat)}</Text> : null}
            {o.bars?.length ? (
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 40 }} accessibilityElementsHidden>
                {o.bars.map((b, i) => <View key={i} style={{ flex: 1, height: `${Math.max(8, (b / hi) * 100) * (on || value == null ? 1 : 0.6)}%`, borderRadius: 4, backgroundColor: on ? (i === o.bars!.length - 1 ? c.solid : c.soft) : line(t) }} />)}
              </View>
            ) : null}
            {o.note != null ? <Text style={[st.small, { color: muted(t) }]}>{String(o.note)}</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

// ── Chips ────────────────────────────────────────────────────────────────────
export function ChipsView({ label, options, value, multi, onChange, live }: { label?: string; options: { label: string | number; value: string }[]; value: string[]; multi?: boolean; onChange: (v: string[]) => void; live: boolean }) {
  const t = useWidgetTheme();
  const c = TONE_COLORS[t.tone];
  return (
    <View style={{ gap: 8 }}>
      {label ? <Text style={[st.fieldLabel, { color: muted(t) }]}>{label}</Text> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} accessibilityRole={multi ? undefined : 'radiogroup'}>
        {options.map((o) => {
          const on = value.includes(o.value);
          const solid = t.tone === 'neutral' || t.dark ? ink(t) : c.solid;
          return (
            <Pressable key={o.value} disabled={!live} hitSlop={4}
              onPress={() => { haptics.select(); onChange(multi ? (on ? value.filter((x) => x !== o.value) : [...value, o.value]) : [o.value]); }}
              accessibilityRole={multi ? 'checkbox' : 'radio'} accessibilityState={{ checked: on, disabled: !live }}
              style={[st.chipBtn, on ? { backgroundColor: solid, borderColor: solid } : { borderColor: line(t), backgroundColor: t.dark ? 'transparent' : '#fff' }]}>
              <Text style={[st.chipText, { color: on ? (t.dark ? K.ink : '#fff') : ink(t) }]}>{String(o.label)}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

// ── Dial ─────────────────────────────────────────────────────────────────────
export function DialView({ label, value, min = 0, max, step = 1, unit, presets, onChange, live }: { label: string; value: number; min?: number; max: number; step?: number; unit?: string; presets?: number[]; onChange: (n: number) => void; live: boolean }) {
  const t = useWidgetTheme();
  const v = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
  const to = (n: number) => { if (!live) return; const next = Math.round(Math.min(max, Math.max(min, n)) * 100) / 100; if (next !== v) { haptics.select(); onChange(next); } };
  return (
    <View style={{ gap: 8 }}>
      <View style={[st.dial, { backgroundColor: t.dark ? 'rgba(255,255,255,0.06)' : '#fafafa' }]} accessible accessibilityRole="adjustable" accessibilityLabel={label}
        accessibilityValue={{ min, max, now: v, text: `${fmt(v)}${unit ? ` ${unit}` : ''}` }} accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => to(e.nativeEvent.actionName === 'increment' ? v + step : v - step)}>
        <Pressable onPress={() => to(v - step)} disabled={!live || v <= min} hitSlop={6} style={[st.dialBtn, { borderColor: line(t), backgroundColor: t.dark ? 'transparent' : '#fff' }]} accessibilityElementsHidden>
          <Ionicons name="remove" size={22} color={ink(t)} />
        </Pressable>
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Text style={[st.dialNum, { color: ink(t) }]}>{fmt(v)}</Text>
          <Text style={[st.small, { color: muted(t) }]} numberOfLines={1}>{unit ? `${unit} · ${label}` : label}</Text>
        </View>
        <Pressable onPress={() => to(v + step)} disabled={!live || v >= max} hitSlop={6} style={[st.dialBtn, { backgroundColor: ink(t), borderWidth: 0 }]} accessibilityElementsHidden>
          <Ionicons name="add" size={22} color={t.dark ? K.ink : '#fff'} />
        </Pressable>
      </View>
      {presets?.length ? (
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {presets.map((p) => (
            <Pressable key={p} disabled={!live} onPress={() => to(p)} accessibilityRole="button" accessibilityState={{ selected: p === v }}
              style={[st.preset, p === v ? { backgroundColor: ink(t), borderColor: ink(t) } : { borderColor: line(t) }]}>
              <Text style={[st.presetText, { color: p === v ? (t.dark ? K.ink : '#fff') : muted(t) }]}>{fmt(p)}{unit && unit.length <= 3 ? unit : ''}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

// ── HoldButton ───────────────────────────────────────────────────────────────
const HOLD_MS = 700;
export function HoldButtonView({ label, onDone, live, busy }: { label: string; onDone: () => void; live: boolean; busy: boolean }) {
  const reduced = useReducedMotion();
  const p = useSharedValue(0);
  const [holding, setHolding] = useState(false);
  const [w, setW] = useState(0);
  const done = () => { setHolding(false); haptics.success(); onDone(); };
  const start = () => {
    if (!live || busy) return;
    if (reduced) { done(); return; } // Reduce motion: a tap, and the result keeps Undo.
    haptics.light(); setHolding(true);
    p.value = withTiming(1, { duration: HOLD_MS, easing: Easing.linear }, (fin) => { if (fin) runOnJS(done)(); });
  };
  const stop = () => { if (p.value < 1) { cancelAnimation(p); p.value = withTiming(0, { duration: 200 }); setHolding(false); } };
  const fill = useAnimatedStyle(() => ({ width: p.value * w }));
  return (
    <Pressable onPressIn={start} onPressOut={stop} disabled={!live || busy} accessibilityRole="button"
      accessibilityLabel={label} accessibilityHint={reduced ? undefined : 'Press and hold to confirm'} accessibilityState={{ disabled: !live, busy }}
      onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)} style={[st.hold, (!live || busy) && { opacity: 0.45 }]}>
      <Animated.View style={[st.holdFill, fill]} />
      <Text style={[st.holdText, { color: holding ? '#fff' : '#7d1524' }]}>{busy ? `${label}…` : holding ? 'Keep holding…' : `Hold to ${label.charAt(0).toLowerCase()}${label.slice(1)}`}</Text>
    </Pressable>
  );
}

// ── Scrubber ─────────────────────────────────────────────────────────────────
export function ScrubberView({ series, labels, unit, marker, tone }: { series: { name: string | number; points: number[]; dashed?: boolean }[]; labels?: string[]; unit?: string; marker?: { at: number; label: string | number }; tone?: string }) {
  const t = useWidgetTheme();
  const c = TONE_COLORS[toneOf(tone ?? t.tone)];
  const [w, setW] = useState(0);
  const n = Math.max(...series.map((s) => s.points.length));
  const [idx, setIdx] = useState(n - 1);
  const last = useRef(idx);
  const H = 130, pad = 8;
  const all = series.flatMap((s) => s.points);
  const lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
  const x = (i: number) => pad + (i * (w - pad * 2)) / Math.max(1, n - 1);
  const y = (v: number) => H - 10 - ((v - lo) / span) * (H - 24);
  const pick = (px: number) => {
    const i = Math.max(0, Math.min(n - 1, Math.round(((px - pad) / Math.max(1, w - pad * 2)) * (n - 1))));
    if (i !== last.current) { last.current = i; haptics.select(); setIdx(i); }
  };
  const main = series[0];
  const val = main.points[Math.min(idx, main.points.length - 1)];
  const u = unit ? ` ${unit}` : '';
  const at = labels?.[idx] ?? (idx === n - 1 ? 'Latest' : `${n - 1 - idx} back`);
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <Text style={[st.small, { color: muted(t) }]}>{at}</Text>
        <Text style={[st.scrubVal, { color: ink(t) }]}>{fmt(val)}{u}{series[1] ? <Text style={[st.small, { color: muted(t) }]}>  vs {fmt(series[1].points[Math.min(idx, series[1].points.length - 1)])}</Text> : null}</Text>
      </View>
      <View style={{ height: H }} onLayout={(e) => setW(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true} onResponderTerminationRequest={() => false}
        onResponderGrant={(e) => pick(e.nativeEvent.locationX)} onResponderMove={(e) => pick(e.nativeEvent.locationX)}
        accessible accessibilityRole="adjustable" accessibilityLabel={`${String(main.name)}: from ${fmt(main.points[0])} to ${fmt(main.points[main.points.length - 1])}${u}`}
        accessibilityValue={{ text: `${at}, ${fmt(val)}${u}` }} accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => setIdx((i) => Math.max(0, Math.min(n - 1, i + (e.nativeEvent.actionName === 'increment' ? 1 : -1))))}>
        {w > 0 ? (
          <Svg width={w} height={H}>
            <Line x1={0} y1={H - 4} x2={w} y2={H - 4} stroke={line(t)} strokeWidth={1} />
            {marker && marker.at >= 0 && marker.at < n ? <Line x1={x(marker.at)} y1={0} x2={x(marker.at)} y2={H - 4} stroke={muted(t)} strokeWidth={1} strokeDasharray="2 4" /> : null}
            {series.map((s, si) => (
              <Polyline key={si} points={s.points.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke={si === 0 ? (t.dark ? c.soft : c.solid) : muted(t)}
                strokeWidth={si === 0 ? 3 : 2.5} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={s.dashed ? '7 6' : undefined} />
            ))}
            <Line x1={x(idx)} y1={0} x2={x(idx)} y2={H - 4} stroke={ink(t)} strokeWidth={1} strokeDasharray="3 3" />
            <Circle cx={x(idx)} cy={y(val)} r={6} fill={t.dark ? '#141416' : '#fff'} stroke={t.dark ? c.soft : c.solid} strokeWidth={3} />
          </Svg>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', gap: 14, flexWrap: 'wrap' }}>
        {series.length > 1 ? series.map((s, si) => <Text key={si} style={[st.tiny, { color: muted(t) }]}>{si === 0 ? '—' : '- -'} {String(s.name)}</Text>) : null}
        {marker ? <Text style={[st.tiny, { color: muted(t) }]}>┊ {String(marker.label)}</Text> : null}
        <Text style={[st.tiny, { color: muted(t), marginLeft: 'auto' }]}>Drag to read</Text>
      </View>
    </View>
  );
}

// ── StatGrid, Timeline, EffortScale ──────────────────────────────────────────
export function StatGridView({ stats }: { stats: { label: string | number; value: string | number; delta?: string | number }[] }) {
  const t = useWidgetTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      {stats.map((s, i) => (
        <View key={i} style={[st.stat, { backgroundColor: t.dark ? 'rgba(255,255,255,0.06)' : t.tinted ? '#fff' : '#fafafa' }]} accessible accessibilityLabel={`${s.label}: ${s.value}${s.delta != null ? `, ${s.delta}` : ''}`}>
          <Text style={[st.tiny, { color: muted(t) }]} numberOfLines={1}>{String(s.label)}</Text>
          <Text style={[st.statVal, { color: ink(t) }]} numberOfLines={1} adjustsFontSizeToFit>{String(s.value)}</Text>
          {s.delta != null ? <Text style={[st.tiny, { color: t.dark ? TONE_COLORS[t.tone].soft : TONE_COLORS[t.tone].text, fontFamily: v2.font.semibold }]} numberOfLines={1}>{String(s.delta)}</Text> : null}
        </View>
      ))}
    </View>
  );
}

export function TimelineView({ steps, tone }: { steps: { label: string | number; state: 'done' | 'current' | 'next' }[]; tone?: string }) {
  const t = useWidgetTheme();
  const c = TONE_COLORS[toneOf(tone ?? t.tone)];
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {steps.map((s, i) => <View key={i} style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: s.state === 'next' ? line(t) : s.state === 'current' ? c.solid : c.soft }} />)}
      </View>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {steps.map((s, i) => <Text key={i} style={[st.tiny, { flex: 1, color: s.state === 'current' ? ink(t) : muted(t), fontFamily: s.state === 'current' ? v2.font.semibold : v2.font.regular }]} numberOfLines={1}>{String(s.label)}</Text>)}
      </View>
    </View>
  );
}

export function EffortScaleView({ label, value, min = 1, max = 10, words, onChange, live }: { label: string; value: number; min?: number; max?: number; words?: string[]; onChange: (n: number) => void; live: boolean }) {
  const t = useWidgetTheme();
  const c = TONE_COLORS[t.tone];
  const lo = Math.round(min), hi = Math.max(lo + 1, Math.min(lo + 11, Math.round(max)));
  const v = Number.isFinite(value) ? Math.round(value) : lo;
  const steps = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  const word = words?.[v] ?? words?.[v - lo];
  const solid = t.tone === 'neutral' ? K.ink : c.solid;
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
        <Text style={[st.fieldLabel, { color: muted(t), flex: 1 }]}>{label}</Text>
        <Text style={[st.rowNum, { color: t.dark ? c.soft : c.text }]}>{v}{word ? ` · ${word}` : ''}</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 52 }} accessible accessibilityRole="adjustable" accessibilityLabel={label}
        accessibilityValue={{ min: lo, max: hi, now: v, text: word ? `${v}, ${word}` : String(v) }} accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => { if (live) onChange(Math.max(lo, Math.min(hi, v + (e.nativeEvent.actionName === 'increment' ? 1 : -1)))); }}>
        {steps.map((n, i) => (
          <Pressable key={n} disabled={!live} onPress={() => { haptics.select(); onChange(n); }} style={{ flex: 1, height: '100%', justifyContent: 'flex-end' }} accessibilityElementsHidden>
            <View style={{ height: `${30 + (i / Math.max(1, steps.length - 1)) * 70}%`, borderRadius: 6, backgroundColor: n === v ? solid : n < v ? c.soft : track(t) }} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  shell: { borderRadius: 24, padding: 18, gap: 16 },
  raised: { backgroundColor: '#fff', borderWidth: 1, borderColor: K.hairline, shadowColor: '#09090b', shadowOpacity: 0.08, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 2 },
  tinted: {},
  hero: { backgroundColor: '#141416', borderRadius: 28 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  chip: { width: 28, height: 28, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  eyebrow: { flex: 1, fontFamily: v2.font.bold, fontSize: 11, lineHeight: 14, letterSpacing: 1.32, textTransform: 'uppercase' },
  small: { fontFamily: v2.font.regular, fontSize: 12, lineHeight: 16 },
  tiny: { fontFamily: v2.font.regular, fontSize: 11, lineHeight: 14 },
  unit: { fontFamily: v2.font.semibold, fontSize: 15, lineHeight: 20 },
  ringCenter: { fontFamily: v2.font.bold, fontSize: 30, lineHeight: 34, letterSpacing: -1, fontVariant: ['tabular-nums'] },
  ringRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40, paddingHorizontal: 10, borderRadius: 14 },
  rowLabel: { fontFamily: v2.font.semibold, fontSize: 13, lineHeight: 18 },
  rowNum: { fontFamily: v2.font.bold, fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  meterNum: { fontFamily: v2.font.bold, fontSize: 36, lineHeight: 40, letterSpacing: -1.4, fontVariant: ['tabular-nums'] },
  pill: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
  pillText: { fontFamily: v2.font.bold, fontSize: 12, lineHeight: 16 },
  bar: { height: 10, borderRadius: 5, overflow: 'hidden' },
  choice: { flex: 1, borderRadius: 18, padding: 13, gap: 6, minHeight: 120 },
  choiceTitle: { fontFamily: v2.font.bold, fontSize: 13, lineHeight: 18 },
  choiceStat: { fontFamily: v2.font.bold, fontSize: 28, lineHeight: 32, letterSpacing: -1, fontVariant: ['tabular-nums'] },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 6, height: 6, borderRadius: 3 },
  fieldLabel: { fontFamily: v2.font.semibold, fontSize: 13, lineHeight: 18 },
  chipBtn: { minHeight: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, justifyContent: 'center' },
  chipText: { fontFamily: v2.font.semibold, fontSize: 14, lineHeight: 18 },
  dial: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 10, borderRadius: 20 },
  dialBtn: { width: 48, height: 48, borderRadius: 24, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  dialNum: { fontFamily: v2.font.bold, fontSize: 40, lineHeight: 44, letterSpacing: -1.6, fontVariant: ['tabular-nums'] },
  preset: { flex: 1, minHeight: 36, borderRadius: 18, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  presetText: { fontFamily: v2.font.semibold, fontSize: 13, lineHeight: 18 },
  hold: { minHeight: 52, borderRadius: 26, backgroundColor: '#f4e4e7', overflow: 'hidden', justifyContent: 'center', alignItems: 'center' },
  holdFill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: K.crimson },
  holdText: { fontFamily: v2.font.bold, fontSize: 15, lineHeight: 20 },
  scrubVal: { fontFamily: v2.font.bold, fontSize: 17, lineHeight: 22, fontVariant: ['tabular-nums'] },
  stat: { flex: 1, borderRadius: 16, padding: 12, gap: 2 },
  statVal: { fontFamily: v2.font.bold, fontSize: 20, lineHeight: 24, letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
});
