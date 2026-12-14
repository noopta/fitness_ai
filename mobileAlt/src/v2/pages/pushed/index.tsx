// Pushed-page resolvers. Every page: back label → meta → title → Anakin's
// read → one visual → hairline rows → optional Proposed + CTA.

import { moveSessionAsk } from '@axiom/agent-ui-core';
import React from 'react';
import { View, Text, Alert, Linking } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { PushedPage } from '../../shell/Page';
import { Row, Eyebrow } from '../../primitives/Row';
import { TextAction } from '../../primitives/TextAction';
import { ReceiptList } from '../../primitives/Receipt';
import { RatioBand, CoverageBar, WeekBars, Radar } from '../../charts';
import { v2, T } from '../../theme';
import { useProgram, useSchedule, useToday, useCompletedPrograms, useStrength, useNpDay, useNpEffect, useNpNutrient, useMicrosDay, useMeals, useMemory, useBodyWeight, useStreak, useDiagnostics, useInvalidate, useTrainingOverview, useWorkouts, useAdaptationPending, qk } from '../../data';
import { programPhases, archiveHref, ArchiveRow } from '../Training';
import { useUnits } from '../../../context/UnitsContext';
import { useAuth } from '../../../context/AuthContext';
import { PromptSheet } from '../../primitives/Sheet';
import { AccountPage, DeleteAccountPage } from './account';
import { GettingStartedPage } from './gettingStarted';
import { MealEditPage } from './mealEdit';
import { ImportProgramPage } from './importProgram';
import { CheckinPage } from './checkin';
import { TodayPage } from './today';
import { ExercisePage } from './exercise';
import { FullProgramPage, ProgramDayPage, ProgramReviewPage } from './program';
import { GuidedFreestylePage, SuggestionsPage } from './freestyle';
import { StrengthProfilePage, LiftTrendPage, PatternsPage } from './strength';
import { manageSubscription, isStripeSubscriber, STORE_MANAGE_TEXT } from '../../billing';
import { nutritionApi, socialApi, paymentsApi, apiFetch } from '../../../lib/api';
import { useShellOptional } from '../../shell/ShellContext';
import { exName } from '../../format';
import { ProfilePage, NotificationsPage, PlanPage, ConsentRows } from './agentPages';
import { SetTargetsPage, TargetsPage, NutritionProfilePage, LibraryPage, RecipeBuilderPage } from './nutrition';
import { NutritionPlanPage, PlanSourcesPage } from './nutritionPlan';
import { MessagesPage, ThreadPage } from '../feed/Messages';
import { FeedSearchPage } from '../feed/Search';
import { SavedPage, PostPage } from '../feed/Saved';
import { GroupsList } from '../feed/lists';
import { FriendsPage, GroupPage, LeaderboardPage, TrainTogetherPage } from '../feed/People';
import { ComposePage } from '../feed/Compose';
import { AnalyzePage } from './analyze';
import { CoachPage } from './coach';
import { userSafetyMenu } from '../../../lib/moderation';
import { WatchPage } from './watch';
import { WorkingOnPage, ThreadPage as ProactiveThreadPage, CheckinsPage, ProgramOwnerPage, KnowsPage } from './proactive';
import { track } from '../../track';

export function PushedPageFor({ pageKey, params }: { pageKey: string; params: Record<string, string> }) {
  const [kind, arg] = pageKey.includes(':') ? [pageKey.slice(0, pageKey.indexOf(':')), pageKey.slice(pageKey.indexOf(':') + 1)] : [pageKey, ''];
  // The kind only: the part after ":" can name a lift or a person.
  React.useEffect(() => { track('page_viewed', { page: kind }); }, [kind]);
  switch (kind) {
    case 'phase': return <PhasePage index={Number(arg)} />;
    case 'day': return <DayPage date={arg} />;
    case 'past': return <PastPage />;
    case 'pastprogram': return <PastProgramPage id={arg} />;
    case 'diag': return <DiagPage />;
    case 'archive': return <ArchivePage />;
    case 'systems': return <SystemsPage />;
    case 'sys': return <SystemPage id={arg} />;
    case 'micros': return <MicrosPage />;
    case 'mic': return <NutrientPage nkey={arg} />;
    case 'workouts': return <WorkoutsPage />;
    case 'account': return <AccountPage />;
    case 'getstarted': return <GettingStartedPage />;
    case 'deleteaccount': return <DeleteAccountPage />;
    case 'checkin': return <CheckinPage />;
    // Wave 2 (handoff H-01, T-04–T-10).
    case 'today': return <TodayPage />;
    case 'exercise': return <ExercisePage name={arg} params={params} />;
    case 'program': return <FullProgramPage />;
    case 'progday': return <ProgramDayPage arg={arg} params={params} />;
    case 'programreview': return <ProgramReviewPage cardId={arg || undefined} />;
    case 'freestyle': return <GuidedFreestylePage />;
    case 'importprogram': return <ImportProgramPage />;
    case 'suggestions': return <SuggestionsPage />;
    case 'meal': return <MealEditPage id={arg} date={typeof params?.date === 'string' ? params.date : undefined} />;
    // T-11 – T-13: tier explainer + every lift, a lift's trend + log a set, movement patterns.
    case 'strength': return <StrengthProfilePage />;
    case 'ratios': return <RatiosPage />;
    case 'lift': return <LiftTrendPage name={arg} />;
    case 'patterns': return <PatternsPage />;
    case 'body': return <BodyPage />;
    case 'streak': return <StreakPage />;
    case 'memory': return <KnowsPage />;
    case 'workingon': return <WorkingOnPage />;
    case 'thread': return <ProactiveThreadPage id={arg} />;
    case 'checkins': return <CheckinsPage />;
    case 'programowner': return <ProgramOwnerPage />;
    case 'watch': return <WatchPage />;
    // You → Coach: join a personal trainer, or see and stop what they can see.
    case 'coach': return <CoachPage params={params} />;
    case 'billing': return <BillingPage />;
    case 'prefs': return <PrefsPage />;
    case 'groups': return <GroupsPage />;
    case 'leaderboard': return <LeaderboardPage />;
    case 'together': return <TrainTogetherPage />;
    // Wave 4 (handoff S-01, S-05, S-07).
    case 'compose': return <ComposePage params={params} />;
    case 'analyze': return <AnalyzePage params={params} />;
    case 'friends': return <FriendsPage params={params} />;
    case 'group': return <GroupPage id={arg} />;
    case 'person': return <PersonPage id={arg} params={params} />;
    case 'profile': return <ProfilePage />;
    case 'notifications': return <NotificationsPage />;
    // N-06: one Library page — Recipes and Saved foods are a toggle.
    case 'recipes': return <LibraryPage initial="recipes" />;
    case 'savedfoods': return <LibraryPage initial="foods" />;
    case 'library': return <LibraryPage initial={params.tab} />;
    // Wave 3 (handoff N-05, N-08, N-09).
    case 'recipe': return <RecipeBuilderPage id={arg || undefined} params={params} />;
    case 'targets': return <TargetsPage />;
    case 'targetsquiz': return <SetTargetsPage />;
    case 'nutrition': return <NutritionProfilePage />;
    case 'plan': return <PlanPage />;
    case 'fuelplan': return <NutritionPlanPage />;
    case 'plansources': return <PlanSourcesPage />;
    case 'messages': return <MessagesPage />;
    case 'thread': return <ThreadPage id={arg} name={params.name} />;
    case 'feedsearch': return <FeedSearchPage initialScope={params.scope} />;
    case 'saved': return <SavedPage />;
    case 'post': return <PostPage id={arg} />;
    default: return <PushedPage back="Back" title="Not here yet" lead="That page hasn't been built in the new shell. Ask Anakin — or open it from the classic screens." />;
  }
}

// ─── Training ────────────────────────────────────────────────────────────────

function PhasePage({ index }: { index: number }) {
  const router = useRouter();
  const program = useProgram();
  const schedule = useSchedule();
  const p = program.data?.program ?? program.data?.savedProgram ?? program.data ?? null;
  const phases = programPhases(p);
  const ph = phases[index];
  const raw = p?.phases?.[index];
  const days: any[] = raw?.trainingDays ?? raw?.days ?? [];
  const isCurrent = schedule.data?.phaseName === ph?.name;
  const startWeek = phases.slice(0, index).reduce((s, x) => s + x.weeks, 0) + 1;
  return (
    <PushedPage back="Training" meta={ph ? `Weeks ${startWeek}–${startWeek + ph.weeks - 1}` : null} title={ph?.name ?? 'Phase'} lead={ph?.focus || raw?.description || null} loading={program.isLoading}
      cta={isCurrent ? { label: "Begin today's session", onPress: () => router.push('/(v2)/session' as any) } : null}>
      {days.map((d, i) => {
        const ex: any[] = d.exercises ?? [];
        return (
          <View key={i}>
            <Eyebrow style={{ marginTop: i ? 24 : 0 }}>{d.day || d.name || `Day ${i + 1}`}{d.focus ? ` · ${d.focus}` : ''}</Eyebrow>
            <View style={{ marginTop: 10 }}>
              {ex.map((e, k) => <Row key={k} name={exName(e)} sub={e.notes || e.intensity || undefined} value={`${e.sets ?? '—'} × ${e.reps ?? '—'}`} last={k === ex.length - 1} />)}
            </View>
          </View>
        );
      })}
    </PushedPage>
  );
}

function DayPage({ date }: { date: string }) {
  const router = useRouter();
  const schedule = useSchedule();
  const shell = useShellOptional();
  const day = (schedule.data?.weekDays ?? []).find((d: any) => String(d.date).slice(0, 10) === date);
  const s = day?.session;
  const ex: any[] = s?.exercises ?? [];
  return (
    <PushedPage back="Training" meta={date} title={s?.name ?? 'Rest'} lead={s?.focus ?? (s ? null : 'A rest day. Anakin reads these as recovery, not absence.')}
      cta={s && day?.isToday && !day?.isLogged ? { label: 'Begin', onPress: () => router.push('/(v2)/session' as any) } : null}
      foot={s ? [{ label: 'Move this day', onPress: () => { shell?.ask(moveSessionAsk({ name: s.name, date })); router.replace('/(v2)' as any); } }] : undefined}>
      {ex.map((e, k) => <Row key={k} name={exName(e)} sub={e.notes || e.intensity || undefined} value={`${e.sets ?? '—'} × ${e.reps ?? '—'}`} last={k === ex.length - 1} />)}
    </PushedPage>
  );
}

// ─── Logged workouts ─────────────────────────────────────────────────────────
// What was actually done, newest first — the page chat's workout-history cards open.
function WorkoutsPage() {
  const q = useWorkouts();
  const list: any[] = Array.isArray(q.data) ? q.data : (q.data?.workouts ?? []);
  const day = (d: string) => { const t = new Date(`${d}T12:00:00`); return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }); };
  return (
    <PushedPage back="Training" meta={list.length ? `${list.length} logged` : null} title="Workouts" lead="Everything you've logged, newest first. Ask Anakin to fix or remove one." loading={q.isLoading}
      error={q.isError ? 'Couldn\'t load your workouts.' : null} onRetry={() => void q.refetch()}>
      {list.slice(0, 100).map((w, i) => {
        const ex: any[] = Array.isArray(w.exercises) ? w.exercises : [];
        const sets = ex.reduce((a, e) => a + (Number(e.sets) || 0), 0);
        return <Row key={w.id ?? i} name={w.title || ex.map((e) => e.name).slice(0, 2).join(', ') || 'Workout'} sub={[day(w.date), `${ex.length} exercise${ex.length === 1 ? '' : 's'}`, sets ? `${sets} sets` : ''].filter(Boolean).join(' · ')}
          value={w.duration ? `${w.duration} min` : undefined} last={i === Math.min(list.length, 100) - 1} />;
      })}
      {!list.length && !q.isLoading ? <Text style={T.bodyMuted}>No workouts logged yet.</Text> : null}
    </PushedPage>
  );
}

function PastPage() {
  const router = useRouter();
  const q = useCompletedPrograms();
  const list: any[] = q.data?.programs ?? (Array.isArray(q.data) ? q.data : []);
  return (
    <PushedPage back="Training" meta={`${list.length} completed`} title="Past programs" lead="Finished programs are reference — Anakin reads them before writing a new one." loading={q.isLoading}>
      {list.map((c, i) => {
        const st = c.stats ? (typeof c.stats === 'string' ? safeJson(c.stats) : c.stats) : {};
        return <Row key={c.id} name={c.goal || 'Program'} sub={`${fmtMonth(c.startDate)} – ${fmtMonth(c.endDate)} · ${c.durationWeeks ?? '?'} wk${st?.workoutsLogged ? ` · ${st.workoutsLogged} sessions` : ''}`} value={c.reason === 'completed' ? 'done' : 'replaced'} muted last={i === list.length - 1}
          onPress={() => router.push({ pathname: '/(v2)/p/[key]', params: { key: `pastprogram:${c.id}` } } as any)} />;
      })}
      {!list.length && !q.isLoading ? <Text style={T.bodyMuted}>Nothing finished yet.</Text> : null}
    </PushedPage>
  );
}

function PastProgramPage({ id }: { id: string }) {
  const [data, setData] = React.useState<any>(null);
  React.useEffect(() => { (apiFetch(`/coach/completed-programs/${id}`) as Promise<any>).then(setData).catch(() => setData({ error: true })); }, [id]);
  const p = data?.program ?? data?.programJson ?? data;
  const prog = typeof p === 'string' ? safeJson(p) : p;
  const phases = programPhases(prog);
  return (
    <PushedPage back="Past programs" title={data?.goal || prog?.goal || 'Program'} meta={data ? `${fmtMonth(data.startDate)} – ${fmtMonth(data.endDate)}` : null} loading={!data} lead={data?.reason === 'completed' ? 'Completed. Anakin reads this before writing the next one.' : data ? 'Replaced before it finished.' : null}>
      {phases.map((ph, i) => <Row key={i} name={ph.name} sub={ph.focus || undefined} value={`${ph.weeks} wk`} last={i === phases.length - 1} />)}
    </PushedPage>
  );
}

function DiagPage() {
  const router = useRouter();
  const q = useDiagnostics();
  const analyses: any[] = q.data?.analyses ?? [];
  const sessions: any[] = q.data?.sessions ?? [];
  return (
    <PushedPage back="Training" meta="Last 90 days" title="Diagnostics" lead="Every form analysis and lift diagnostic Anakin has run. Tap one to see what it saw." loading={q.isLoading}
      foot={[{ label: 'New form check', onPress: () => router.push('/(v2)/formcheck' as any) }, { label: 'New lift diagnostic', onPress: () => router.push('/(v2)/diagnose' as any) }]}>
      {analyses.length ? <Eyebrow>Form analyses</Eyebrow> : null}
      <View style={{ marginTop: 10 }}>
        {analyses.map((a, i) => <Row key={a.id} name={`${a.lift ?? a.exercise ?? 'Lift'} · ${fmtDay(a.createdAt)}`} sub={a.summary ?? a.primaryIssue ?? (a.status === 'complete' ? 'Complete' : a.status)} value={a.status === 'complete' ? undefined : '…'} arrow last={i === analyses.length - 1} onPress={() => router.push(`/form-analysis?id=${a.id}` as any)} />)}
      </View>
      {sessions.length ? <Eyebrow style={{ marginTop: 28 }}>Lift diagnostics</Eyebrow> : null}
      <View style={{ marginTop: 10 }}>
        {sessions.map((s, i) => {
          const done = s.status === 'completed' || !!s.primaryLimiter;
          const conv = s.flow === 'conversation';
          const to = done ? (conv ? `/diagnostic/report?sessionId=${s.id}` : `/diagnostic/plan?sessionId=${s.id}`) : (conv ? `/(v2)/diagnose?sessionId=${s.id}` : `/diagnostic/chat?sessionId=${s.id}`);
          return <Row key={s.id} name={`${liftName(s.selectedLift)} · ${fmtDay(s.createdAt)}`} sub={s.primaryLimiter ? String(s.primaryLimiter).replace(/_/g, ' ') : done ? 'Complete' : 'In progress'} value={s.confidence ? `${Math.round(s.confidence * 100)}%` : undefined} arrow last={i === sessions.length - 1} onPress={() => router.push(to as any)} />;
        })}
      </View>
      {!analyses.length && !sessions.length && !q.isLoading ? <Text style={T.bodyMuted}>Nothing yet.</Text> : null}
    </PushedPage>
  );
}

/** Training → Archive → "All N": programs first, then diagnostics, newest first. */
function ArchivePage() {
  const router = useRouter();
  const q = useTrainingOverview();
  const items = q.data?.archive.items ?? [];
  const programs = items.filter((i) => i.kind === 'program');
  const diags = items.filter((i) => i.kind === 'diagnostic');
  const pending: any[] = useAdaptationPending().data?.proposals ?? [];
  const open = (i: (typeof items)[number]) => router.push(archiveHref(i));
  return (
    <PushedPage back="Training" meta={`${items.length} total`} title="Archive" lead="Finished programs and every diagnostic Anakin has run. Anakin reads these before writing the next block." loading={q.isLoading && !items.length}>
      {pending.length ? <Row name="Suggestions" sub="Changes Anakin proposed, waiting on you" value={String(pending.length)} arrow onPress={() => router.push({ pathname: '/(v2)/p/[key]', params: { key: 'suggestions' } } as any)} /> : null}
      {programs.length ? <Eyebrow style={{ marginTop: pending.length ? 24 : 0 }}>Programs</Eyebrow> : null}
      <View style={{ marginTop: 10 }}>{programs.map((i) => <ArchiveRow key={i.id} item={i} onPress={open} />)}</View>
      {diags.length ? <Eyebrow style={{ marginTop: programs.length ? 28 : 0 }}>Diagnostics</Eyebrow> : null}
      <View style={{ marginTop: 10 }}>{diags.map((i) => <ArchiveRow key={i.id} item={i} onPress={open} />)}</View>
      {!items.length && !q.isLoading ? <Text style={T.bodyMuted}>Nothing yet.</Text> : null}
    </PushedPage>
  );
}

// ─── Fuel ────────────────────────────────────────────────────────────────────

function SystemsPage() {
  const router = useRouter();
  const np = useNpDay();
  const systems: any[] = [...(np.data?.systems ?? [])].sort((a, b) => a.score - b.score);
  const worst = systems[0];
  return (
    <PushedPage back="Fuel" meta={np.data?.profileScore != null ? `Profile ${np.data.profileScore}` : null} title="Body systems" lead="How well today's food covers the nutrients behind each system. The profile is capped by the weakest one — a low system can't hide behind four good ones." loading={np.isLoading}
      visual={systems.length ? <Radar axes={systems.map((s) => ({ t: s.name.split(' ')[0], v: String(s.score), r: Math.max(0.05, (s.score - 40) / 60), hot: s.status !== 'ok' }))} band={[(80 - 40) / 60, 1]} size={330} /> : null}>
      {systems.map((s, i) => <Row key={s.id} name={s.name} sub={s.status !== 'ok' ? `Below band · ${(s.chips ?? []).slice(0, 2).join(', ')}` : (s.chips ?? []).slice(0, 3).join(', ')} value={String(s.score)} bigValue emphasis={s === worst} valueStyle={s.status === 'ok' ? { color: v2.color.muted, fontFamily: v2.font.regular } : undefined} last={i === systems.length - 1}
        onPress={() => router.push({ pathname: '/(v2)/p/[key]', params: { key: `sys:${s.id}` } } as any)} />)}
    </PushedPage>
  );
}

function SystemPage({ id }: { id: string }) {
  const router = useRouter();
  const shell = useShellOptional();
  const q = useNpEffect(id);
  const d = q.data;
  // Unknown (nothing logged estimated it) sinks to the bottom and reads "not tracked", never 0%.
  const drivers = [...(d?.drivers ?? [])].sort((a: any, b: any) => (a.unknown ? 1 : 0) - (b.unknown ? 1 : 0) || a.pct - b.pct);
  const lever = drivers.find((x: any) => !x.unknown);
  return (
    <PushedPage back="Body systems" meta={d ? `7-day` : null} eyebrow={d?.name} title={d ? `${d.score}` : 'System'} hero={d ? { value: String(d.score), unit: d.status === 'ok' ? 'in band' : 'below band' } : null} lead={d?.summary ?? null} loading={q.isLoading} error={q.error ? 'Couldn\'t read this system.' : null} onRetry={() => void q.refetch()}
      proposed={d && d.status !== 'ok' && lever ? { text: `${lever.label} is the lever — ${lever.pct}% of target.` } : null}
      cta={d && d.status !== 'ok' ? { label: 'Ask Anakin for tonight', onPress: () => { shell?.ask(`What should I eat tonight to bring up ${d.name.toLowerCase()}?`); router.replace('/(v2)' as any); } } : null}>
      {drivers.map((dr: any, i) => <Row key={dr.key} name={dr.label} value={dr.unknown ? 'Not tracked' : `${dr.pct}%`} sub={dr.unknown ? 'Not in what you logged — left out of the score' : undefined} emphasis={!dr.unknown && dr.pct < 100} muted={dr.unknown || dr.pct >= 100} last={i === drivers.length - 1}
        below={dr.unknown ? undefined : <CoverageBar pct={dr.pct} covered={dr.pct >= 100} width={300} />}
        onPress={dr.tracked ? () => router.push({ pathname: '/(v2)/p/[key]', params: { key: `mic:${dr.key}` } } as any) : undefined} />)}
      {d?.watchFor ? <Text style={[T.caption, { marginTop: 18 }]}>{d.watchFor}</Text> : null}
      <Text style={[T.caption, { marginTop: 14 }]}>Sorted by gap. Covered nutrients sink to the bottom and fade.</Text>
    </PushedPage>
  );
}

/** Fuel → Micronutrients: every vitamin and mineral today, or just the gaps (Oct 2026). */
function MicrosPage() {
  const router = useRouter();
  const q = useMicrosDay();
  const [gapsOnly, setGapsOnly] = React.useState(false);
  const d = q.data;
  const fmt = (v: number) => (v >= 100 ? Math.round(v).toLocaleString() : String(v));
  const groups = (d?.groups ?? []).map((g) => ({ ...g, rows: gapsOnly ? g.rows.filter((r) => !r.ceiling && r.pct < 100) : g.rows })).filter((g) => g.rows.length);
  const gapCount = (d?.groups ?? []).flatMap((g) => g.rows).filter((r) => !r.ceiling && r.pct < 100).length;
  const lead = !d ? null
    : !d.mealsLogged ? 'Nothing logged today yet — every vitamin and mineral shows here as you log.'
    : d.overUl.length ? `Over the safe upper limit today: ${d.overUl.map((r) => r.label).join(', ')}. ${gapCount ? `${gapCount} under target.` : ''}`
    : gapCount ? `${gapCount} under target today${d.supplements.length ? `, supplements counted` : ''}.` : 'Every tracked vitamin and mineral is at target today.';
  return (
    <PushedPage back="Fuel" meta={d?.mealsLogged ? `${d.mealsLogged} logged today` : null} title="Micronutrients" lead={lead} loading={q.isLoading}
      error={q.error ? 'Couldn\'t read today\'s micronutrients.' : null} onRetry={() => void q.refetch()}>
      <View style={{ flexDirection: 'row', gap: 20, marginBottom: 8 }}>
        {([false, true] as const).map((g) => (
          <Text key={String(g)} onPress={() => setGapsOnly(g)} suppressHighlighting accessibilityRole="button" accessibilityState={{ selected: gapsOnly === g }}
            style={[T.caption, { fontFamily: v2.font.semibold, fontSize: 14, color: gapsOnly === g ? v2.color.ink : v2.color.muted, borderBottomWidth: gapsOnly === g ? 1.5 : 0, borderBottomColor: v2.color.ink, paddingBottom: 2 }]}>
            {g ? `Gaps only${gapCount ? ` · ${gapCount}` : ''}` : 'All'}
          </Text>
        ))}
      </View>
      {groups.map((g) => (
        <View key={g.title} style={{ marginTop: 18 }}>
          <Eyebrow>{g.title === 'Limits' ? 'Keep under' : g.title}</Eyebrow>
          <View style={{ marginTop: 8 }}>
            {g.rows.map((r, i) => {
              const supp = r.fromSupplements > 0 ? ` · ${fmt(r.fromSupplements)} from supplements` : '';
              const top = r.sources[0] ? ` · most from ${r.sources[0].name.length > 28 ? `${r.sources[0].name.slice(0, 27)}…` : r.sources[0].name}` : '';
              const warn = r.overUl ? `Over the ${fmt(r.ul!)} ${r.unit} upper limit${r.ulNote ? ` (${r.ulNote})` : ''}` : null;
              return (
                <Row key={r.key} name={r.label} value={`${r.pct}%`} bigValue emphasis={!r.ceiling && r.pct < 100} last={i === g.rows.length - 1}
                  sub={warn ?? `${fmt(r.amount)} of ${fmt(r.target)} ${r.unit}${supp}${top}`}
                  valueStyle={r.overUl ? { color: v2.color.crimson } : undefined}
                  below={<CoverageBar pct={Math.min(r.pct, 150)} covered={r.ceiling ? r.pct <= 100 : r.pct >= 100} width={300} />}
                  onPress={r.hasDetail ? () => router.push({ pathname: '/(v2)/p/[key]', params: { key: `mic:${r.key}` } } as any) : undefined} />
              );
            })}
          </View>
        </View>
      ))}
      {d?.supplements.length ? <Text style={[T.caption, { marginTop: 22 }]}>Supplements today: {d.supplements.join(' · ')}</Text> : null}
    </PushedPage>
  );
}

function NutrientPage({ nkey }: { nkey: string }) {
  const router = useRouter();
  const shell = useShellOptional();
  const q = useNpNutrient(nkey);
  const d = q.data;
  const days = (d as any)?.days ?? (d as any)?.daily ?? null;
  const labels = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  return (
    <PushedPage back="Micronutrients" meta="7 days" eyebrow={d?.label} title={d?.label ?? 'Nutrient'} hero={d ? { value: d.current, unit: `of ${d.target}${d.unit ? ` ${d.unit}` : ''}` } : null} lead={d?.why ?? null} loading={q.isLoading} error={q.error ? 'Couldn\'t read this nutrient.' : null} onRetry={() => void q.refetch()}
      visual={Array.isArray(days) && days.length ? <WeekBars values={days.map((x: any) => Number(x.amount ?? x.value ?? 0))} max={Math.max(...days.map((x: any) => Number(x.amount ?? x.value ?? 0)), 1)} labels={days.map((x: any, i: number) => x.label ?? labels[i % 7])} todayIndex={days.length - 1} /> : null}
      proposed={d?.recommendation ? { text: d.recommendation } : null}
      cta={d?.recommendation ? { label: 'Add to meals', onPress: () => { shell?.ask(`Help me add this to my meals: ${d.recommendation}`); router.replace('/(v2)' as any); } } : null}>
      {d?.sources?.length ? <Eyebrow>Where yours came from</Eyebrow> : null}
      <View style={{ marginTop: 10 }}>
        {(d?.sources ?? []).map((s, i) => <Row key={i} name={s.food} value={s.amount} last={i === (d?.sources?.length ?? 0) - 1} />)}
      </View>
      {d?.chain?.length ? <Eyebrow style={{ marginTop: 28 }}>Why it matters</Eyebrow> : null}
      <View style={{ marginTop: 10 }}>
        {(d?.chain ?? []).map((c, i) => <Row key={i} name={c.title} sub={c.body} last={i === (d?.chain?.length ?? 0) - 1} />)}
      </View>
      {d?.watchFor ? <Text style={[T.caption, { marginTop: 18 }]}>{d.watchFor}</Text> : null}
    </PushedPage>
  );
}

// ─── You ─────────────────────────────────────────────────────────────────────

function RatiosPage() {
  const router = useRouter();
  const shell = useShellOptional();
  const s = useStrength();
  const ratios: any[] = s.data?.athleteModel?.ratios ?? [];
  const insights: any[] = s.data?.athleteModel?.insights ?? [];
  const first = ratios.find((r) => r.status === 'high' || r.status === 'low');
  const fix = insights.find((i) => i.kind === 'imbalance' || i.kind === 'stagnation');
  return (
    <PushedPage back="Strength profile" meta="Updated today" title={`${ratios.filter((r) => r.status === 'high' || r.status === 'low').length} of ${ratios.filter((r) => r.status !== 'no-data').length} ratios are out of band.`} lead={first ? first.note : 'Bands are where balanced lifters land. Outside a band is a lead, not a verdict.'} loading={s.isLoading}
      proposed={fix?.ctaHint ? { text: fix.ctaHint } : null}
      cta={fix?.ctaHint ? { label: 'Add to plan', onPress: () => { shell?.ask(`${fix.ctaHint} — can you put that in my program?`); router.replace('/(v2)' as any); } } : null}>
      {ratios.map((r, i) => <Row key={r.id} name={r.name} sub={r.status === 'no-data' ? r.note : `${r.band[0].toFixed(2)}–${r.band[1].toFixed(2)}${r.status !== 'in-band' ? ` · ${r.status}` : ''}`} value={r.value != null ? r.value.toFixed(2) : '—'} emphasis={r.status === 'high' || r.status === 'low'} last={i === ratios.length - 1}
        below={r.value != null ? <RatioBand lo={r.band[0]} hi={r.band[1]} value={r.value} width={300} /> : undefined} />)}
      <Text style={[T.caption, { marginTop: 14 }]}>Grey band — the range for your goal and bodyweight.</Text>
    </PushedPage>
  );
}

function BodyPage() {
  const { user } = useAuth();
  const { fromKg, unit } = useUnits();
  const bw = useBodyWeight();
  const logs: any[] = bw.data?.logs ?? [];
  const latest = logs[logs.length - 1];
  const kg = latest?.weightKg ?? (user as any)?.weightKg ?? null;
  const router = useRouter();
  const shell = useShellOptional();
  return (
    <PushedPage back="You" title="Body" lead={kg ? `${fromKg(kg)} ${unit}${logs.length > 6 ? ', logged regularly' : ''}. Anakin uses this for protein and strength ratios.` : 'Log a weight and Anakin can set protein and read your ratios.'}
      cta={{ label: 'Log today\'s weight', onPress: () => { shell?.ask('Log my weight: '); router.replace('/(v2)' as any); } }}>
      <Row name="Weight" sub={latest?.date ? `Logged ${fmtDay(latest.date)}` : undefined} value={kg ? `${fromKg(kg)} ${unit}` : '—'} />
      <Row name="Height" value={(user as any)?.heightCm ? `${(user as any).heightCm} cm` : '—'} />
      <Row name="Training age" value={(user as any)?.trainingAge ?? '—'} />
      <Row name="History" sub={(user as any)?.constraintsText || 'Nothing noted'} last />
    </PushedPage>
  );
}

function StreakPage() {
  const q = useStreak();
  const d = q.data;
  return (
    <PushedPage back="You" title={d ? `${d.currentStreak} days` : 'Streak'} lead="Every day you logged food or trained. Anakin reads consistency before it reads intensity." loading={q.isLoading}>
      <Row name="Longest" value={d ? `${d.longest} days` : '—'} />
      <Row name="This week" value={d ? `${d.thisWeek} of 7` : '—'} />
      <Row name="Active days" value={d ? `${d.activeDays}` : '—'} last />
    </PushedPage>
  );
}

function MemoryPage() {
  const q = useMemory();
  const notes = q.data?.notes ?? [];
  const profile = q.data?.profile ?? [];
  const total = notes.length + profile.length;
  return (
    <PushedPage back="You" meta={q.data ? `${total} noted` : null} title="What Anakin knows" lead={'What you told him in onboarding, and what he\'s kept from your chats. Say "forget that" in chat to remove a note.'}
      loading={q.isLoading} error={q.error ? 'Couldn\'t load what Anakin knows.' : null} onRetry={() => void q.refetch()}>
      {profile.length ? <Eyebrow>From onboarding</Eyebrow> : null}
      {profile.map((f, i) => <Row key={`p${i}`} name={f.label} sub={f.value} last={i === profile.length - 1} />)}
      {notes.length ? <Eyebrow style={{ marginTop: profile.length ? 24 : 0 }}>From your chats</Eyebrow> : null}
      {notes.map((n, i) => <Row key={`n${i}`} name={n} last={i === notes.length - 1} />)}
      {!total && q.data ? <Text style={T.bodyMuted}>Nothing noted yet. It fills in as you talk.</Text> : null}
    </PushedPage>
  );
}

function BillingPage() {
  const { user } = useAuth();
  const router = useRouter();
  const pro = user?.tier === 'pro' || user?.tier === 'enterprise';
  const [busy, setBusy] = React.useState(false);
  // Only Stripe (web) subscribers get a link (the portal); App Store / Google
  // Play subscribers get plain text — store policy, no external billing links.
  const [stripe, setStripe] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    if (pro) void isStripeSubscriber().then((v) => { if (live) setStripe(v); });
    return () => { live = false; };
  }, [pro]);
  const portal = async () => {
    setBusy(true);
    try { await manageSubscription(); } finally { setBusy(false); }
  };
  return (
    <PushedPage back="You" title={pro ? 'Pro' : 'Free'} lead={pro ? 'Anakin, unlimited.' : 'Diagnosis is free. Pro is the coach that runs the plan with you.'}
      cta={pro ? (stripe ? { label: 'Manage subscription', onPress: () => void portal(), loading: busy } : null) : { label: 'See Pro', onPress: () => router.push({ pathname: '/(v2)/paywall', params: { gate: '1' } } as any) }}>
      <Row name="Plan" value={pro ? 'Pro' : 'Free'} />
      <Row name="Payment" sub={!pro ? 'No subscription' : stripe ? 'Billed by card' : STORE_MANAGE_TEXT} last />
    </PushedPage>
  );
}

function PrefsPage() {
  const { unit, toggleUnit } = useUnits();
  const { logout, getFeatures } = useAuth();
  const router = useRouter();
  // The export needs a short-lived signed link; the bare URL has no auth in a browser.
  const exportData = async () => {
    try { const r: any = await apiFetch('/auth/export-link'); if (r?.url) await WebBrowser.openBrowserAsync(r.url); }
    catch (e: any) { Alert.alert('Couldn’t start the export', e?.message ?? 'Try again.'); }
  };
  return (
    <PushedPage back="You" title="Preferences">
      <Row name="Units" value={unit} onPress={() => toggleUnit()} />
      <Row name="Profile" sub="What Anakin plans around" onPress={() => router.push({ pathname: '/(v2)/p/[key]', params: { key: 'profile' } } as any)} />
      <Row name="Notifications" sub="Only when Anakin needs you" onPress={() => router.push({ pathname: '/(v2)/p/[key]', params: { key: 'notifications' } } as any)} />
      {getFeatures().proactive ? <Row name="Check-ins" sub="How often Anakin writes first, quiet hours, muted topics" onPress={() => router.push({ pathname: '/(v2)/p/[key]', params: { key: 'checkins' } } as any)} /> : null}
      {getFeatures().proactive ? <Row name="Who runs your program?" sub="A coach means Anakin suggests, never edits" onPress={() => router.push({ pathname: '/(v2)/p/[key]', params: { key: 'programowner' } } as any)} /> : null}
      <Row name="Plan and usage" onPress={() => router.push({ pathname: '/(v2)/p/[key]', params: { key: 'plan' } } as any)} />
      <Row name="Export my data" sub="A link that works for 10 minutes" onPress={() => void exportData()} />
      <Row name="Sign out" onPress={() => Alert.alert('Sign out?', '', [{ text: 'Cancel', style: 'cancel' }, { text: 'Sign out', style: 'destructive', onPress: () => void logout() }])} last />
      <Text style={[T.eyebrow, { marginTop: 32, marginBottom: 8 }]}>What Anakin can use</Text>
      <ConsentRows />
    </PushedPage>
  );
}

// ─── Feed ────────────────────────────────────────────────────────────────────

function GroupsPage() {
  return <PushedPage back="Feed" title="Groups"><GroupsList /></PushedPage>;
}

function PersonPage({ id, params }: { id: string; params: Record<string, string> }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const follow = async () => { setBusy(true); try { await socialApi.sendFriendRequest(id); Alert.alert('Request sent'); } catch (e: any) { Alert.alert('Couldn\'t send', e?.message ?? ''); } setBusy(false); };
  return (
    <PushedPage back="Feed" title={params.name || 'Person'} meta={params.goal || null} lead={params.did ? `Latest — ${params.did}${params.whenAt ? `, ${params.whenAt} ago` : ''}` : null}
      cta={id ? { label: 'Follow', onPress: () => void follow(), loading: busy } : null}
      foot={id ? [
        { label: 'Full profile', onPress: () => router.push({ pathname: '/social/profile', params: { userId: id } } as any) },
        // Guideline 1.2: report or block, reachable from every profile.
        { label: 'Report or block', onPress: () => userSafetyMenu({ userId: id, name: params.name, onBlockChange: (b) => { if (b && router.canGoBack()) router.back(); } }) },
      ] : undefined}>
      {params.did ? <Row name="Latest" sub={params.did} value={params.whenAt} last /> : null}
    </PushedPage>
  );
}

// ─── helpers ─────────────────────────────────────────────────────────────────

function safeJson(s: string): any { try { return JSON.parse(s); } catch { return {}; } }
function fmtMonth(d?: string): string { if (!d) return '?'; const x = new Date(d); return Number.isNaN(x.getTime()) ? String(d) : x.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }); }
function fmtDay(d?: string): string { if (!d) return ''; const x = new Date(d); return Number.isNaN(x.getTime()) ? String(d) : x.toLocaleDateString('en-US', { day: 'numeric', month: 'short' }); }
function liftName(k?: string): string { return String(k ?? 'Lift').split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' '); }
export { useQueryClient, qk, ReceiptList, TextAction };
