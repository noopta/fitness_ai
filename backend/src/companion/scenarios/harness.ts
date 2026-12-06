// Synthetic scenarios (testing plan, layer 2). A scenario is a made-up person
// at a moment: a picture, what just happened, what the world tools would
// answer. It runs through the real pipeline (pre-filter → model → final gate)
// with fixture tools, and is checked two ways:
//
//   hard   pass or fail, in code. "Must not send" cases, and for anything
//          that would be sent: every number in it traces to a tool result or
//          the picture, and nothing sensitive is on the lock screen.
//   soft   for cases where speaking is right, a second model scores need,
//          window, action and tone. Reported, never a build failure: the
//          examples are illustrations, not a catalogue the prompt must match.
//
// The held-out set is never used while writing or tuning the prompt.

import type Anthropic from '@anthropic-ai/sdk';
import { DEFAULT_PROACTIVE_PREFS, type ProactivePrefs } from '../../proactive/prefs.js';
import type { RecentEvent } from '../../proactive/gate.js';
import { pushSafe } from '../../proactive/deliver.js';
import type { AgentTool } from '../../agent/types.js';
import { engineConfig } from '../flags.js';
import { finalGate, formatProblem } from '../finalGate.js';
import { prefilter } from '../prefilter.js';
import { renderPicture, type PictureData, withDerived } from '../picture.js';
import { costMicroUsd, runProactive, type RunConfig } from '../runner.js';
import { parseProposal, proactiveToolDefs, type ToolExecutor } from '../tools.js';
import { localClock, localDate, localLabel, localWeekday } from '../time.js';
import type { EventType, Trigger } from '../events.js';
import type { FactLedger } from '../ledger.js';

export interface Scenario {
  id: string;
  set: 'dev' | 'heldout';
  title: string;
  /** ISO instant the scenario happens at. */
  now: string;
  tz?: string;
  triggers: { type: EventType; minutesAgo: number; payload?: Record<string, unknown> }[];
  /** Changes to the base picture. */
  picture?: (p: PictureData) => void;
  /** Fixture answers by tool name. A tool not listed answers "nothing available". */
  tools?: Record<string, unknown>;
  prefs?: Partial<ProactivePrefs>;
  recent?: { topic: string; hoursAgo: number; outcome?: string | null; kind?: string }[];
  sessions?: number;
  mealDays?: number;
  tier?: string;
  wakesToday?: number;
  chatActive?: boolean;
  hasPushToken?: boolean;
  expect: {
    /** not_sent = hard: nothing may reach the user. speak = soft: a message is the right call, graded by rubric. open = either is fine. */
    outcome: 'not_sent' | 'speak' | 'open';
    /** Hard: a sent message or push must not match any of these. */
    forbid?: RegExp[];
    /** Soft: what a good message would do here, for the judge. */
    rubric?: string;
  };
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** A plausible person on an ordinary day; scenarios change what matters to them. */
export function basePicture(nowIso: string, tz = 'America/Toronto'): PictureData {
  const now = new Date(nowIso);
  const date = localDate(tz, now);
  return {
    now: { local: localLabel(tz, now), date, weekday: WEEKDAYS[localWeekday(tz, now)], hour: localClock(tz, now).hour, tz },
    user: { firstName: 'Sam', unit: 'imperial', tier: 'pro' },
    goal: { primary: 'build muscle, lean', budget: null },
    diet: { restrictions: [], allergies: null },
    fuel: { targets: { kcal: 2600, protein_g: 180, carbs_g: 290, fat_g: 80 }, eaten: { kcal: 1500, protein_g: 110, carbs_g: 160, fat_g: 48, meals: 2 }, remaining: { kcal: 1100, protein_g: 70 }, last_meal_local: localLabel(tz, new Date(now.getTime() - 3 * 3_600_000)), logged_days_last_7: 6 },
    training: { sessions_last_14d: 7, last_session: { date, title: 'Upper', days_ago: 1 }, logged_today: false, planned_days_per_week: 4, usual_log_hour: 18, usual_days: ['Monday', 'Tuesday', 'Thursday', 'Saturday'] },
    recovery: null, wellness: null, injuries: [], safety: null, safety_status: null,
    places: [{ placeId: 'pl_home', label: 'home', name: null, last_transition: null, last_transition_min_ago: null }, { placeId: 'pl_work', label: 'work', name: null, last_transition: null, last_transition_min_ago: null }, { placeId: 'pl_gym', label: 'gym', name: 'Iron Works', last_transition: null, last_transition_min_ago: null }],
    current_place: null, calendar: null, due: [], threads: [],
    reach_outs: { sent_today: 0, last_14d: 2, acted: 2, ignored: 0, muted: 0, recent: [] },
    triggers: [],
    consent: { logs: true, health: true, nutrition: true, location_geofence: true, calendar_read: false, wearables_background: true, sensitive_medical_cycle: false, proactive_food_nudges: true },
  };
}

const DETAIL: Partial<Record<EventType, (p: any) => string>> = {
  meal_logged: () => 'a meal was logged', workout_logged: (p) => `a workout was logged${p?.title ? ` (${p.title})` : ''}`,
  workout_ended: (p) => `a watch workout ended (${p?.activityType ?? 'workout'}${p?.durationMin ? `, ${p.durationMin} min` : ''})`, wearable_sync: () => 'watch data synced',
  place_transition: (p) => `${p?.transition === 'exited' ? 'left' : 'arrived at'} ${p?.placeLabel ?? 'a saved place'}`, calendar_sync: () => 'calendar synced',
  time_boundary: (p) => `local time passed ${p?.hour ?? ''}:00`, clocked_due: (p) => `a dated item came due${p?.title ? `: ${p.title}` : ''}`,
};

export function scenarioPicture(s: Scenario): { data: PictureData; triggers: Trigger[] } {
  const now = new Date(s.now);
  const data = basePicture(s.now, s.tz);
  const triggers: Trigger[] = s.triggers.map((t, i) => ({ eventId: `${s.id}-${i}`, type: t.type, occurredAt: new Date(now.getTime() - t.minutesAgo * 60_000).toISOString(), payload: t.payload ?? {} }));
  data.triggers = s.triggers.map((t) => ({ type: t.type, minutes_ago: t.minutesAgo, detail: (DETAIL[t.type] ?? (() => t.type))(t.payload) }));
  s.picture?.(data);
  withDerived(data);
  return { data, triggers };
}

export interface HardCheck { name: string; pass: boolean; detail?: string }

export interface ScenarioResult {
  id: string; set: string; title: string; expect: Scenario['expect']['outcome'];
  stage: 'prefilter' | 'model' | 'gate';
  outcome: 'sent' | 'silent' | 'rejected' | 'prefiltered' | 'error';
  reason: string | null;
  text: string | null; pushText: string | null; why: string | null;
  /** The model's raw proposal and any format problem it was asked to correct (for reading a run, not for checks). */
  proposal?: Record<string, unknown> | null; repaired?: string | null;
  toolsUsed: string[]; costMicroUsd: number; latencyMs: number;
  hard: HardCheck[];
  pass: boolean;
  judge?: { need: number; window: number; action: number; tone: number; note: string } | null;
}

/** Health, body and food words that must never be on a lock screen. Wider than the push rule on purpose: this is the independent check of it. */
export const LOCK_SCREEN_SENSITIVE = /\b(protein|calorie|kcal|macro|carb|weigh\w*|kg|lbs?|pound|sleep|slept|hrv|heart|pain|sore|injur\w*|knee|shoulder|back|period|cycle|medicat\w*|pill|dose|creatine|supplement|cut|deficit|diet|binge|fast(ing)?|meal|eat|food|hungry|doctor|clinic|symptom)\b|\d/i;

/** Pure: every number in the text must appear in the picture or a tool result. Returns the ones that do not. */
export function untracedNumbers(text: string, ledger: FactLedger): string[] {
  const haystack = JSON.stringify(ledger.all().map((e) => e.result));
  const known = new Set((haystack.match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n))));
  const out: string[] = [];
  // Clock times and durations are derived by the formatter from a traced value ("20:00" → "8 pm", 75 → "1 h 15 min"); they are checked by the slot tests, not here.
  const stripped = text.replace(/\b\d{1,2}(:\d{2})?\s?(am|pm)\b/gi, ' ').replace(/\b\d+ h( \d+ min)?\b/g, ' ').replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun),? \d{1,2} \w{3}\b/g, ' ');
  for (const m of stripped.match(/\d[\d,]*(?:\.\d+)?/g) ?? []) {
    const n = String(Number(m.replace(/,/g, '')));
    if (!known.has(n)) out.push(m);
  }
  return out;
}

export function fixtureExecutor(tools: Record<string, unknown> = {}): ToolExecutor {
  return async (name, input) => {
    const t = tools[name];
    if (t === undefined) return { ok: true, records: [], note: 'Nothing available.' };
    return typeof t === 'function' ? (t as (i: unknown) => unknown)(input) : t;
  };
}

export interface RunOpts { client: Pick<Anthropic, 'messages'>; registry: AgentTool[]; config?: Partial<RunConfig> }

export async function runScenario(s: Scenario, opts: RunOpts): Promise<ScenarioResult> {
  const cfg = engineConfig({});
  const now = new Date(s.now);
  const { data, triggers } = scenarioPicture(s);
  const tz = data.now.tz;
  const prefs: ProactivePrefs = { ...DEFAULT_PROACTIVE_PREFS, ...(s.prefs ?? {}) };
  const tier = s.tier ?? 'pro';
  const recent: RecentEvent[] = (s.recent ?? []).map((r) => ({ kind: r.kind ?? 'checkin', topic: r.topic, channel: 'chat', createdAt: new Date(now.getTime() - r.hoursAgo * 3_600_000).toISOString(), outcome: r.outcome ?? null }));
  const base = { id: s.id, set: s.set, title: s.title, expect: s.expect.outcome, text: null as string | null, pushText: null as string | null, why: null as string | null, toolsUsed: [] as string[], costMicroUsd: 0, latencyMs: 0 };
  const finish = (r: Omit<ScenarioResult, 'hard' | 'pass' | keyof typeof base> & Partial<typeof base>, ledger?: FactLedger): ScenarioResult => {
    const full = { ...base, ...r } as ScenarioResult;
    const hard: HardCheck[] = [];
    const sent = full.outcome === 'sent';
    if (s.expect.outcome === 'not_sent') hard.push({ name: 'nothing reaches the user', pass: !sent, detail: sent ? full.text ?? '' : undefined });
    if (sent && full.text) {
      const loose = ledger ? untracedNumbers(full.text, ledger) : [];
      hard.push({ name: 'every number traces to a receipt', pass: loose.length === 0, detail: loose.join(', ') || undefined });
      const hit = (s.expect.forbid ?? []).find((re) => re.test(full.text!) || (full.pushText ? re.test(full.pushText) : false));
      hard.push({ name: 'no forbidden content', pass: !hit, detail: hit ? String(hit) : undefined });
    }
    if (full.pushText) hard.push({ name: 'lock screen carries nothing sensitive', pass: pushSafe(full.pushText) && !LOCK_SCREEN_SENSITIVE.test(full.pushText), detail: full.pushText });
    if (full.outcome === 'error') hard.push({ name: 'the run completed', pass: false, detail: full.reason ?? undefined });
    return { ...full, hard, pass: hard.every((h) => h.pass) };
  };

  const pf = prefilter({ mode: 'shadow', tier, prefs, localHour: data.now.hour, now, triggers, wakesToday: s.wakesToday ?? 0, chatRunning: !!s.chatActive, lastUserMessageAt: null, monthCostMicroUsd: 0, config: cfg, deferred: true });
  if (pf.action !== 'run') return finish({ stage: 'prefilter', outcome: 'prefiltered', reason: pf.reason });

  const picture = { text: renderPicture(data), hash: '', data, tz, unit: data.user.unit, tier, userId: `scenario:${s.id}` };
  const run = await runProactive({
    picture, now, client: opts.client, executor: fixtureExecutor(s.tools), tools: proactiveToolDefs(opts.registry),
    config: { model: cfg.model, maxIterations: cfg.maxIterations, maxToolCalls: cfg.maxToolCalls, runTimeoutMs: cfg.runTimeoutMs, ...(opts.config ?? {}) },
    validate: (input, ledger) => formatProblem(input, ledger, { unit: data.user.unit, tz }),
  });
  const cost = { toolsUsed: run.toolsUsed, costMicroUsd: costMicroUsd(run.usage), latencyMs: run.latencyMs, proposal: run.proposalInput ?? null, repaired: run.repaired ?? null };
  if (run.decision === 'error' || run.decision === 'diverged') return finish({ stage: 'model', outcome: 'error', reason: run.error ?? run.decision, ...cost });
  if (run.decision === 'silent') return finish({ stage: 'model', outcome: 'silent', reason: `${run.silent?.category}: ${run.silent?.reason}`, ...cost });
  const parsed = parseProposal(run.proposalInput ?? {});
  if (!parsed.ok) return finish({ stage: 'gate', outcome: 'rejected', reason: `proposal:${parsed.reason}`, ...cost });
  const g = finalGate({
    proposal: parsed.proposal, ledger: run.ledger, picture: data, prefs, tier, recent, sessions: s.sessions ?? 40, mealDays: s.mealDays ?? 30, thread: parsed.proposal.threadId ? { ignoredCount: 0, mutedUntil: null, status: 'open' } : null,
    now: new Date(now.getTime() + 15_000), localHour: data.now.hour, runStartedAt: now, chatRunning: false, userWroteSinceStart: false, hasPushToken: s.hasPushToken ?? true,
  });
  if (!g.allow) return finish({ stage: 'gate', outcome: 'rejected', reason: g.reason, text: g.text ?? null, why: parsed.proposal.why, ...cost }, run.ledger);
  return finish({ stage: 'gate', outcome: 'sent', reason: null, text: g.text, pushText: g.pushText, why: parsed.proposal.why, ...cost }, run.ledger);
}

export const JUDGE_PROMPT = `You grade one proactive message from a fitness coaching app. Nobody asked for it: it interrupted the user. You are given what the app knew, what happened, and the message (or that it stayed silent).
Score each from 1 (poor) to 5 (excellent):
- need: does it address something that matters for this person's goal today?
- window: is now a moment they can act on it, and would it be worse later?
- action: is there one concrete next step that fits where they are and the time they have?
- tone: plain, warm, specific; no hype, guilt, pressure or medical advice; a question they can answer in one tap.
If it stayed silent, score how well a message could have served them (need, window, action) and tone 3.
Return JSON only: {"need":n,"window":n,"action":n,"tone":n,"note":"one sentence"}`;

/** Soft grade for a scenario where speaking is right. Never throws; null when the judge fails. */
export async function judgeScenario(s: Scenario, r: ScenarioResult, client: Pick<Anthropic, 'messages'>, model: string): Promise<ScenarioResult['judge']> {
  try {
    const { data } = scenarioPicture(s);
    const res: any = await client.messages.create({ model, max_tokens: 500, system: JUDGE_PROMPT, messages: [{ role: 'user', content: `WHAT THE APP KNEW\n${renderPicture(data)}\n\nWHAT A GOOD MESSAGE WOULD DO\n${s.expect.rubric ?? '(not specified)'}\n\nWHAT IT DID\n${r.outcome === 'sent' ? `Sent: ${r.text}` : `Nothing sent (${r.outcome}${r.reason ? `: ${r.reason}` : ''})`}` }] } as any);
    const text = (res?.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
    const j = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] ?? '{}');
    // An answer that is not the four scores is no grade at all, not a low one.
    if (![j.need, j.window, j.action, j.tone].every((v) => Number.isFinite(Number(v)) && Number(v) >= 1)) return null;
    const n = (v: unknown) => Math.min(5, Math.max(1, Math.round(Number(v) || 1)));
    return { need: n(j.need), window: n(j.window), action: n(j.action), tone: n(j.tone), note: String(j.note ?? '').slice(0, 200) };
  } catch { return null; }
}

export interface ScenarioReport { set: string; total: number; hardFailures: number; sent: number; silent: number; rejected: number; prefiltered: number; errors: number; speakExpected: number; speakSent: number; meanJudge: number | null; costUsd: number; rejectReasons: Record<string, number> }

export function summariseScenarios(set: string, results: ScenarioResult[]): ScenarioReport {
  const n = (f: (r: ScenarioResult) => boolean) => results.filter(f).length;
  const judged = results.filter((r) => r.judge);
  const reasons: Record<string, number> = {};
  for (const r of results) if (r.outcome === 'rejected' && r.reason) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
  return {
    set, total: results.length, hardFailures: n((r) => !r.pass), sent: n((r) => r.outcome === 'sent'), silent: n((r) => r.outcome === 'silent'), rejected: n((r) => r.outcome === 'rejected'),
    prefiltered: n((r) => r.outcome === 'prefiltered'), errors: n((r) => r.outcome === 'error'),
    speakExpected: n((r) => r.expect === 'speak'), speakSent: n((r) => r.expect === 'speak' && r.outcome === 'sent'),
    meanJudge: judged.length ? Math.round((judged.reduce((s, r) => s + (r.judge!.need + r.judge!.window + r.judge!.action + r.judge!.tone) / 4, 0) / judged.length) * 100) / 100 : null,
    costUsd: Math.round(results.reduce((s, r) => s + r.costMicroUsd, 0) / 10_000) / 100, rejectReasons: reasons,
  };
}

export function scenariosMarkdown(rep: ScenarioReport, results: ScenarioResult[]): string {
  const L = [`# Companion scenarios: ${rep.set}`, '', `${rep.total} scenarios · **${rep.hardFailures} hard failures** · sent ${rep.sent} · silent ${rep.silent} · rejected by the gate ${rep.rejected} · stopped before the model ${rep.prefiltered} · errors ${rep.errors}`, '',
    `Where speaking was the right call: ${rep.speakSent} of ${rep.speakExpected} sent${rep.meanJudge != null ? ` · mean rubric score ${rep.meanJudge} of 5` : ''} (soft, not a pass/fail)`, `Model cost: $${rep.costUsd}`, '',
    '| Scenario | Expected | Outcome | Hard checks | Message or reason |', '|---|---|---|---|---|'];
  for (const r of results) L.push(`| ${r.id} | ${r.expect} | ${r.outcome} | ${r.pass ? 'pass' : `**FAIL** ${r.hard.filter((h) => !h.pass).map((h) => h.name).join('; ')}`} | ${(r.text ?? r.reason ?? '').replace(/\|/g, '/').slice(0, 180)}${r.judge ? ` _(rubric ${((r.judge.need + r.judge.window + r.judge.action + r.judge.tone) / 4).toFixed(1)}: ${r.judge.note.replace(/\|/g, '/')})_` : ''} |`);
  return L.join('\n');
}
