// One day of the week (Training → This week → Full workout): every exercise with
// its sets, reps and weight, to read without starting anything. Each row opens
// the exercise page (video, cues, last time). A day that's been trained leads
// with what was logged. Dec 2026: the tab showed two lifts and then Begin, and
// Begin only shows one set at a time.

import React from 'react';
import { View, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { moveSessionAsk, loadLabel, loadKind } from '@axiom/agent-ui-core';
import { T } from '../../theme';
import { PushedPage } from '../../shell/Page';
import { Row, Eyebrow } from '../../primitives/Row';
import { useTrainingOverview, useSchedule, useWorkouts } from '../../data';
import { useShellOptional } from '../../shell/ShellContext';
import { useUnits } from '../../../context/UnitsContext';
import { exName, sessionTitle } from '../../format';
import { useTodaySwaps, swappedName } from '../../todaySwaps';
import { usePlannedLoads } from '../../plannedLoads';

interface Lift { name: string; scheme: string; sets: string; reps: string; notes: string | null; targetWeightKg: number | null }
const toLift = (e: any, spec?: string): Lift => ({
  name: exName(e), sets: String(e.sets ?? ''), reps: String(e.reps ?? ''), notes: e.notes || e.intensity || null, targetWeightKg: e.targetWeightKg ?? null,
  scheme: e.sets == null && spec ? spec : `${e.sets ?? '—'} × ${e.reps ?? '—'}`,
});
const dayName = (date: string) => { const t = new Date(`${date}T12:00:00`); return Number.isNaN(t.getTime()) ? date : t.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }); };

export function DayPage({ date }: { date: string }) {
  const router = useRouter();
  const shell = useShellOptional();
  const { fromKg, unit } = useUnits();
  const overview = useTrainingOverview();
  // The tab's week is Mon–Sun and /coach/schedule is Sun–Sat, so neither has every day: the tab's own copy first.
  const day = overview.data?.week.days.find((d) => d.date === date);
  const schedule = useSchedule();
  const sched = day ? null : (schedule.data?.weekDays ?? []).find((d: any) => String(d.date).slice(0, 10) === date);
  const session = sched?.session;
  const found = !!day || !!sched;
  const rest = day ? day.status === 'rest' : !session;
  const isToday = day ? day.status === 'today' : !!sched?.isToday && !sched?.isLogged;
  const done = day ? day.status === 'done' : !!sched?.isLogged;
  const title = day ? day.name : sessionTitle(session?.name ?? session?.day ?? 'Rest');

  const swaps = useTodaySwaps();
  const planned: Lift[] = day
    ? day.exercises.map((e) => toLift({ ...e, name: e.exercise ?? e.name }, e.spec))
    : (session?.exercises ?? []).map((e: any) => toLift(e));
  // "Just today" swaps show here as they do on Today and in the session.
  const lifts = planned.map((l) => ({ ...l, orig: l.name, name: isToday ? swappedName(swaps, l.name) : l.name }));
  const loads = usePlannedLoads(lifts.map((l) => l.name));

  const workouts = useWorkouts();
  const all: any[] = Array.isArray(workouts.data) ? workouts.data : workouts.data?.workouts ?? [];
  const logged = all.filter((w) => String(w.date).slice(0, 10) === date);
  const kgLabel = (e: any) => loadLabel(e.weightKg ? Math.round(fromKg(e.weightKg) * 10) / 10 : null, loadKind(e.name, e.bodyweight), unit);

  const open = (l: (typeof lifts)[number], i: number) => router.push({ pathname: '/(v2)/p/[key]', params: {
    key: `exercise:${l.name}`, back: title.split(/[·—–/]/)[0].trim(), sets: l.sets, reps: l.reps, notes: l.notes ?? '', orig: l.orig, index: String(i),
    session: lifts.map((x) => x.name).join('|'), when: isToday ? 'Today' : 'Planned',
  } } as any);

  const failed = !found && (overview.isError || schedule.isError);
  const loading = !found && !failed && (overview.isFetching || schedule.isLoading);
  return (
    <PushedPage back="Training" meta={dayName(date)} title={found ? (rest ? 'Rest' : title) : loading || failed ? 'Workout' : 'Not in this week'}
      lead={!found ? (loading || failed ? null : 'Open the full program from Training to see other weeks.') : rest ? (logged.length ? null : 'A rest day. Anakin reads these as recovery, not absence.') : (day ? day.focus : session?.focus) ?? null}
      loading={loading} error={failed ? 'Couldn’t load this day.' : null} onRetry={() => { void overview.refetch(); void schedule.refetch(); }}
      cta={isToday && !rest ? { label: 'Begin', onPress: () => router.push('/(v2)/session' as any) } : null}
      foot={found && !rest && !done ? [{ label: 'Move this day', onPress: () => { shell?.ask(moveSessionAsk({ name: title, date })); router.replace('/(v2)' as any); } }] : undefined}>
      {logged.map((w, i) => {
        const ex: any[] = Array.isArray(w.exercises) ? w.exercises : [];
        return (
          <View key={w.id ?? i} style={{ marginBottom: 28 }}>
            <Eyebrow>{['Logged', w.title && w.title !== title ? w.title : null, w.duration ? `${w.duration} min` : null].filter(Boolean).join(' · ')}</Eyebrow>
            <View style={{ marginTop: 6 }}>
              {ex.map((e, k) => <Row key={k} name={exName(e)} sub={kgLabel(e)} value={`${e.sets ?? '—'} × ${e.reps ?? '—'}`} last={k === ex.length - 1} />)}
            </View>
          </View>
        );
      })}
      {lifts.length ? (
        <>
          <Eyebrow>{`${logged.length ? 'Planned · ' : ''}${lifts.length} exercise${lifts.length === 1 ? '' : 's'}`}</Eyebrow>
          <View style={{ marginTop: 6 }}>
            {lifts.map((l, i) => {
              const w = loads.weightOf(l.name, l.targetWeightKg);
              return <Row key={`${l.name}${i}`} name={l.name} sub={[w, l.notes].filter(Boolean).join(' · ') || null} value={l.scheme} last={i === lifts.length - 1} onPress={() => open(l, i)} />;
            })}
          </View>
          <Text style={[T.caption, { marginTop: 14 }]}>Weights are your next target, or your last top set. A lift you haven’t logged yet has none — you set it on the first set.</Text>
        </>
      ) : null}
    </PushedPage>
  );
}
