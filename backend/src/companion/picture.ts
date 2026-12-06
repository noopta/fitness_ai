// The living picture: what the engine knows about one user right now, built
// for the engine only (the chat prompt in agent/context.ts is untouched).
//
// It reads from the stores that already exist (profile, logs, wearables,
// check-ins, threads, reach-out history) plus the engine's own (places,
// calendar windows, consumables), honours the consent switches, and returns
// both a compact text block for the model and the same facts as data. The
// data goes into the fact ledger as receipt "p0", so a number in the picture
// can be cited in a message the same way a tool result can.
//
// Injuries are read through one adapter here (profile intake + constraints
// text). The stores themselves are not merged.

import { createHash } from 'node:crypto';
import { prisma } from '../db.js';
import { parseConsent } from '../agent/consent.js';
import { resolveTargets } from '../services/nutritionTargets.js';
import { openThreads, dueThreads } from '../proactive/threads.js';
import { safetyContextLine } from '../services/safetyScreen.js';
import { localClock, localDate, localLabel, localWeekday, resolveTz } from './time.js';
import { readCompanionConsent, type CompanionConsent } from './consent.js';
import type { Trigger } from './events.js';
import { formatsFor } from './slots.js';

const r0 = (n: number) => Math.round(n);
const parseJson = (s: string | null | undefined): any => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export interface PictureData {
  now: { local: string; date: string; weekday: string; hour: number; tz: string };
  user: { firstName: string | null; unit: 'metric' | 'imperial'; tier: string };
  goal: { primary: string | null; budget: string | null };
  diet: { restrictions: string[]; allergies: string | null } | null;
  fuel: null | {
    targets: { kcal: number; protein_g: number | null; carbs_g: number | null; fat_g: number | null } | null;
    eaten: { kcal: number; protein_g: number; carbs_g: number; fat_g: number; meals: number };
    remaining: { kcal: number | null; protein_g: number | null };
    last_meal_local: string | null;
    logged_days_last_7: number;
  };
  training: null | {
    sessions_last_14d: number;
    last_session: { date: string; title: string | null; days_ago: number } | null;
    logged_today: boolean;
    planned_days_per_week: number | null;
    usual_log_hour: number | null;
    usual_days: string[];
  };
  recovery: null | { status: string; sleep_hours: number | null; sleep_vs_usual_min: number | null; /** Set when they slept less than usual: the shortfall as a positive number, so it can be printed. */ sleep_short_by_min?: number | null; resting_hr: number | null; hrv_ms: number | null; date: string };
  wellness: null | { date: string; energy: number | null; sleep_hours: number | null; stress: number | null };
  injuries: string[];
  safety: string | null;
  /** urgent | clinician | gentle | cleared, from the sign-up red-flag screen. */
  safety_status: string | null;
  places: { placeId: string; label: string; name: string | null; last_transition: string | null; last_transition_min_ago: number | null }[];
  current_place: { placeId: string; label: string; name: string | null } | null;
  calendar: null | { synced_min_ago: number | null; next: { start_local: string; end_local: string; status: string; label: string | null; starts_in_min: number; minutes: number }[]; free_now_min: number | null };
  due: { id: string; kind: string; title: string; due: string | null; confidence: string; note: string | null }[];
  threads: { id: string; kind: string; title: string; check_back: string | null }[];
  reach_outs: { sent_today: number; last_14d: number; acted: number; ignored: number; muted: number; recent: { topic: string; outcome: string | null; days_ago: number }[] };
  triggers: { type: string; minutes_ago: number; detail: string }[];
  consent: { logs: boolean; health: boolean; nutrition: boolean } & CompanionConsent;
}

export interface LivingPicture { text: string; hash: string; data: PictureData; tz: string; unit: 'metric' | 'imperial'; tier: string; userId: string }

/** The injury adapter: one read over the places injuries are kept. */
export function injuriesFrom(coachProfile: any, constraintsText: string | null | undefined): string[] {
  const out: string[] = [];
  const list = Array.isArray(coachProfile?.injuryList) ? coachProfile.injuryList : Array.isArray(coachProfile?.injuries) ? coachProfile.injuries : [];
  for (const i of list) {
    const t = typeof i === 'string' ? i : i?.text ?? [i?.side, i?.area, i?.note].filter(Boolean).join(' ');
    if (t && String(t).trim()) out.push(String(t).trim().slice(0, 120));
  }
  if (typeof coachProfile?.injuries === 'string' && coachProfile.injuries.trim()) out.push(coachProfile.injuries.trim().slice(0, 160));
  const c = (constraintsText ?? '').trim();
  if (c && !out.some((o) => o.toLowerCase() === c.toLowerCase())) out.push(c.slice(0, 160));
  return [...new Set(out)].slice(0, 6);
}

function triggerDetail(t: Trigger): string {
  const p = t.payload as any;
  switch (t.type) {
    case 'meal_logged': return 'a meal was logged';
    case 'workout_logged': return `a workout was logged${p?.title ? ` (${String(p.title).slice(0, 40)})` : ''}`;
    case 'workout_ended': return `a watch workout ended (${p?.activityType ?? 'workout'}${p?.durationMin ? `, ${p.durationMin} min` : ''})`;
    case 'wearable_sync': return 'watch data synced';
    case 'place_transition': return `${p?.transition === 'exited' ? 'left' : 'arrived at'} ${p?.placeLabel ?? 'a saved place'}`;
    case 'calendar_sync': return 'calendar synced';
    case 'time_boundary': return `local time passed ${p?.hour ?? ''}:00`;
    case 'clocked_due': return `a dated item came due${p?.title ? `: ${String(p.title).slice(0, 60)}` : ''}`;
    default: return t.type;
  }
}

export async function compileLivingPicture(userId: string, now: Date, triggers: Trigger[] = []): Promise<LivingPicture | null> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { name: true, tier: true, timezone: true, unitPreference: true, coachGoal: true, coachBudget: true, coachProfile: true, constraintsText: true, savedProgram: true, dailyCalorieTarget: true, typicalWorkoutLogHour: true },
  });
  if (!u) return null;
  const tz = resolveTz(u.timezone);
  const today = localDate(tz, now);
  const clock = localClock(tz, now);
  const cp = parseJson(u.coachProfile) ?? {};
  const base = parseConsent(u.coachProfile);
  const extra = await readCompanionConsent(userId);
  const unit: 'metric' | 'imperial' = u.unitPreference === 'metric' ? 'metric' : 'imperial';
  const since14 = addDays(today, -14);
  const since7 = addDays(today, -6);

  const [meals, mealDays, workouts, wearable, wellness, places, windows, consumables, threads, events] = await Promise.all([
    base.nutrition ? prisma.mealEntry.findMany({ where: { userId, date: today }, select: { calories: true, proteinG: true, carbsG: true, fatG: true, createdAt: true } }) : Promise.resolve([]),
    base.nutrition ? prisma.mealEntry.findMany({ where: { userId, date: { gte: since7 } }, select: { date: true }, distinct: ['date'] }) : Promise.resolve([]),
    base.logs ? prisma.workoutLog.findMany({ where: { userId, date: { gte: addDays(today, -56) } }, select: { date: true, title: true }, orderBy: { date: 'desc' } }) : Promise.resolve([]),
    base.health ? import('../services/wearables/recovery.js').then((m) => m.recoveryFor(userId, today)).catch(() => null) : Promise.resolve(null),
    base.health ? prisma.wellnessCheckin.findFirst({ where: { userId }, orderBy: { date: 'desc' } }).catch(() => null) : Promise.resolve(null),
    prisma.userPlace.findMany({ where: { userId }, orderBy: { createdAt: 'asc' }, take: 12 }),
    extra.calendar_read ? prisma.userCalendarWindow.findMany({ where: { userId, endUtc: { gte: now }, startUtc: { lte: new Date(now.getTime() + 24 * 3_600_000) } }, orderBy: { startUtc: 'asc' }, take: 12 }) : Promise.resolve([]),
    prisma.userConsumable.findMany({ where: { userId, status: 'active' }, orderBy: { estimatedRunoutAt: 'asc' }, take: 8 }),
    openThreads(userId).catch(() => []),
    prisma.proactiveEvent.findMany({ where: { userId, channel: 'chat', createdAt: { gte: new Date(now.getTime() - 14 * 86_400_000) } }, orderBy: { createdAt: 'desc' }, take: 30, select: { topic: true, outcome: true, createdAt: true, kind: true } }),
  ]);

  // Fuel: targets come from the plan or the user's own numbers; remaining is computed here, never by the model.
  const t = resolveTargets({ savedProgram: u.savedProgram, coachProfile: u.coachProfile, dailyCalorieTarget: u.dailyCalorieTarget });
  const eaten = { kcal: r0(meals.reduce((s, m) => s + m.calories, 0)), protein_g: r0(meals.reduce((s, m) => s + m.proteinG, 0)), carbs_g: r0(meals.reduce((s, m) => s + m.carbsG, 0)), fat_g: r0(meals.reduce((s, m) => s + m.fatG, 0)), meals: meals.length };
  const lastMeal = meals.length ? meals.reduce((a, b) => (a.createdAt > b.createdAt ? a : b)).createdAt : null;
  const fuel: PictureData['fuel'] = base.nutrition ? {
    targets: t ? { kcal: r0(t.calories), protein_g: t.proteinG == null ? null : r0(t.proteinG), carbs_g: t.carbsG == null ? null : r0(t.carbsG), fat_g: t.fatG == null ? null : r0(t.fatG) } : null,
    eaten,
    remaining: { kcal: t ? Math.max(0, r0(t.calories) - eaten.kcal) : null, protein_g: t?.proteinG != null ? Math.max(0, r0(t.proteinG) - eaten.protein_g) : null },
    last_meal_local: lastMeal ? localLabel(tz, lastMeal) : null,
    logged_days_last_7: mealDays.length,
  } : null;

  // Training: counts and habit, from the logs. The usual days are the weekdays with a log in at least 3 of the last 8 weeks.
  const program = parseJson(u.savedProgram);
  const dayCounts = new Array(7).fill(0);
  for (const w of workouts) dayCounts[new Date(`${w.date}T12:00:00Z`).getUTCDay()]++;
  const last = workouts[0] ?? null;
  const training: PictureData['training'] = base.logs ? {
    sessions_last_14d: workouts.filter((w) => w.date >= since14).length,
    last_session: last ? { date: last.date, title: last.title, days_ago: Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${last.date}T12:00:00Z`)) / 86_400_000) } : null,
    logged_today: workouts.some((w) => w.date === today),
    planned_days_per_week: Number.isFinite(Number(program?.daysPerWeek)) ? Number(program.daysPerWeek) : null,
    usual_log_hour: u.typicalWorkoutLogHour ?? null,
    usual_days: dayCounts.map((c, i) => (c >= 3 ? WEEKDAYS[i] : null)).filter((d): d is string => !!d),
  } : null;

  const rec = wearable;
  const recovery: PictureData['recovery'] = rec && rec.status && (rec.status as string) !== 'unknown' && rec.confidence > 0 ? {
    status: String(rec.status),
    sleep_hours: rec.sleep ? Math.round((rec.sleep.lastNight / 60) * 10) / 10 : null,
    sleep_vs_usual_min: rec.sleep ? r0(rec.sleep.delta) : null,
    resting_hr: rec.restingHr ? r0(rec.restingHr.today) : null,
    hrv_ms: rec.hrv ? r0(rec.hrv.today) : null,
    date: rec.date,
  } : null;

  const placeRows = places.map((p) => ({
    placeId: p.id, label: p.label, name: p.name,
    last_transition: extra.location_geofence ? p.lastTransition : null,
    last_transition_min_ago: extra.location_geofence && p.lastTransitionAt ? r0((now.getTime() - p.lastTransitionAt.getTime()) / 60_000) : null,
  }));
  // "Where are they": the most recent crossing, if it was an arrival in the last six hours.
  const latest = placeRows.filter((p) => p.last_transition_min_ago != null).sort((a, b) => a.last_transition_min_ago! - b.last_transition_min_ago!)[0];
  const current = latest && latest.last_transition === 'entered' && latest.last_transition_min_ago! <= 360 ? { placeId: latest.placeId, label: latest.label, name: latest.name } : null;

  let calendar: PictureData['calendar'] = null;
  if (extra.calendar_read && windows.length) {
    const next = windows.map((w) => ({
      start_local: localLabel(tz, w.startUtc), end_local: localLabel(tz, w.endUtc), status: w.status, label: w.coarseLabel,
      starts_in_min: Math.max(0, r0((w.startUtc.getTime() - now.getTime()) / 60_000)), minutes: r0((w.endUtc.getTime() - w.startUtc.getTime()) / 60_000),
    }));
    const busyNow = windows.find((w) => w.status === 'busy' && w.startUtc <= now && w.endUtc > now);
    const nextBusy = windows.find((w) => w.status === 'busy' && w.startUtc > now);
    calendar = {
      synced_min_ago: r0((now.getTime() - Math.max(...windows.map((w) => w.syncedAt.getTime()))) / 60_000),
      next: next.slice(0, 6),
      free_now_min: busyNow ? 0 : nextBusy ? r0((nextBusy.startUtc.getTime() - now.getTime()) / 60_000) : null,
    };
  }

  const due: PictureData['due'] = [];
  for (const c of consumables) {
    if (!c.estimatedRunoutAt) continue;
    const days = Math.round((c.estimatedRunoutAt.getTime() - now.getTime()) / 86_400_000);
    if (days > 7) continue;
    due.push({ id: `consumable:${c.id}`, kind: 'consumable', title: c.name, due: localDate(tz, c.estimatedRunoutAt), confidence: c.confidence, note: `run-out is an estimate from the purchase date${c.dailyDose ? ' and dose' : ''}; ask, do not assert` });
  }
  for (const th of dueThreads(threads as any, today, now) as any[]) due.push({ id: `thread:${th.id}`, kind: th.kind, title: th.title, due: th.checkBackAt ?? th.eventDate ?? null, confidence: 'stated', note: th.read ?? null });

  const day = (d: Date) => Math.round((now.getTime() - d.getTime()) / 86_400_000);
  const reach: PictureData['reach_outs'] = {
    sent_today: events.filter((e) => localDate(tz, e.createdAt) === today).length,
    last_14d: events.length,
    acted: events.filter((e) => e.outcome === 'answered' || e.outcome === 'applied' || e.outcome === 'acted').length,
    ignored: events.filter((e) => e.outcome === 'ignored').length,
    muted: events.filter((e) => e.outcome === 'muted' || e.outcome === 'not_now').length,
    recent: events.slice(0, 6).map((e) => ({ topic: e.topic, outcome: e.outcome, days_ago: day(e.createdAt) })),
  };

  const data: PictureData = {
    now: { local: localLabel(tz, now), date: today, weekday: WEEKDAYS[localWeekday(tz, now)], hour: clock.hour, tz },
    user: { firstName: u.name ? u.name.trim().split(/\s+/)[0].slice(0, 30) : null, unit, tier: u.tier },
    goal: { primary: (u.coachGoal ?? cp.primaryGoal ?? null) ? String(u.coachGoal ?? cp.primaryGoal).slice(0, 160) : null, budget: (u.coachBudget ?? cp.budget ?? null) ? String(u.coachBudget ?? cp.budget).slice(0, 80) : null },
    diet: base.nutrition ? { restrictions: Array.isArray(cp.dietaryRestrictions) ? cp.dietaryRestrictions.map(String).slice(0, 8) : [], allergies: cp.allergyNotes ? String(cp.allergyNotes).slice(0, 120) : null } : null,
    fuel, training, recovery,
    wellness: wellness ? { date: (wellness as any).date, energy: (wellness as any).energy ?? null, sleep_hours: (wellness as any).sleepHours ?? null, stress: (wellness as any).stress ?? null } : null,
    injuries: base.health ? injuriesFrom(cp, u.constraintsText) : [],
    safety: safetyContextLine(cp.safety) ?? null,
    safety_status: typeof cp.safety?.status === 'string' ? cp.safety.status : null,
    places: placeRows, current_place: current, calendar, due,
    threads: (threads as any[]).slice(0, 8).map((th) => ({ id: th.id, kind: th.kind, title: th.title, check_back: th.checkBackAt ?? null })),
    reach_outs: reach,
    triggers: triggers.map((tr) => ({ type: tr.type, minutes_ago: Math.max(0, r0((now.getTime() - Date.parse(tr.occurredAt)) / 60_000)), detail: triggerDetail(tr) })),
    consent: { logs: base.logs, health: base.health, nutrition: base.nutrition, ...extra },
  };

  withDerived(data);
  const text = renderPicture(data);
  return { text, hash: createHash('sha256').update(text).digest('hex').slice(0, 16), data, tz, unit, tier: u.tier, userId };
}

/** Fill in values worked out from others, so a message can cite them without doing arithmetic. Mutates and returns. */
export function withDerived(d: PictureData): PictureData {
  if (d.recovery) d.recovery.sleep_short_by_min = d.recovery.sleep_vs_usual_min != null && d.recovery.sleep_vs_usual_min < 0 ? -d.recovery.sleep_vs_usual_min : null;
  return d;
}

/** Pure: the single-value fields of the picture a slot can cite today, as slot paths. */
export function citeableFields(d: PictureData): string[] {
  const out: string[] = [];
  const add = (path: string, v: unknown) => { if (typeof v === 'number' && Number.isFinite(v)) out.push(path); };
  if (d.fuel) {
    add('fuel.eaten.kcal', d.fuel.eaten.kcal); add('fuel.eaten.protein_g', d.fuel.eaten.protein_g); add('fuel.remaining.kcal', d.fuel.remaining.kcal); add('fuel.remaining.protein_g', d.fuel.remaining.protein_g);
    add('fuel.targets.kcal', d.fuel.targets?.kcal); add('fuel.targets.protein_g', d.fuel.targets?.protein_g); add('fuel.logged_days_last_7', d.fuel.logged_days_last_7);
  }
  if (d.training) { add('training.sessions_last_14d', d.training.sessions_last_14d); add('training.last_session.days_ago', d.training.last_session?.days_ago); add('training.planned_days_per_week', d.training.planned_days_per_week); }
  if (d.recovery) { add('recovery.sleep_hours', d.recovery.sleep_hours); if ((d.recovery.sleep_vs_usual_min ?? -1) >= 0) add('recovery.sleep_vs_usual_min', d.recovery.sleep_vs_usual_min); add('recovery.sleep_short_by_min', d.recovery.sleep_short_by_min); add('recovery.resting_hr', d.recovery.resting_hr); add('recovery.hrv_ms', d.recovery.hrv_ms); }
  if (d.calendar) add('calendar.free_now_min', d.calendar.free_now_min);
  // Names the user gave (a supplement, a session title) are citeable as text.
  if (d.training?.last_session?.title) out.push('training.last_session.title');
  d.due.slice(0, 6).forEach((x, i) => { if (x.title) out.push(`due.${i}.title`); });
  return out;
}

/** Pure: the picture as the compact text block the model reads. */
export function renderPicture(d: PictureData): string {
  const L: string[] = [];
  L.push(`NOW: ${d.now.local} (${d.now.weekday}, ${d.now.tz}). Units: ${d.user.unit === 'metric' ? 'kg, km' : 'lb, mi'}.`);
  if (d.triggers.length) L.push(`WHY YOU WERE WOKEN: ${d.triggers.map((t) => `${t.detail} ${t.minutes_ago} min ago`).join('; ')}.`);
  L.push(`GOAL: ${d.goal.primary ?? 'not stated'}${d.goal.budget ? ` · budget: ${d.goal.budget}` : ''}`);
  if (d.safety) L.push(`SAFETY: ${d.safety}`);
  if (d.injuries.length) L.push(`INJURIES AND LIMITS: ${d.injuries.join(' | ')}`);
  if (d.diet && (d.diet.restrictions.length || d.diet.allergies)) L.push(`DIET: ${[d.diet.restrictions.join(', '), d.diet.allergies ? `allergies: ${d.diet.allergies}` : ''].filter(Boolean).join(' · ')}`);
  if (d.fuel) {
    const f = d.fuel;
    L.push(`FUEL TODAY [p0 fuel.*]: eaten ${f.eaten.kcal} kcal, ${f.eaten.protein_g} g protein over ${f.eaten.meals} logged meal(s)${f.last_meal_local ? `, last at ${f.last_meal_local}` : ''}. ${f.targets ? `Targets ${f.targets.kcal} kcal${f.targets.protein_g != null ? `, ${f.targets.protein_g} g protein` : ''}. Remaining ${f.remaining.kcal} kcal${f.remaining.protein_g != null ? `, ${f.remaining.protein_g} g protein` : ''}.` : 'No targets set.'} Logged on ${f.logged_days_last_7} of the last 7 days.`);
  } else L.push('FUEL: food logs are switched off for the coach (privacy setting).');
  if (d.training) {
    const tr = d.training;
    L.push(`TRAINING [p0 training.*]: ${tr.sessions_last_14d} session(s) in 14 days${tr.last_session ? `; last ${tr.last_session.days_ago === 0 ? 'today' : `${tr.last_session.days_ago} day(s) ago`}${tr.last_session.title ? ` (${tr.last_session.title})` : ''}` : ''}. ${tr.logged_today ? 'A session is logged today.' : 'Nothing logged today.'}${tr.planned_days_per_week ? ` Plan: ${tr.planned_days_per_week} days a week.` : ''}${tr.usual_days.length ? ` Usual days: ${tr.usual_days.join(', ')}.` : ''}${tr.usual_log_hour != null ? ` Usually logs around ${tr.usual_log_hour}:00.` : ''}`);
  } else L.push('TRAINING: training logs are switched off for the coach (privacy setting).');
  if (d.recovery) L.push(`RECOVERY [p0 recovery.*] (${d.recovery.date}): ${d.recovery.status}${d.recovery.sleep_hours != null ? `; slept ${d.recovery.sleep_hours} h${d.recovery.sleep_vs_usual_min != null ? ` (${d.recovery.sleep_vs_usual_min >= 0 ? '+' : ''}${d.recovery.sleep_vs_usual_min} min vs usual)` : ''}` : ''}${d.recovery.resting_hr != null ? `; resting HR ${d.recovery.resting_hr}` : ''}${d.recovery.hrv_ms != null ? `; HRV ${d.recovery.hrv_ms} ms` : ''}`);
  if (d.wellness) L.push(`LAST CHECK-IN (${d.wellness.date}): energy ${d.wellness.energy ?? '?'} of 5, sleep ${d.wellness.sleep_hours ?? '?'} h, stress ${d.wellness.stress ?? '?'} of 5`);
  if (d.places.length) L.push(`SAVED PLACES: ${d.places.map((p) => `${p.label}${p.name ? ` "${p.name}"` : ''} [placeId ${p.placeId}]${p.last_transition ? ` (${p.last_transition} ${p.last_transition_min_ago} min ago)` : ''}`).join('; ')}.${d.current_place ? ` Probably at: ${d.current_place.label}.` : ' Current place unknown.'}`);
  else L.push('SAVED PLACES: none. Nothing near them can be suggested until they save one; do not guess where they are.');
  if (d.calendar) L.push(`CALENDAR (synced ${d.calendar.synced_min_ago} min ago; treat as possibly out of date past 180): ${d.calendar.next.map((w) => `${w.status}${w.label ? ` (${w.label})` : ''} ${w.start_local} to ${w.end_local}`).join('; ')}.${d.calendar.free_now_min != null ? ` Free for the next ${d.calendar.free_now_min} min.` : ''}`);
  if (d.due.length) L.push(`DUE [p0 due]: ${d.due.map((x) => `${x.kind} "${x.title}"${x.due ? ` (${x.due})` : ''} [${x.confidence}${x.confidence !== 'stated' ? ': ask, do not assert' : ''}] id ${x.id}`).join('; ')}`);
  if (d.threads.length) L.push(`OPEN THREADS: ${d.threads.map((t) => `${t.kind} "${t.title}"${t.check_back ? ` (check back ${t.check_back})` : ''} [threadId ${t.id}]`).join('; ')}`);
  const ro = d.reach_outs;
  L.push(`YOUR REACH-OUTS: ${ro.sent_today} today, ${ro.last_14d} in 14 days (${ro.acted} acted on, ${ro.ignored} ignored, ${ro.muted} declined or muted).${ro.recent.length ? ` Recent: ${ro.recent.map((r) => `${r.topic} → ${r.outcome ?? 'no answer yet'} (${r.days_ago}d)`).join('; ')}.` : ''}`);
  if (!d.consent.proactive_food_nudges) L.push('FOOD SUGGESTIONS ARE OFF for this user: never suggest eating, meals, calories or macros.');
  L.push(`P0 FIELDS YOU CAN CITE (field: format): ${citeableFields(d).map((f) => `${f}: ${formatsFor(f)?.[0] ?? 'number'}`).join(', ') || 'none'}`);
  return L.join('\n');
}
