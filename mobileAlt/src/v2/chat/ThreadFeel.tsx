// Chat typing feel — "Thread" (design handoff option 1b, phase 1): the visual
// pieces. Sound and haptics are in typingFeel.ts.
//
//   ComposerRipples   140 × 1 pt ink lines on the composer's top hairline, one
//                     per keystroke, from the caret's x: scaleX .04 → 1 and
//                     opacity 1 → 0 over 520 ms (enter easing). A fixed pool
//                     of 15 Reanimated slots, reused oldest-first — no view is
//                     mounted per key.
//   ThreadSendButton  32 pt ink circle with ↑; hidden (opacity 0, scale .6)
//                     but in the layout while empty, so the input never
//                     changes width. Opacity 240 ms, scale 320 ms, enter.
//   LiftingText       the sent text lifting out of the composer (−14 pt,
//                     opacity → 0, 140 ms) while the input is already clear.
//   PulseRow          the thinking row's whole-row pulse (1 → .15 → 1, 1.6 s).
//   StreamingBody     the reply as it streams: progress hairline, words fading
//                     in (180 ms linear) buffered to whole words, the crimson
//                     caret blinking in 900 ms steps; a tick every second word.
//
// Reduce Motion: ripples, slide-ins and word fades become a 150 ms opacity
// fade; the hairline moves without per-step animation. Sound and haptics stay.

import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Animated, {
  useSharedValue, useAnimatedStyle, withTiming, withRepeat, withSequence, withDelay, cancelAnimation,
  Easing, FadeIn, FadeInDown, useReducedMotion,
} from 'react-native-reanimated';
import { Pressable } from '../primitives/Pressable';
import { v2 } from '../theme';
import { feel } from './typingFeel';
import { streamLines, streamWordCount } from '@axiom/agent-ui-core';

const C = v2.color;
const ENTER = v2.motion.easeEnter;
export const RIPPLE_W = 140;
const RIPPLE_MS = 520;
const POOL = 15;
/** Ripple x is the caret's x, capped (spec: measured width before the caret, ≤ 240). */
export const CARET_X_CAP = 240;

// ── Ripples ──────────────────────────────────────────────────────────────────
interface SlotHandle { fire: (x: number) => void }

const RippleSlot = forwardRef<SlotHandle, { reduced: boolean }>(function RippleSlot({ reduced }, ref) {
  const p = useSharedValue(1);
  const x = useSharedValue(0);
  useImperativeHandle(ref, () => ({
    fire(at: number) {
      cancelAnimation(p);
      x.value = at;
      p.value = 0;
      p.value = reduced ? withTiming(1, { duration: 150, easing: Easing.linear }) : withTiming(1, { duration: RIPPLE_MS, easing: ENTER });
    },
  }), [p, x, reduced]);
  const st = useAnimatedStyle(() => ({
    opacity: 1 - p.value,
    transform: [{ translateX: x.value - RIPPLE_W / 2 }, { scaleX: reduced ? 1 : 0.04 + 0.96 * p.value }],
  }));
  return <Animated.View pointerEvents="none" style={[styles.ripple, st]} />;
});

export interface RipplesHandle { fire: (x: number) => void }

/** Lay it over the composer's top hairline (absolute, top −1, full width). */
export const ComposerRipples = forwardRef<RipplesHandle>(function ComposerRipples(_props, ref) {
  const reduced = useReducedMotion();
  const slots = useRef<(SlotHandle | null)[]>([]);
  const nextSlot = useRef(0);
  useImperativeHandle(ref, () => ({
    fire(x: number) {
      const i = nextSlot.current;
      nextSlot.current = (i + 1) % POOL;
      slots.current[i]?.fire(x);
    },
  }), []);
  const list = useMemo(() => Array.from({ length: POOL }, (_, i) => i), []);
  return (
    <View pointerEvents="none" style={styles.rippleLayer}>
      {list.map((i) => <RippleSlot key={i} reduced={reduced} ref={(h) => { slots.current[i] = h; }} />)}
    </View>
  );
});

// ── Caret x ──────────────────────────────────────────────────────────────────
export interface CaretProbeHandle { measure: (before: string) => void }

/**
 * Measures the width of the text before the caret (an invisible Text laid out
 * off to the side) and reports it once per keystroke. Holds its own state so a
 * measurement never re-renders the screen around it.
 */
export const CaretProbe = forwardRef<CaretProbeHandle, { textStyle: any; onWidth: (w: number) => void }>(function CaretProbe({ textStyle, onWidth }, ref) {
  const [job, setJob] = useState<{ s: string; n: number } | null>(null);
  const last = useRef<{ s: string; w: number } | null>(null);
  const seq = useRef(0);
  useImperativeHandle(ref, () => ({
    measure(before: string) {
      if (!before) { onWidth(0); return; }
      if (last.current?.s === before) { onWidth(last.current.w); return; }
      setJob({ s: before, n: ++seq.current });
    },
  }), [onWidth]);
  if (!job) return null;
  return (
    <View pointerEvents="none" style={styles.probe} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Text key={job.n} style={textStyle} onTextLayout={(e) => {
        const lines = e.nativeEvent.lines;
        const w = lines.length ? lines[lines.length - 1].width : 0;
        last.current = { s: job.s, w };
        onWidth(w);
        setJob(null);
      }}>{job.s}</Text>
    </View>
  );
});

// ── Send button ──────────────────────────────────────────────────────────────
export function ThreadSendButton({ visible, enabled, dark, onPress }: { visible: boolean; enabled: boolean; dark?: boolean; onPress: () => void }) {
  const reduced = useReducedMotion();
  const o = useSharedValue(visible ? 1 : 0);
  const s = useSharedValue(visible ? 1 : 0.6);
  useEffect(() => {
    // A reply in flight keeps the button but dims it; the press is ignored.
    const to = visible ? (enabled ? 1 : 0.35) : 0;
    o.value = withTiming(to, { duration: reduced ? 150 : 240, easing: ENTER });
    s.value = reduced ? (visible ? 1 : 0.6) : withTiming(visible ? 1 : 0.6, { duration: 320, easing: ENTER });
  }, [visible, enabled, reduced, o, s]);
  const st = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ scale: s.value }] }));
  return (
    <Pressable onPress={onPress} hitSlop={8} disabled={!visible || !enabled} accessibilityRole="button" accessibilityLabel="Send"
      accessibilityElementsHidden={!visible} importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}>
      <Animated.View style={[styles.send, { backgroundColor: dark ? C.darkInk : C.ink }, st]}>
        <Text style={[styles.sendGlyph, { color: dark ? C.ink : C.white }]}>↑</Text>
      </Animated.View>
    </Pressable>
  );
}

// ── The sent text lifting out ────────────────────────────────────────────────
export function LiftingText({ text, left, style }: { text: string; left: number; style: any }) {
  const reduced = useReducedMotion();
  const v = useSharedValue(0);
  useEffect(() => { v.value = withTiming(1, { duration: reduced ? 150 : 140, easing: Easing.linear }); }, [v, reduced]);
  const st = useAnimatedStyle(() => ({ opacity: 1 - v.value, transform: [{ translateY: reduced ? 0 : -14 * v.value }] }));
  return (
    <Animated.View pointerEvents="none" style={[styles.lift, { left }, st]}>
      <Text style={style} numberOfLines={1}>{text}</Text>
    </Animated.View>
  );
}

// ── Turn entrances ───────────────────────────────────────────────────────────
/** User turn: slides in from +48 pt over 460 ms, 120 ms after send (Reduce Motion: 150 ms fade). */
export function userSlideIn(reduced: boolean) {
  return reduced
    ? FadeIn.duration(150).delay(120)
    : FadeInDown.duration(460).delay(120).easing(ENTER).withInitialValues({ opacity: 0, transform: [{ translateY: 48 }] });
}
/** Thinking row: fades in over 300 ms at t = 540 ms (420 ms after the user turn lands). */
export function thinkingFadeIn(reduced: boolean) {
  return FadeIn.duration(reduced ? 150 : 300).delay(540);
}

/** While `active` the row pulses as a whole: opacity 1 → .15 → 1, 1.6 s, ease-in-out, looping. */
export function PulseRow({ active, style, children }: { active: boolean; style?: any; children: React.ReactNode }) {
  const reduced = useReducedMotion();
  const o = useSharedValue(1);
  useEffect(() => {
    if (reduced || !active) { cancelAnimation(o); o.value = 1; return; }
    o.value = withRepeat(withSequence(
      withTiming(0.15, { duration: 800, easing: Easing.inOut(Easing.ease) }),
      withTiming(1, { duration: 800, easing: Easing.inOut(Easing.ease) }),
    ), -1, false);
    return () => cancelAnimation(o);
  }, [o, reduced, active]);
  const st = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[style, st]}>{children}</Animated.View>;
}

// ── Streaming ────────────────────────────────────────────────────────────────
/**
 * Releases words at a steady pace as they become available (one per ~35 ms,
 * faster when far behind), so a burst of tokens still reads word by word.
 * Calls `onDone` once every word is shown after `done`.
 */
function useWordPacer(available: number, done: boolean, onDone: () => void) {
  const [shown, setShown] = useState(0);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const fired = useRef(false);
  useEffect(() => {
    if (shown >= available) {
      if (done && !fired.current) { fired.current = true; doneRef.current(); }
      return;
    }
    const behind = available - shown;
    const t = setTimeout(() => setShown((n) => Math.min(available, n + (behind > 12 ? Math.ceil(behind / 6) : 1))), 35);
    return () => clearTimeout(t);
  }, [shown, available, done]);
  return Math.min(shown, available);
}

const Word = React.memo(function Word({ w, reduced, style }: { w: string; reduced: boolean; style: any }) {
  return <Animated.Text entering={FadeIn.duration(reduced ? 150 : 180).easing(Easing.linear)} style={style}>{w} </Animated.Text>;
});

/** 2 × 18 pt crimson caret, inline after the last word, blinking on/off in 900 ms steps. */
export function StepCaret() {
  const reduced = useReducedMotion();
  const o = useSharedValue(1);
  useEffect(() => {
    if (reduced) { o.value = 1; return; }
    o.value = withRepeat(withSequence(withDelay(450, withTiming(0, { duration: 0 })), withDelay(450, withTiming(1, { duration: 0 }))), -1, false);
    return () => cancelAnimation(o);
  }, [o, reduced]);
  const st = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[styles.caret, st]} />;
}

/** 1 pt track, ink fill from the left. Total length isn't known: it fills toward .9 and snaps to 1 when the reply is done. */
function ProgressHairline({ shown, complete }: { shown: number; complete: boolean }) {
  const reduced = useReducedMotion();
  const f = useSharedValue(0);
  useEffect(() => {
    const to = complete ? 1 : 0.9 * (1 - Math.exp(-shown / 40));
    f.value = reduced ? to : withTiming(to, { duration: 70, easing: Easing.linear });
  }, [shown, complete, reduced, f]);
  const st = useAnimatedStyle(() => ({ transform: [{ scaleX: f.value }] }));
  return (
    <View style={styles.track}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.fill, st]} />
    </View>
  );
}

/**
 * The reply while it streams, then `onSettled` 120 ms after the last word.
 * The caller swaps in the settled (markdown) body then; hairline and caret go
 * with no exit animation.
 */
export function StreamingBody({ text, done, textStyle, onSettled }: { text: string; done: boolean; textStyle: any; onSettled: () => void }) {
  const reduced = useReducedMotion();
  const lines = useMemo(() => streamLines(text, done), [text, done]);
  const available = useMemo(() => streamWordCount(lines), [lines]);
  const settleRef = useRef(onSettled);
  settleRef.current = onSettled;
  const [complete, setComplete] = useState(false);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (settleTimer.current) clearTimeout(settleTimer.current); }, []);
  const shown = useWordPacer(available, done, () => {
    setComplete(true);
    settleTimer.current = setTimeout(() => settleRef.current(), 120);
  });

  // A very quiet tick on every second word, never closer than 60 ms.
  const lastTick = useRef(0);
  const tickedAt = useRef(0);
  useEffect(() => {
    if (shown <= tickedAt.current) { tickedAt.current = shown; return; }
    const crossed = Math.floor((shown + 1) / 2) > Math.floor((tickedAt.current + 1) / 2);
    tickedAt.current = shown;
    const now = Date.now();
    if (crossed && now - lastTick.current >= 60) { lastTick.current = now; feel.tick(); }
  }, [shown]);

  let left = shown;
  let caretPlaced = false;
  const rows: React.ReactNode[] = [];
  lines.forEach((l, li) => {
    if (left <= 0 && li > 0) return;
    if (l.kind === 'blank') { rows.push(<View key={`b${li}`} style={{ height: 6 }} />); return; }
    const take = Math.min(left, l.words.length);
    left -= take;
    const last = !caretPlaced && (left <= 0 || li === lines.length - 1);
    if (last) caretPlaced = true;
    rows.push(
      <View key={`l${li}`} style={styles.wordRow}>
        {l.words.slice(0, take).map((w, wi) => <Word key={wi} w={w} reduced={reduced} style={textStyle} />)}
        {last ? <StepCaret /> : null}
      </View>,
    );
  });
  // One caret, after the last word shown (alone on its row before the first word).
  if (!caretPlaced) rows.push(<View key="c" style={[styles.wordRow, { minHeight: textStyle?.lineHeight ?? 25.5 }]}><StepCaret /></View>);
  return (
    <View>
      <ProgressHairline shown={shown} complete={complete} />
      <View style={{ marginTop: 8, gap: 2 }}>{rows}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  rippleLayer: { position: 'absolute', left: 0, right: 0, top: -1, height: 1, overflow: 'visible' },
  ripple: { position: 'absolute', left: 0, top: 0, width: RIPPLE_W, height: 1, backgroundColor: C.ink },
  probe: { position: 'absolute', left: 0, top: 0, width: 2000, height: 0, overflow: 'hidden', opacity: 0 },
  send: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  sendGlyph: { fontFamily: v2.font.semibold, fontSize: 16, lineHeight: 20, includeFontPadding: false },
  lift: { position: 'absolute', top: 0, bottom: 0, right: 44, justifyContent: 'center' },
  track: { height: 1, backgroundColor: C.hairline, overflow: 'hidden' },
  fill: { backgroundColor: C.ink, transformOrigin: 'left' },
  wordRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end' },
  caret: { width: 2, height: 18, marginLeft: 1, marginBottom: 3, backgroundColor: C.crimson, alignSelf: 'flex-end' },
});
