// Onboarding v3 ("Halo", Dec 2026) — the guided first run for new accounts.
//
// You (goal → experience → about you → week → equipment → city and gym →
// injuries → summary)
// · Plan (last workout quick win → training: plan or freestyle → food: plan or
// log as you go) · Try it (log your first meal and see its micronutrients
// while the plan builds) · Go (reveal with "Why this plan?").
//
// Anakin is present as the Axiom mark: it breathes while listening, pulses
// while thinking, and reacts to each answer with one line. Nothing is cut from
// the intake (feedback: onboarding is the product); the practice steps are
// skippable. No paywall or Pro pitch anywhere in here.
//
// Server: POST /onboarding/v3/targets and /onboarding/v3/complete
// (backend/src/routes/onboardingV3.ts). The meal and the workout go through
// the normal log routes, so they count like any other log.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, TextInput, Image, Linking, ActivityIndicator, Alert } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as ImagePicker from 'expo-image-picker';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, withRepeat, withSequence, useReducedMotion, Easing } from 'react-native-reanimated';
import { Pressable } from '../../src/v2/primitives/Pressable';
import { v2 } from '../../src/v2/theme';
import { haptics } from '../../src/v2/haptics';
import { apiFetch, nutritionApi, onboardingV3Api, type OnboardingFocusNutrient } from '../../src/lib/api';
import { useAuth } from '../../src/context/AuthContext';
import { useUnits, LB_PER_KG } from '../../src/context/UnitsContext';
import { useInvalidate } from '../../src/v2/data';
import { HOME_BASE_FIELDS, HOME_BASE_MAX, homeBaseDraft, homeBaseFrom, homeBaseLabel, type HomeBaseDraft } from '@axiom/agent-ui-core';
import { KeyboardAvoider } from '../../src/components/ui/KeyboardAvoider';
import { KEYBOARD_DONE_ID } from '../../src/components/ui/KeyboardDoneBar';
import { trackScreen } from '../../src/lib/analytics';
import { track } from '../../src/v2/track';
import { preparePhoto } from '../../src/components/coach/nutrition/mealPhotoPrep';
import { microFields } from '../../src/v2/food/micros';
import {
  STEPS, type Step, type Intake, initialIntake, next, prev, canContinue, spineIndex, ack, intakeBody,
  GOAL_OPTIONS, EXPERIENCE_OPTIONS, EQUIPMENT_OPTIONS, INJURY_TAGS, LIFTS,
  heightLabel, e1rm, localDate, microRows, type MicroTarget,
} from '../../src/v2/onboarding3/flow';

const INK = v2.color.ink;
const MUTED = v2.color.muted;
const LINE = v2.color.hairline;
const SURFACE = v2.color.surface;
/** Brand accent: dark burgundy, used sparingly (suggestions, Anakin's labels, progress). */
const ACCENT = '#7d1524';
/** Finishes "Micronutrients to put first …". */
const GOAL_FOCUS = { lose_fat: 'for losing fat', build_muscle: 'for building muscle', get_stronger: 'for getting stronger', general: 'for staying healthy' } as const;
const LOGO = require('../../assets/axiom-logo-dark-transparent.png');

type Targets = Awaited<ReturnType<typeof onboardingV3Api.targets>>;
type Result = Awaited<ReturnType<typeof onboardingV3Api.complete>>;
type Meal = { name: string; calories: number; proteinG: number; carbsG: number; fatG: number; nutrients: Record<string, unknown> | null; source: 'text' | 'photo'; raw: any };

// ─── Anakin's presence ───────────────────────────────────────────────────────

function Orb({ mode, size = 56 }: { mode: 'idle' | 'think' | 'ack'; size?: number }) {
  const reduced = useReducedMotion();
  const s = useSharedValue(1);
  const ring = useSharedValue(0);
  useEffect(() => {
    if (reduced) { s.value = 1; ring.value = 0; return; }
    if (mode === 'think') {
      s.value = withRepeat(withSequence(withTiming(1.06, { duration: 520 }), withTiming(0.97, { duration: 520 })), -1, true);
      ring.value = withRepeat(withTiming(1, { duration: 1400, easing: Easing.out(Easing.quad) }), -1, false);
    } else if (mode === 'ack') {
      s.value = withSequence(withTiming(1.12, { duration: 160 }), withTiming(1, { duration: 380, easing: v2.motion.easeEnter }));
      ring.value = 0;
    } else {
      s.value = withRepeat(withSequence(withTiming(1.03, { duration: 1800 }), withTiming(1, { duration: 1800 })), -1, true);
      ring.value = 0;
    }
  }, [mode, reduced, s, ring]);
  const body = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
  const halo = useAnimatedStyle(() => ({ opacity: (1 - ring.value) * 0.35, transform: [{ scale: 1 + ring.value * 0.6 }] }));
  return (
    <View style={{ width: size * 1.7, height: size * 1.7, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel="Anakin" accessible>
      <Animated.View style={[{ position: 'absolute', width: size, height: size, borderRadius: size * 0.3, borderWidth: 1.5, borderColor: ACCENT }, halo]} />
      <Animated.View style={[{ width: size, height: size, borderRadius: size * 0.3, backgroundColor: INK, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } }, body]}>
        <Image source={LOGO} style={{ width: size * 0.62, height: size * 0.62 }} resizeMode="contain" />
      </Animated.View>
    </View>
  );
}

/** Step content fades and rises in on every step change. */
function StepIn({ k, children }: { k: string; children: React.ReactNode }) {
  const reduced = useReducedMotion();
  const p = useSharedValue(reduced ? 1 : 0);
  useEffect(() => { p.value = 0; p.value = withTiming(1, { duration: reduced ? 0 : 420, easing: v2.motion.easeEnter }); }, [k, reduced, p]);
  const st = useAnimatedStyle(() => ({ opacity: p.value, transform: [{ translateY: (1 - p.value) * 14 }] }));
  return <Animated.View style={st}>{children}</Animated.View>;
}

// ─── Controls ────────────────────────────────────────────────────────────────

function Cta({ label, onPress, disabled, busy, variant = 'primary' }: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean; variant?: 'primary' | 'ghost' }) {
  const primary = variant === 'primary';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled || !!busy }}
      disabled={disabled || busy}
      onPress={() => { haptics.light(); onPress(); }}
      style={({ pressed }) => [st.cta, primary ? st.ctaPrimary : st.ctaGhost, (disabled || busy) && { opacity: 0.35 }, pressed && { transform: [{ scale: 0.98 }] }]}
    >
      {busy ? <ActivityIndicator color={primary ? '#fff' : INK} /> : <Text style={[st.ctaText, { color: primary ? '#fff' : INK }]}>{label}</Text>}
    </Pressable>
  );
}

function Option({ label, sub, selected, onPress, badge }: { label: string; sub?: string; selected: boolean; onPress: () => void; badge?: string }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      onPress={() => { haptics.select(); onPress(); }}
      style={({ pressed }) => [st.opt, selected && st.optOn, pressed && { transform: [{ scale: 0.99 }] }]}
    >
      <View style={[st.rad, selected && st.radOn]}>{selected ? <View style={st.radDot} /> : null}</View>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={st.optLabel}>{label}</Text>
          {badge ? <Text style={st.badge}>{badge}</Text> : null}
        </View>
        {sub ? <Text style={st.optSub}>{sub}</Text> : null}
      </View>
    </Pressable>
  );
}

function Tag({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={() => { haptics.select(); onPress(); }} style={[st.tag, on && st.tagOn]}>
      <Text style={[st.tagText, on && { color: '#fff' }]}>{label}</Text>
    </Pressable>
  );
}

function Seg<T extends string>({ items, value, onChange }: { items: { key: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <View style={st.seg}>
      {items.map((it) => (
        <Pressable key={it.key} accessibilityRole="radio" accessibilityState={{ selected: value === it.key }} onPress={() => { haptics.select(); onChange(it.key); }} style={[st.segItem, value === it.key && st.segOn]}>
          <Text style={[st.segText, value === it.key && { color: INK, fontFamily: v2.font.semibold }]}>{it.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function Stepper({ label, value, onMinus, onPlus }: { label: string; value: string; onMinus: () => void; onPlus: () => void }) {
  return (
    <View style={st.stpRow}>
      <Text style={st.stpLabel}>{label}</Text>
      <View style={st.stp}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Less ${label}`} hitSlop={8} onPress={() => { haptics.select(); onMinus(); }} style={st.stpBtn}><Text style={st.stpSign}>−</Text></Pressable>
        <Text style={st.stpValue} accessibilityLiveRegion="polite">{value}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`More ${label}`} hitSlop={8} onPress={() => { haptics.select(); onPlus(); }} style={st.stpBtn}><Text style={st.stpSign}>+</Text></Pressable>
      </View>
    </View>
  );
}

function Spine({ step }: { step: Step }) {
  const at = spineIndex(step);
  return (
    <View style={st.spine} accessibilityLabel={`Step ${at + 1} of 4`}>
      {['You', 'Plan', 'Try it', 'Go'].map((l, i) => (
        <View key={l} style={{ flex: 1 }}>
          <View style={[st.spineBar, { backgroundColor: i <= at ? INK : LINE }]} />
          <Text style={[st.spineText, i === at && { color: INK, fontFamily: v2.font.semibold }]}>{l}</Text>
        </View>
      ))}
    </View>
  );
}

function Say({ children }: { children: React.ReactNode }) { return <Text style={st.say} accessibilityRole="header">{children}</Text>; }
function Sub({ children }: { children: React.ReactNode }) { return <Text style={st.sub}>{children}</Text>; }

// ─── Screen ──────────────────────────────────────────────────────────────────

export default function StartScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { refreshUser, user } = useAuth();
  const invalidate = useInvalidate();
  const { unit } = useUnits();
  const imperial = unit === 'lbs';
  const toDisplay = (kg: number) => (imperial ? Math.round(kg * LB_PER_KG) : Math.round(kg));
  const fromDisplay = (v: number) => (imperial ? v / LB_PER_KG : v);
  const wUnit = imperial ? 'lb' : 'kg';

  const [step, setStep] = useState<Step>('welcome');
  const [i, setI] = useState<Intake>(initialIntake);
  const [orb, setOrb] = useState<'idle' | 'think' | 'ack'>('idle');
  const [line, setLine] = useState<string | null>(null);
  // City and gym, both optional. Sent beside the intake, not in it.
  const [placeDraft, setPlaceDraft] = useState<HomeBaseDraft>(homeBaseDraft());
  const place = homeBaseFrom(placeDraft);
  const set = (patch: Partial<Intake>) => setI((x) => ({ ...x, ...patch }));

  // Plan choices + server results
  const [trainMode, setTrainMode] = useState<'plan' | 'freestyle'>('plan');
  const [dietMode, setDietMode] = useState<'plan' | 'log'>('plan');
  const [targets, setTargets] = useState<Targets | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [buildErr, setBuildErr] = useState<string | null>(null);
  const building = useRef(false);

  // Last workout
  const [lift, setLift] = useState<string>('Squat');
  const [liftW, setLiftW] = useState(imperial ? 135 : 60);
  const [liftReps, setLiftReps] = useState(5);
  const [liftSets, setLiftSets] = useState(3);
  const [liftDay, setLiftDay] = useState<'0' | '1' | '3'>('1');
  const [liftLogged, setLiftLogged] = useState<null | { name: string; e1rm: number; weightKg: number; reps: number }>(null);
  const [liftBusy, setLiftBusy] = useState(false);

  // First meal
  const [mealText, setMealText] = useState('');
  const [meal, setMeal] = useState<Meal | null>(null);
  const [mealBusy, setMealBusy] = useState(false);
  const [mealLogged, setMealLogged] = useState(false);
  const [mealErr, setMealErr] = useState<string | null>(null);
  const [showWhy, setShowWhy] = useState(false);

  const scroll = useRef<ScrollView>(null);
  useEffect(() => { trackScreen('v2.onboarding3'); }, []);
  useEffect(() => { track('onboarding_v3_step', { step }); scroll.current?.scrollTo({ y: 0, animated: false }); }, [step]);

  const go = (to: Step) => { setLine(null); setOrb('idle'); setStep(to); };
  const forward = () => {
    const a = ack(step, i);
    const to = next(step);
    if (a) {
      setLine(a); setOrb('ack');
      setTimeout(() => go(to), 900);
    } else go(to);
  };

  // Targets: fetched once the intake is complete (summary), refreshed if it changes.
  const body = useMemo(() => intakeBody(i), [i]);
  useEffect(() => {
    if (!body || STEPS.indexOf(step) < STEPS.indexOf('summary')) return;
    let live = true;
    onboardingV3Api.targets(body).then((t) => { if (live) setTargets(t); }).catch(() => {});
    return () => { live = false; };
  }, [body, step]);

  // Build: save the intake + make the plan while they try logging a meal.
  const startBuild = () => {
    if (!body || building.current) return;
    building.current = true;
    setBuildErr(null);
    onboardingV3Api.complete({ intake: body, trainMode, dietMode, lastLift: liftLogged ? { name: liftLogged.name, weightKg: liftLogged.weightKg, reps: liftLogged.reps } : null, ...(place ? { homeBase: place } : {}) })
      .then((r) => { setResult(r); haptics.success(); })
      .catch((e: any) => { setBuildErr(e?.message ?? 'Couldn\'t save that. Try again.'); building.current = false; });
  };
  useEffect(() => { if (step === 'build') startBuild(); }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Last workout ─────────────────────────────────────────────────────────
  const logLift = async () => {
    setLiftBusy(true);
    const weightKg = Math.round(fromDisplay(liftW) * 10) / 10;
    try {
      // Straight to the route (not workoutsApi) so no moment sheet opens over the flow; we celebrate here.
      await apiFetch('/workouts', { method: 'POST', body: JSON.stringify({ date: localDate(Number(liftDay)), title: lift, exercises: [{ name: lift, sets: liftSets, reps: String(liftReps), weightKg }] }) });
      setLiftLogged({ name: lift, e1rm: e1rm(weightKg, liftReps), weightKg, reps: liftReps });
      setOrb('ack'); haptics.success();
    } catch (e: any) {
      Alert.alert('Couldn\'t log that', e?.message ?? 'Try again, or skip for now.');
    }
    setLiftBusy(false);
  };

  // ── First meal ───────────────────────────────────────────────────────────
  const readMeal = (r: any, source: Meal['source']): Meal | null => {
    const m = r?.meal ?? r;
    if (!m || m.noFoodDetected) return null;
    return { name: String(m.name ?? m.mealName ?? 'Meal').slice(0, 200), calories: Math.round(Number(m.calories) || 0), proteinG: Math.round(Number(m.proteinG) || 0), carbsG: Math.round(Number(m.carbsG) || 0), fatG: Math.round(Number(m.fatG) || 0), nutrients: m.nutrients ?? null, source, raw: m };
  };
  const describeMeal = async () => {
    if (mealText.trim().length < 3) return;
    setMealBusy(true); setMealErr(null); setOrb('think');
    try {
      const r = await nutritionApi.parseMeal(mealText.trim());
      const m = readMeal(r, 'text');
      if (!m) setMealErr('I couldn\'t find food in that. Try naming what was on the plate.');
      setMeal(m);
    } catch (e: any) { setMealErr(e?.message ?? 'Couldn\'t read that. Try again.'); }
    setMealBusy(false); setOrb('idle');
  };
  const photoMeal = async (kind: 'camera' | 'library') => {
    const perm = kind === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { Alert.alert('Permission needed', 'Allow access in Settings to add a photo of your meal.'); return; }
    const res = kind === 'camera'
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.9, base64: false })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9, base64: false });
    if (res.canceled || !res.assets?.length) return;
    const a = res.assets[0];
    setMealBusy(true); setMealErr(null); setOrb('think');
    try {
      const p = await preparePhoto(a.uri, { width: a.width, height: a.height }, a.base64 ?? null, a.mimeType ?? 'image/jpeg');
      if (!p) throw new Error('Could not read that image.');
      const r = await nutritionApi.analyzePhoto(p.base64, p.mimeType);
      const m = readMeal(r, 'photo');
      if (!m) setMealErr('I couldn\'t see food in that photo. Try another angle, or describe it.');
      setMeal(m);
    } catch (e: any) { setMealErr(e?.message ?? 'Couldn\'t read that photo. Try again.'); }
    setMealBusy(false); setOrb('idle');
  };
  const logMeal = async () => {
    if (!meal) return;
    setMealBusy(true);
    try {
      // Straight to the route (not nutritionApi.logMeal) so no moment sheet opens over the flow.
      await apiFetch('/nutrition/meals', { method: 'POST', body: JSON.stringify({ date: localDate(0), name: meal.name, mealType: 'meal', calories: meal.calories, proteinG: meal.proteinG, carbsG: meal.carbsG, fatG: meal.fatG, source: meal.source, ...microFields(meal.nutrients as any), ...(Array.isArray(meal.raw?.ingredients) ? { ingredients: meal.raw.ingredients.slice(0, 30).map(String) } : {}) }) });
      setMealLogged(true); setOrb('ack'); haptics.success();
    } catch (e: any) { setMealErr(e?.message ?? 'Couldn\'t log it. Try again.'); }
    setMealBusy(false);
  };

  const finish = async () => {
    haptics.success();
    await refreshUser().catch(() => {});
    void Promise.all([invalidate.afterProgram(), invalidate.afterMeal(), invalidate.afterWorkout()]).catch(() => {});
    router.replace('/(v2)' as any);
  };

  const micros = useMemo(() => microRows(meal?.nutrients, (targets?.micros ?? []) as MicroTarget[]), [meal, targets]);
  const firstName = (user as any)?.name ? String((user as any).name).split(' ')[0] : null;

  // ── Footer CTA per step ──────────────────────────────────────────────────
  const footer = (() => {
    switch (step) {
      case 'welcome': return <Cta label="Let's start" onPress={() => go('goal')} />;
      case 'summary': return <Cta label="That's me" onPress={forward} />;
      case 'last': return liftLogged ? <Cta label="Continue" onPress={forward} /> : <><Cta label={`Log it`} busy={liftBusy} onPress={logLift} /><Cta variant="ghost" label="I haven't trained lately" onPress={forward} /></>;
      case 'dietPath': return <Cta label="Agree and build my plan" onPress={forward} />;
      case 'build': {
        const ready = !!result;
        if (buildErr) return <Cta label="Try again" onPress={startBuild} />;
        return <Cta label={ready ? (mealLogged || !meal ? 'See my plan' : 'Skip logging, see my plan') : 'Building…'} disabled={!ready} onPress={() => go('reveal')} />;
      }
      case 'reveal': return <Cta label="Go to Home" onPress={finish} />;
      case 'place': return <Cta label={place ? 'Continue' : 'Skip for now'} onPress={forward} />;
      default: return <Cta label="Continue" disabled={!canContinue(step, i) || !!line} onPress={forward} />;
    }
  })();

  // ── Body per step ────────────────────────────────────────────────────────
  const content = (() => {
    switch (step) {
      case 'welcome': return (
        <View style={{ alignItems: 'center', paddingTop: 40 }}>
          <Orb mode="idle" size={84} />
          <Text style={st.wordmark}>Axiom</Text>
          <Say>{firstName ? `Hi ${firstName}, I'm Anakin.` : 'Hi, I\'m Anakin.'}</Say>
          <Text style={[st.sub, { textAlign: 'center' }]}>Your fitness companion: an AI personal trainer that's with you in the gym and everywhere in between. Tell me about you and I'll build your training and food around your life.</Text>
          <Text style={[st.caption, { textAlign: 'center', marginTop: 18 }]}>About 3 minutes. You'll log a meal and a workout on the way.</Text>
        </View>
      );
      case 'goal': return (<>
        <Say>What do you want most right now?</Say>
        <Sub>This shapes everything: your sessions, your food, how fast we push.</Sub>
        <View style={st.list}>{GOAL_OPTIONS.map((o) => <Option key={o.key} label={o.label} sub={o.sub} selected={i.goal === o.key} onPress={() => set({ goal: o.key })} />)}</View>
      </>);
      case 'exp': return (<>
        <Say>How long have you been lifting?</Say>
        <Sub>So I know how much to explain, and how fast your weights can climb.</Sub>
        <View style={st.list}>{EXPERIENCE_OPTIONS.map((o) => <Option key={o.key} label={o.label} sub={o.sub} selected={i.experience === o.key} onPress={() => set({ experience: o.key })} />)}</View>
      </>);
      case 'about': return (<>
        <Say>A bit about you.</Say>
        <Sub>Your calories and micronutrient targets come from these. They stay private.</Sub>
        <View style={st.card}>
          <Text style={st.label}>Sex</Text>
          <Seg items={[{ key: 'female', label: 'Female' }, { key: 'male', label: 'Male' }, { key: 'unknown', label: 'Rather not say' }]} value={i.sex} onChange={(v) => set({ sex: v })} />
          <View style={st.divider} />
          <Stepper label="Age" value={`${i.ageYears}`} onMinus={() => set({ ageYears: Math.max(13, i.ageYears - 1) })} onPlus={() => set({ ageYears: Math.min(100, i.ageYears + 1) })} />
          <Stepper label="Height" value={heightLabel(i.heightCm, imperial)} onMinus={() => set({ heightCm: Math.max(120, i.heightCm - (imperial ? 2.54 : 1)) })} onPlus={() => set({ heightCm: Math.min(230, i.heightCm + (imperial ? 2.54 : 1)) })} />
          <Stepper label="Weight" value={`${toDisplay(i.weightKg)} ${wUnit}`} onMinus={() => set({ weightKg: Math.max(30, i.weightKg - fromDisplay(1)) })} onPlus={() => set({ weightKg: Math.min(300, i.weightKg + fromDisplay(1)) })} />
        </View>
      </>);
      case 'week': return (<>
        <Say>How much time can you give it?</Say>
        <Sub>Be honest. A plan you can keep beats a perfect one you can't.</Sub>
        <View style={st.card}>
          <Text style={st.label}>Days a week</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[2, 3, 4, 5, 6].map((d) => (
              <Pressable key={d} accessibilityRole="radio" accessibilityState={{ selected: i.daysPerWeek === d }} onPress={() => { haptics.select(); set({ daysPerWeek: d }); }} style={[st.day, i.daysPerWeek === d && st.dayOn]}>
                <Text style={[st.dayText, i.daysPerWeek === d && { color: '#fff' }]}>{d}</Text>
              </Pressable>
            ))}
          </View>
          <View style={st.divider} />
          <Text style={st.label}>Each session</Text>
          <Seg items={[{ key: '30', label: '30 min' }, { key: '45', label: '45 min' }, { key: '60', label: '60 min' }, { key: '90', label: '90 min' }]} value={String(i.sessionMinutes) as any} onChange={(v) => set({ sessionMinutes: Number(v) })} />
        </View>
      </>);
      case 'equip': return (<>
        <Say>Where will you train?</Say>
        <Sub>Every exercise I pick will work with what you have.</Sub>
        <View style={st.list}>{EQUIPMENT_OPTIONS.map((o) => <Option key={o.key} label={o.label} sub={o.sub} selected={i.equipment === o.key} onPress={() => set({ equipment: o.key })} />)}</View>
      </>);
      case 'place': return (<>
        <Say>Where are you, and where do you train?</Say>
        <Sub>With your city and gym I can check its opening hours before you head out, and find food near you that fits your nutrition goals. All optional.</Sub>
        <View style={st.card}>
          {HOME_BASE_FIELDS.map((f, idx) => (
            <View key={f.key} style={{ marginTop: idx ? 16 : 0 }}>
              <Text style={[st.label, { marginBottom: 0 }]}>{f.label}</Text>
              <TextInput
                style={[st.input, { marginTop: 8 }]} placeholder={f.placeholder} placeholderTextColor={v2.color.placeholder} maxLength={HOME_BASE_MAX[f.key]}
                value={placeDraft[f.key]} onChangeText={(t) => setPlaceDraft((d) => ({ ...d, [f.key]: t }))} returnKeyType="done" inputAccessoryViewID={KEYBOARD_DONE_ID} accessibilityLabel={f.label}
              />
            </View>
          ))}
        </View>
        <Text style={[st.caption, { marginTop: 14 }]}>I only know what you type here; I don't read your phone's location. When you ask about hours or food nearby, your city and gym name go into a Google search. Change or remove them any time in You → Account.</Text>
      </>);
      case 'injury': return (<>
        <Say>Anything that hurts or holds you back?</Say>
        <Sub>I'll work around it, not through it. Pick any that apply.</Sub>
        <View style={st.tags}>
          <Tag label="Nothing" on={i.injuries.length === 0} onPress={() => set({ injuries: [], injurySeverity: undefined })} />
          {INJURY_TAGS.map((t) => <Tag key={t} label={t} on={i.injuries.includes(t)} onPress={() => set({ injuries: i.injuries.includes(t) ? i.injuries.filter((x) => x !== t) : [...i.injuries, t] })} />)}
        </View>
        {i.injuries.length ? (
          <View style={[st.card, { marginTop: 16 }]}>
            <Text style={st.label}>How bad is it?</Text>
            <Seg items={[{ key: 'mild', label: 'Mild' }, { key: 'moderate', label: 'Moderate' }, { key: 'severe', label: 'Severe' }]} value={(i.injurySeverity ?? 'mild') as any} onChange={(v) => set({ injurySeverity: v as any })} />
            <TextInput
              style={st.input} placeholder="Anything I should know? (optional)" placeholderTextColor={v2.color.placeholder}
              value={i.injuryNote ?? ''} onChangeText={(t) => set({ injuryNote: t.slice(0, 200) })} inputAccessoryViewID={KEYBOARD_DONE_ID} accessibilityLabel="Injury details"
            />
            {i.injurySeverity === 'severe' ? <Text style={[st.caption, { marginTop: 10 }]}>If it's severe or getting worse, please get it checked first. I'll keep everything gentle around it until you tell me it's cleared.</Text> : null}
          </View>
        ) : null}
      </>);
      case 'summary': {
        const goal = GOAL_OPTIONS.find((o) => o.key === i.goal)?.label;
        const exp = EXPERIENCE_OPTIONS.find((o) => o.key === i.experience)?.label;
        const eq = EQUIPMENT_OPTIONS.find((o) => o.key === i.equipment)?.label;
        const rows: [string, string, Step][] = [
          ['Goal', goal ?? '', 'goal'], ['Experience', exp ?? '', 'exp'],
          ['You', `${i.sex === 'unknown' ? '' : i.sex === 'female' ? 'Female, ' : 'Male, '}${i.ageYears}, ${heightLabel(i.heightCm, imperial)}, ${toDisplay(i.weightKg)} ${wUnit}`, 'about'],
          ['Week', `${i.daysPerWeek} days, ${i.sessionMinutes} min`, 'week'], ['Equipment', eq ?? '', 'equip'],
          ['Gym', homeBaseLabel(place) ?? 'Not added', 'place'],
          ['Injuries', i.injuries.length ? `${i.injuries.join(', ')}${i.injurySeverity ? ` (${i.injurySeverity})` : ''}` : 'None', 'injury'],
        ];
        return (<>
          <Say>Here's what I heard.</Say>
          <Sub>Tap anything to change it.</Sub>
          <View style={st.card}>
            {rows.map(([k, v, s], idx) => (
              <Pressable key={k} accessibilityRole="button" accessibilityHint={`Change ${k.toLowerCase()}`} onPress={() => go(s)} style={[st.sumRow, idx === rows.length - 1 && { borderBottomWidth: 0 }]}>
                <Text style={st.sumKey}>{k}</Text>
                <Text style={st.sumVal} numberOfLines={2}>{v}</Text>
                <Text style={st.edit}>Edit</Text>
              </Pressable>
            ))}
          </View>
        </>);
      }
      case 'last': return liftLogged ? (<>
        <Say>Logged. That's your first win.</Say>
        <Sub>{`${liftLogged.name}: ${liftSets} × ${liftLogged.reps} at ${toDisplay(liftLogged.weightKg)} ${wUnit}.`}</Sub>
        <View style={[st.card, { alignItems: 'center', paddingVertical: 26 }]}>
          <Text style={st.eyebrow}>ESTIMATED ONE-REP MAX</Text>
          <Text style={st.big}>{toDisplay(liftLogged.e1rm)}<Text style={st.bigUnit}> {wUnit}</Text></Text>
          <Text style={[st.caption, { textAlign: 'center', marginTop: 6 }]}>Your starting weights come from this, so day one isn't a guess.</Text>
        </View>
      </>) : (<>
        <Say>What was your last workout?</Say>
        <Sub>Log one lift and I'll set your starting weights from it. Skip if you haven't trained lately.</Sub>
        <View style={st.tags}>{LIFTS.map((l) => <Tag key={l} label={l} on={lift === l} onPress={() => setLift(l)} />)}</View>
        <View style={[st.card, { marginTop: 16 }]}>
          <Stepper label="Weight" value={`${liftW} ${wUnit}`} onMinus={() => setLiftW((w) => Math.max(imperial ? 5 : 2.5, w - (imperial ? 5 : 2.5)))} onPlus={() => setLiftW((w) => Math.min(imperial ? 1100 : 500, w + (imperial ? 5 : 2.5)))} />
          <Stepper label="Reps" value={`${liftReps}`} onMinus={() => setLiftReps((r) => Math.max(1, r - 1))} onPlus={() => setLiftReps((r) => Math.min(30, r + 1))} />
          <Stepper label="Sets" value={`${liftSets}`} onMinus={() => setLiftSets((r) => Math.max(1, r - 1))} onPlus={() => setLiftSets((r) => Math.min(10, r + 1))} />
          <View style={st.divider} />
          <Text style={st.label}>When</Text>
          <Seg items={[{ key: '0', label: 'Today' }, { key: '1', label: 'Yesterday' }, { key: '3', label: 'This week' }]} value={liftDay} onChange={setLiftDay} />
        </View>
      </>);
      case 'trainPath': {
        const suggestPlan = i.experience === 'new' || i.experience === 'under1' || i.goal === 'get_stronger';
        return (<>
          <Say>How do you want to train?</Say>
          <Sub>Either way I learn from every log and adjust. You can switch any time.</Sub>
          <View style={st.list}>
            <Option label="Build me a plan" badge={suggestPlan ? 'Suggested' : undefined} sub={`A ${i.daysPerWeek}-day program in phases, with every session laid out. Free to build.`} selected={trainMode === 'plan'} onPress={() => setTrainMode('plan')} />
            <Option label="Freestyle" badge={!suggestPlan ? 'Also great' : undefined} sub="Train how you like and log as you go. I spot trends and suggest changes, always asking first." selected={trainMode === 'freestyle'} onPress={() => setTrainMode('freestyle')} />
          </View>
        </>);
      }
      case 'dietPath': return (<>
        <Say>And your food?</Say>
        <Sub>I'll track micronutrients either way, not just calories.</Sub>
        <View style={st.list}>
          <Option label="Give me a nutrition plan" badge="Suggested" sub="Daily calories, protein, carbs and fat, plus the vitamins and minerals that matter most for your goal." selected={dietMode === 'plan'} onPress={() => setDietMode('plan')} />
          <Option label="I'll log as I go" sub="Log what you eat and I'll learn your habits, then suggest targets when you're ready." selected={dietMode === 'log'} onPress={() => setDietMode('log')} />
        </View>
        {dietMode === 'plan' ? (
          <View style={[st.card, { marginTop: 14 }]}>
            <Text style={st.eyebrowAccent}>YOUR DAILY TARGETS</Text>
            {targets ? (<>
              <View style={st.macroRow}>
                {[['kcal', targets.macros.calories], ['protein', `${targets.macros.proteinG} g`], ['carbs', `${targets.macros.carbsG} g`], ['fat', `${targets.macros.fatG} g`]].map(([k, v]) => (
                  <View key={String(k)} style={{ alignItems: 'center', flex: 1 }}><Text style={st.macroVal}>{v}</Text><Text style={st.caption}>{k}</Text></View>
                ))}
              </View>
              {targets.focus?.length ? (<>
                <Text style={[st.label, { marginTop: 18, marginBottom: 0 }]}>{`Micronutrients to put first ${GOAL_FOCUS[i.goal ?? 'general']}`}</Text>
                <FocusList items={targets.focus} />
                <Text style={[st.caption, { marginTop: 12 }]}>General guidance, not medical advice. Swap any food you avoid or are allergic to.</Text>
              </>) : <Text style={[st.caption, { marginTop: 10 }]}>{`Plus ${targets.micros.slice(0, 5).map((m) => `${m.label.toLowerCase()} ${m.target} ${m.unit}`).join(', ')} and more.`}</Text>}
            </>) : <ActivityIndicator color={INK} style={{ marginVertical: 14 }} />}
          </View>
        ) : null}
        <Text style={[st.caption, { marginTop: 18 }]}>Axiom isn't medical care. By continuing you agree to the <Text style={st.link} onPress={() => void Linking.openURL('https://axiomtraining.io/terms')}>Terms</Text> and <Text style={st.link} onPress={() => void Linking.openURL('https://axiomtraining.io/privacy')}>Health disclaimer</Text>.</Text>
      </>);
      case 'build': return (<>
        <Say>{result ? 'Your plan is ready.' : trainMode === 'plan' ? 'Building your plan…' : 'Setting you up…'}</Say>
        <Sub>{result ? 'Finish logging your meal, or see the plan now.' : 'While I work, try logging what you last ate. A photo or a few words is enough.'}</Sub>
        {buildErr ? <Text style={[st.caption, { color: ACCENT, marginBottom: 12 }]}>{buildErr}</Text> : null}
        <BuildBar done={!!result} />
        <View style={[st.card, { marginTop: 16 }]}>
          <Text style={st.eyebrowAccent}>TRY IT · YOUR FIRST MEAL</Text>
          {mealLogged ? (
            <Text style={[st.sub, { marginTop: 8, marginBottom: 0 }]}>{`Logged ${meal?.name}. That's day one of your food log.`}</Text>
          ) : meal ? null : (<>
            <TextInput
              style={st.input} placeholder="e.g. chicken, rice and broccoli" placeholderTextColor={v2.color.placeholder}
              value={mealText} onChangeText={setMealText} onSubmitEditing={describeMeal} returnKeyType="done" inputAccessoryViewID={KEYBOARD_DONE_ID} accessibilityLabel="Describe your last meal"
            />
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
              <SmallBtn label={mealBusy ? 'Reading…' : 'Read it'} disabled={mealBusy || mealText.trim().length < 3} onPress={describeMeal} dark />
              <SmallBtn label="Take a photo" disabled={mealBusy} onPress={() => photoMeal('camera')} />
              <SmallBtn label="Library" disabled={mealBusy} onPress={() => photoMeal('library')} />
            </View>
          </>)}
          {mealErr ? <Text style={[st.caption, { color: ACCENT, marginTop: 8 }]}>{mealErr}</Text> : null}
          {meal ? (
            <View style={{ marginTop: 12 }}>
              <Text style={st.mealName}>{meal.name}</Text>
              <Text style={st.caption}>{`${meal.calories} kcal · ${meal.proteinG} g protein · ${meal.carbsG} g carbs · ${meal.fatG} g fat`}</Text>
              {micros.length ? (<>
                <Text style={[st.label, { marginTop: 14 }]}>Micronutrients in this meal, as a share of your day</Text>
                {micros.slice(0, 8).map((m) => <MicroBar key={m.key} label={m.label} pct={m.pct} value={`${m.value >= 10 ? Math.round(m.value) : Math.round(m.value * 10) / 10} ${m.unit}`} />)}
                <Text style={[st.caption, { marginTop: 6 }]}>Estimates, ±30%. I track 18 of these every day.</Text>
              </>) : null}
              {!mealLogged ? (
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                  <SmallBtn label={mealBusy ? 'Logging…' : 'Log it'} disabled={mealBusy} onPress={logMeal} dark />
                  <SmallBtn label="Try another" disabled={mealBusy} onPress={() => { setMeal(null); setMealText(''); }} />
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </>);
      case 'reveal': {
        const r = result;
        const goal = GOAL_OPTIONS.find((o) => o.key === i.goal)?.label.toLowerCase();
        const planned = r?.trainMode === 'plan' && r.programReady;
        return (<>
          <Say>{planned ? `${r!.totalWeeks} weeks to ${goal}, ${i.daysPerWeek} days a week.` : r?.trainMode === 'freestyle' ? 'Freestyle it is.' : 'You\'re set up.'}</Say>
          {r?.programError ? <Sub>{r.programError === 'upgrade' ? 'You already have a program, so I kept it.' : 'I couldn\'t finish the program just now. Ask me in chat and I\'ll build it from what you told me.'}</Sub> : null}
          {planned && r!.phases.length ? (
            <View style={st.card}>
              {r!.phases.map((p, idx) => (
                <View key={`${p.name}-${idx}`} style={[st.phase, idx === r!.phases.length - 1 && { borderBottomWidth: 0 }]}>
                  <Text style={st.phaseNum}>{idx + 1}</Text>
                  <View style={{ flex: 1 }}><Text style={st.optLabel}>{p.name}</Text>{p.focus ? <Text style={st.optSub} numberOfLines={2}>{p.focus}</Text> : null}</View>
                  <Text style={st.caption}>{`${p.weeks} wk`}</Text>
                </View>
              ))}
            </View>
          ) : null}
          {r?.trainMode === 'freestyle' ? <Sub>Log your sessions however you train. When I see a trend, like a lift stalling or getting easier, I'll show you the numbers and suggest a change. Nothing changes without your OK.</Sub> : null}
          {r?.reasons?.length ? (<>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: showWhy }} onPress={() => { haptics.select(); setShowWhy((x) => !x); }} style={st.whyBtn}>
              <Text style={st.whyText}>{showWhy ? 'Hide why' : 'Why this plan?'}</Text>
            </Pressable>
            {showWhy ? <View style={st.card}>{r.reasons.map((x) => <Text key={x} style={st.why}>{`·  ${x}`}</Text>)}</View> : null}
          </>) : null}
          <View style={[st.card, { marginTop: 14 }]}>
            <Text style={st.eyebrowAccent}>FOOD</Text>
            {r?.dietMode === 'plan' && r.targets ? (
              r.targets.focus?.length ? (<>
                <Text style={[st.sub, { marginBottom: 0, marginTop: 6 }]}>{`${r.targets.macros.calories} kcal · ${r.targets.macros.proteinG} g protein a day. For your goal, put these first:`}</Text>
                <FocusList items={r.targets.focus} brief />
                <Text style={[st.caption, { marginTop: 12 }]}>Your nutrition plan is in Fuel. I track these from every meal you log.</Text>
              </>) : <Text style={[st.sub, { marginBottom: 0, marginTop: 6 }]}>{`${r.targets.macros.calories} kcal · ${r.targets.macros.proteinG} g protein a day, with your micronutrient targets in Fuel.`}</Text>
            ) : <Text style={[st.sub, { marginBottom: 0, marginTop: 6 }]}>Log as you go. I'll learn your habits and suggest targets when there's enough to go on.</Text>}
          </View>
          <View style={[st.card, { marginTop: 14 }]}>
            <Text style={st.eyebrowAccent}>HOW I ADJUST</Text>
            <Text style={[st.sub, { marginBottom: 0, marginTop: 6 }]}>Hit your reps and the weight goes up. Miss them and I hold it, or suggest a lighter week. I always show you why and ask before changing anything.</Text>
          </View>
        </>);
      }
    }
  })();

  const showBack = step !== 'welcome' && step !== 'build' && step !== 'reveal';
  return (
    <View style={{ flex: 1, backgroundColor: v2.color.white }}>
      <StatusBar style="dark" />
      <View style={[st.top, { paddingTop: insets.top + 8 }]}>
        {showBack ? <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={12} onPress={() => go(prev(step))}><Text style={st.back}>‹ Back</Text></Pressable> : <View style={{ height: 20 }} />}
        {step !== 'welcome' ? <Spine step={step} /> : null}
      </View>
      <KeyboardAvoider style={{ flex: 1 }}>
        <ScrollView ref={scroll} contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
          {step !== 'welcome' ? (
            <View style={st.orbRow}>
              <Orb mode={step === 'build' && !result ? 'think' : orb} size={40} />
              {line ? <Text style={st.ack} accessibilityLiveRegion="polite">{line}</Text> : null}
            </View>
          ) : null}
          <StepIn k={step}>{content}</StepIn>
        </ScrollView>
        <View style={[st.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>{footer}</View>
      </KeyboardAvoider>
    </View>
  );
}

function BuildBar({ done }: { done: boolean }) {
  const reduced = useReducedMotion();
  const w = useSharedValue(0.06);
  useEffect(() => {
    w.value = done ? withTiming(1, { duration: reduced ? 0 : 400 }) : withTiming(0.9, { duration: reduced ? 0 : 45_000, easing: Easing.out(Easing.cubic) });
  }, [done, reduced, w]);
  const bar = useAnimatedStyle(() => ({ width: `${w.value * 100}%` }));
  return (
    <View style={st.track} accessibilityRole="progressbar" accessibilityValue={{ text: done ? 'Done' : 'Building' }}>
      <Animated.View style={[st.fill, bar]} />
    </View>
  );
}

function MicroBar({ label, pct, value }: { label: string; pct: number; value: string }) {
  const low = pct < 15;
  return (
    <View style={{ marginTop: 8 }} accessible accessibilityLabel={`${label}: ${value}, ${pct} percent of your day`}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={st.microLabel}>{label}</Text>
        <Text style={st.microVal}>{`${value} · ${pct}%`}</Text>
      </View>
      <View style={st.microTrack}><View style={[st.microFill, { width: `${Math.min(100, Math.max(3, pct))}%`, backgroundColor: low ? ACCENT : INK }]} /></View>
    </View>
  );
}

/** The micronutrients that matter most for the goal: how much, why, and what to eat. */
function FocusList({ items, brief }: { items: OnboardingFocusNutrient[]; brief?: boolean }) {
  return (
    <View>
      {items.map((f) => (
        <View key={f.key} style={{ marginTop: brief ? 10 : 14 }} accessible>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
            <Text style={[st.microLabel, { fontSize: 15 }]}>{f.label}</Text>
            <Text style={[st.microVal, { fontSize: 15 }]}>{`${f.target} ${f.unit}`}</Text>
          </View>
          {brief ? null : <Text style={[st.caption, { marginTop: 2 }]}>{f.why}</Text>}
          {f.foods.length ? <Text style={[st.caption, !brief && { color: INK, marginTop: 2 }]}>{f.foods.join(', ')}</Text> : null}
        </View>
      ))}
    </View>
  );
}

function SmallBtn({ label, onPress, disabled, dark }: { label: string; onPress: () => void; disabled?: boolean; dark?: boolean }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={() => { haptics.light(); onPress(); }} style={[st.small, dark ? { backgroundColor: INK, borderColor: INK } : null, disabled && { opacity: 0.4 }]}>
      <Text style={[st.smallText, dark && { color: '#fff' }]}>{label}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  top: { paddingHorizontal: 24, gap: 12 },
  back: { fontFamily: v2.font.medium, fontSize: 15, color: MUTED },
  spine: { flexDirection: 'row', gap: 6 },
  spineBar: { height: 3, borderRadius: 2 },
  spineText: { fontFamily: v2.font.medium, fontSize: 11, color: v2.color.placeholder, marginTop: 6, letterSpacing: 0.3 },
  orbRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8, marginBottom: 4, minHeight: 68, marginLeft: -14 },
  ack: { flex: 1, fontFamily: v2.font.medium, fontSize: 15, lineHeight: 21, color: INK },
  wordmark: { fontFamily: v2.font.bold, fontSize: 15, letterSpacing: 4, color: INK, textTransform: 'uppercase', marginTop: 10, marginBottom: 28 },
  say: { fontFamily: v2.font.semibold, fontSize: 28, lineHeight: 34, letterSpacing: -0.6, color: INK, marginBottom: 8 },
  sub: { fontFamily: v2.font.regular, fontSize: 15, lineHeight: 23, color: MUTED, marginBottom: 20 },
  caption: { fontFamily: v2.font.regular, fontSize: 13, lineHeight: 19, color: MUTED },
  label: { fontFamily: v2.font.semibold, fontSize: 13, color: INK, marginBottom: 10 },
  eyebrow: { fontFamily: v2.font.bold, fontSize: 11, letterSpacing: 1.3, color: MUTED },
  eyebrowAccent: { fontFamily: v2.font.bold, fontSize: 11, letterSpacing: 1.3, color: ACCENT },
  link: { color: INK, textDecorationLine: 'underline' },
  list: { gap: 10 },
  card: { backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: LINE, padding: 18, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 16, shadowOffset: { width: 0, height: 6 } },
  divider: { height: 1, backgroundColor: LINE, marginVertical: 14 },
  opt: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 18, borderWidth: 1, borderColor: LINE, backgroundColor: '#fff', shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 10, shadowOffset: { width: 0, height: 3 } },
  optOn: { borderColor: INK, borderWidth: 1.5, shadowOpacity: 0.1 },
  rad: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: '#d4d4d8', alignItems: 'center', justifyContent: 'center' },
  radOn: { borderColor: INK, backgroundColor: INK },
  radDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#fff' },
  optLabel: { fontFamily: v2.font.semibold, fontSize: 16, color: INK },
  optSub: { fontFamily: v2.font.regular, fontSize: 13, lineHeight: 19, color: MUTED, marginTop: 2 },
  badge: { fontFamily: v2.font.semibold, fontSize: 11, color: ACCENT, backgroundColor: '#f7ecee', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tag: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, borderWidth: 1, borderColor: LINE, backgroundColor: '#fff' },
  tagOn: { backgroundColor: INK, borderColor: INK },
  tagText: { fontFamily: v2.font.medium, fontSize: 14, color: INK },
  seg: { flexDirection: 'row', backgroundColor: SURFACE, borderRadius: 12, padding: 3 },
  segItem: { flex: 1, paddingVertical: 9, alignItems: 'center', borderRadius: 10 },
  segOn: { backgroundColor: '#fff', shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 1 } },
  segText: { fontFamily: v2.font.medium, fontSize: 13, color: MUTED },
  stpRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 },
  stpLabel: { fontFamily: v2.font.medium, fontSize: 15, color: INK },
  stp: { flexDirection: 'row', alignItems: 'center', backgroundColor: SURFACE, borderRadius: 999, padding: 3 },
  stpBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 3, shadowOffset: { width: 0, height: 1 } },
  stpSign: { fontFamily: v2.font.medium, fontSize: 20, color: INK, lineHeight: 22 },
  stpValue: { minWidth: 86, textAlign: 'center', fontFamily: v2.font.semibold, fontSize: 15, color: INK, fontVariant: ['tabular-nums'] },
  day: { flex: 1, height: 48, borderRadius: 14, borderWidth: 1, borderColor: LINE, alignItems: 'center', justifyContent: 'center' },
  dayOn: { backgroundColor: INK, borderColor: INK },
  dayText: { fontFamily: v2.font.semibold, fontSize: 17, color: INK },
  input: { marginTop: 12, borderWidth: 1, borderColor: LINE, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, fontFamily: v2.font.regular, fontSize: 15, color: INK, backgroundColor: '#fff' },
  sumRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: LINE, gap: 12 },
  sumKey: { width: 92, fontFamily: v2.font.medium, fontSize: 13, color: MUTED },
  sumVal: { flex: 1, fontFamily: v2.font.medium, fontSize: 15, color: INK },
  edit: { fontFamily: v2.font.semibold, fontSize: 13, color: MUTED },
  big: { fontFamily: v2.font.bold, fontSize: 56, letterSpacing: -2, color: INK, marginTop: 6, fontVariant: ['tabular-nums'] },
  bigUnit: { fontFamily: v2.font.medium, fontSize: 20, color: MUTED, letterSpacing: 0 },
  macroRow: { flexDirection: 'row', marginTop: 12 },
  macroVal: { fontFamily: v2.font.semibold, fontSize: 18, color: INK, fontVariant: ['tabular-nums'] },
  track: { height: 6, borderRadius: 3, backgroundColor: SURFACE, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3, backgroundColor: ACCENT },
  mealName: { fontFamily: v2.font.semibold, fontSize: 17, color: INK, marginBottom: 2 },
  microLabel: { fontFamily: v2.font.medium, fontSize: 13, color: INK },
  microVal: { fontFamily: v2.font.regular, fontSize: 13, color: MUTED, fontVariant: ['tabular-nums'] },
  microTrack: { height: 6, borderRadius: 3, backgroundColor: SURFACE, marginTop: 5, overflow: 'hidden' },
  microFill: { height: 6, borderRadius: 3 },
  small: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 999, borderWidth: 1, borderColor: LINE, backgroundColor: '#fff' },
  smallText: { fontFamily: v2.font.semibold, fontSize: 13, color: INK },
  phase: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: LINE },
  phaseNum: { width: 28, height: 28, borderRadius: 14, backgroundColor: INK, color: '#fff', textAlign: 'center', lineHeight: 28, fontFamily: v2.font.semibold, fontSize: 13, overflow: 'hidden' },
  whyBtn: { alignSelf: 'flex-start', marginTop: 16, marginBottom: 10, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: INK },
  whyText: { fontFamily: v2.font.semibold, fontSize: 13, color: INK },
  why: { fontFamily: v2.font.regular, fontSize: 14, lineHeight: 21, color: INK, marginBottom: 6 },
  footer: { paddingHorizontal: 24, paddingTop: 12, gap: 8, backgroundColor: v2.color.white, borderTopWidth: 1, borderTopColor: '#f4f4f5' },
  cta: { height: 56, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  ctaPrimary: { backgroundColor: INK, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 12, shadowOffset: { width: 0, height: 6 } },
  ctaGhost: { backgroundColor: 'transparent', height: 44 },
  ctaText: { fontFamily: v2.font.semibold, fontSize: 16, letterSpacing: 0.2 },
});
