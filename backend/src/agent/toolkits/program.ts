// Program + schedule (catalog PRG-01…16, SCH-01…06, WEL-03). Every program
// change is a PROPOSE: the card shows before → after and the user taps
// Apply. Ops snapshot what they replace so Undo restores it exactly.

import { registerToolkit } from '../registry.js';
import { defineOp } from '../ops.js';
import { callApi } from '../loopback.js';
import { tool, schema, str, numOr, prisma, parseJson } from './kit.js';
import { buildChoiceCard } from './intake.js';
import { getCurrentWeekSchedule, buildSwapProposal, applyProposedWeek, generateProgramForUser, saveProgramForUser, SwapProposalError } from '../../routes/coach.js';
import { buildPlanPatchProposal, issueRebuild, REBUILD_MARKER } from '../applyTools.js';
import { lastForExercises } from '../../adaptation/proposalService.js';
import { cacheDelete, cacheClearByPrefix } from '../../services/cacheService.js';
import { dayLabel, shiftDate, weight, plural } from '../cards/format.js';
import type { CardDraft, CardRow } from '../cards/types.js';
import type { ToolCtx } from '../types.js';
import { sessionMinutes } from '../../services/sessionMinutes.js';
import { rehabCard as rehabCardSync } from '../../services/rehab/program.js';
import { respreadSlots } from '../../services/weekRecovery.js';

function invalidateProgram(userId: string) {
  cacheDelete(`program:${userId}`);
  cacheClearByPrefix(`today:${userId}:`);
  cacheClearByPrefix(`schedule:${userId}:`);
  cacheClearByPrefix(`dashboard:${userId}:`);
  cacheDelete(`userctx:${userId}`);
  cacheClearByPrefix(`brief:${userId}:`);
}

async function loadProgram(userId: string): Promise<any | null> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { savedProgram: true } });
  return parseJson<any>(u?.savedProgram, null);
}
const exName = (e: any) => String(e?.exercise ?? e?.name ?? e?.exerciseName ?? 'Exercise');
const scheme = (e: any) => `${e?.sets ?? '—'} × ${e?.reps ?? '—'}`;

// ── Ops ──────────────────────────────────────────────────────────────────────
// Replace savedProgram without touching dailyCalorieTarget (a user-set
// calorie target must survive training edits) or the start date.
defineOp({
  name: 'program.replace',
  run: async (userId, args) => {
    const prev = await prisma.user.findUnique({ where: { id: userId }, select: { savedProgram: true } });
    if (!prev?.savedProgram) throw new Error('There’s no program to change yet.');
    const next = args.program as any;
    const cur = JSON.parse(prev.savedProgram);
    if (!next?.phases?.length) throw new Error('That program has no phases.');
    // An edit keeps the goal. A reworded goal string ("Strength" vs "Build
    // strength") used to refuse the whole edit; now the existing goal is kept
    // unless the change was explicitly a goal change.
    const program = cur.goal && next.goal !== cur.goal && !args.goalChange ? { ...next, goal: cur.goal } : next;
    await prisma.user.update({ where: { id: userId }, data: { savedProgram: JSON.stringify(program) } });
    if (args.clearFutureOverrides) {
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
      await prisma.scheduleOverride.deleteMany({ where: { userId, date: { gte: today } } }).catch(() => {});
    }
    invalidateProgram(userId);
    return { inverse: { op: 'program.set_raw', args: { savedProgram: prev.savedProgram } }, summary: String(args.summary ?? 'Program updated') };
  },
});
defineOp({
  name: 'program.set_raw',
  run: async (userId, args) => {
    await prisma.user.update({ where: { id: userId }, data: { savedProgram: String(args.savedProgram) } });
    invalidateProgram(userId);
    return { inverse: null, summary: 'Program restored' };
  },
});
// Make a new (or restored) program the active one: archives the current one,
// resets the start date. Undo puts the old program, start date and split back
// and removes the archive row this created.
defineOp({
  name: 'program.activate',
  run: async (userId, args) => {
    const prev = await prisma.user.findUnique({ where: { id: userId }, select: { savedProgram: true, programStartDate: true, splitLabel: true } });
    const before = new Date();
    await saveProgramForUser(userId, args.program);
    const archive = await prisma.completedProgram.findFirst({ where: { userId, createdAt: { gte: before } }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    invalidateProgram(userId);
    return {
      inverse: { op: 'program.restore_snapshot', args: { savedProgram: prev?.savedProgram ?? null, programStartDate: prev?.programStartDate?.toISOString() ?? null, splitLabel: prev?.splitLabel ?? null, archiveId: archive?.id ?? null } },
      summary: String(args.summary ?? 'New program started'),
    };
  },
});
// Freestyle from chat (Oct 2026): set the program aside — archived, never
// deleted — and log as you go. Undo brings the same program back.
defineOp({
  name: 'program.freestyle',
  run: async (userId) => {
    const { goFreestyle } = await import('../../adaptation/programMode.js');
    await goFreestyle(userId);
    invalidateProgram(userId);
    return { inverse: { op: 'program.unfreestyle', args: {} }, summary: 'Switched to freestyle — program set aside' };
  },
});
defineOp({
  name: 'program.unfreestyle',
  run: async (userId) => {
    const { restoreProgram } = await import('../../adaptation/programMode.js');
    await restoreProgram(userId);
    invalidateProgram(userId);
    return { inverse: null, summary: 'Program back' };
  },
});
defineOp({
  name: 'program.restore_snapshot',
  run: async (userId, args) => {
    await prisma.user.update({ where: { id: userId }, data: {
      savedProgram: (args.savedProgram as string | null) ?? null,
      programStartDate: args.programStartDate ? new Date(String(args.programStartDate)) : null,
      splitLabel: (args.splitLabel as string | null) ?? null,
    } });
    if (args.archiveId) await prisma.completedProgram.delete({ where: { id: String(args.archiveId) } }).catch(() => {});
    invalidateProgram(userId);
    return { inverse: null, summary: 'Previous program restored' };
  },
});
// Schedule overrides for specific dates (moves, skips, pauses, deloads,
// lighter days). Undo restores exactly what each date had before.
defineOp({
  name: 'schedule.set_days',
  run: async (userId, args) => {
    const days = args.days as { date: string; session: any | null }[];
    const dates = days.map((d) => d.date);
    const prior = await prisma.scheduleOverride.findMany({ where: { userId, date: { in: dates } } });
    const priorMap = new Map(prior.map((p) => [p.date, p]));
    await applyProposedWeek(userId, days.map((d) => ({ date: d.date, session: d.session })), String(args.reason ?? 'Changed in chat'));
    invalidateProgram(userId);
    return {
      inverse: { op: 'schedule.restore_days', args: { days: dates.map((date) => { const p = priorMap.get(date); return p ? { date, sessionJson: p.sessionJson, reason: p.reason } : { date, remove: true }; }) } },
      summary: String(args.summary ?? `Schedule · ${plural(days.length, 'day')} changed`),
    };
  },
});
defineOp({
  name: 'schedule.restore_days',
  run: async (userId, args) => {
    for (const d of args.days as any[]) {
      if (d.remove) await prisma.scheduleOverride.deleteMany({ where: { userId, date: d.date } });
      else await prisma.scheduleOverride.upsert({ where: { userId_date: { userId, date: d.date } }, create: { userId, date: d.date, sessionJson: d.sessionJson, reason: d.reason }, update: { sessionJson: d.sessionJson, reason: d.reason } });
    }
    invalidateProgram(userId);
    return { inverse: null, summary: 'Schedule restored' };
  },
});
defineOp({
  name: 'schedule.shift',
  run: async (userId, args) => {
    const days = Math.round(Number(args.days));
    await callApi(userId, 'POST', '/coach/apply-adjustment', { shiftDays: days });
    invalidateProgram(userId);
    return { inverse: { op: 'schedule.shift', args: { days: -days } }, summary: `Program ${days >= 0 ? 'pushed back' : 'brought forward'} ${plural(Math.abs(days), 'day')}` };
  },
});

// ── Program edit operations (small, checkable) ───────────────────────────────
type EditOp =
  | { type: 'set_scheme'; day: string; exercise: string; sets?: number | string; reps?: string; intensity?: string }
  | { type: 'add'; day: string; exercise: string; sets: number | string; reps: string; intensity?: string; after?: string }
  | { type: 'remove'; day: string; exercise: string }
  | { type: 'reorder'; day: string; order: string[] }
  | { type: 'focus'; day: string; focus: string }
  | { type: 'set_target'; day?: string; exercise: string; targetWeightKg: number }
  | { type: 'add_day'; day: string; focus?: string; exercises?: Array<{ exercise: string; sets?: number | string; reps?: string; intensity?: string }>; copyFrom?: string; after?: string }
  | { type: 'remove_day'; day: string }
  | { type: 'set_days_per_week'; daysPerWeek: number }
  | { type: 'set_training_weekdays'; weekdays: string[] };

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAY_MAP: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

function startDowEst(programStartDate: Date | null | undefined): number {
  const d = programStartDate ? new Date(programStartDate) : new Date();
  const ymd = d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  return new Date(`${ymd}T12:00:00Z`).getUTCDay();
}

/** Pure: convert user weekday names (e.g. ["Friday", "Saturday", "Sunday"]) into programStartDate-relative weekSlots (0..6). */
export function weekdaysToWeekSlots(weekdays: string[], programStartDate?: Date | null): { slots: number[]; labels: string[] } {
  const startDow = startDowEst(programStartDate);
  const seen = new Set<number>();
  const dows: number[] = [];
  for (const raw of weekdays) {
    const key = String(raw ?? '').trim().toLowerCase().replace(/[^a-z]/g, '');
    const dow = WEEKDAY_MAP[key];
    if (dow === undefined) throw new Error(`Unrecognized weekday "${raw}". Use Monday–Sunday.`);
    if (!seen.has(dow)) {
      seen.add(dow);
      dows.push(dow);
    }
  }
  if (!dows.length) throw new Error('Specify at least one weekday (e.g. Friday, Saturday, Sunday).');
  // Preserve chronological order within a standard Mon..Sun week (Mon=1..Sat=6, Sun=7)
  dows.sort((a, b) => ((a === 0 ? 7 : a) - (b === 0 ? 7 : b)));
  return {
    slots: dows.map((dow) => ((dow - startDow) % 7 + 7) % 7),
    labels: dows.map((dow) => WEEKDAY_NAMES[dow]),
  };
}

/** Pure: convert weekSlots (or default 0..count-1) back to human weekday labels (e.g. ["Mon", "Wed", "Fri"]). */
export function weekSlotsToWeekdays(weekSlots: unknown, programStartDate: Date | null | undefined, count: number): string[] {
  const startDow = startDowEst(programStartDate);
  const slots = Array.isArray(weekSlots) && weekSlots.length === count && weekSlots.every((x) => Number.isInteger(x) && (x as number) >= 0 && (x as number) < 7)
    ? (weekSlots as number[])
    : Array.from({ length: Math.min(7, count) }, (_, i) => i);
  return slots.map((s) => WEEKDAY_NAMES[(startDow + s) % 7]);
}

/** Pure: apply one or more { sourceDate, date } straight moves onto a week snapshot so batch swaps never collide. */
export function applyBatchMoves(
  weekDays: any[],
  moves: Array<{ sourceDate: string; date: string }>,
  opts: { today?: string; loggedDates?: Set<string> } = {},
): { proposedWeek: any[]; movedNames: string[]; summary: string; rationale: string } {
  if (!moves.length) throw new Error('Provide at least one move.');
  const today = opts.today ?? '';
  const logged = opts.loggedDates ?? new Set<string>();
  const working = weekDays.map((d) => ({ ...d, session: d.session ? { ...d.session } : null, locked: Boolean(d.isLogged || logged.has(d.date) || (today && d.date < today)) }));
  const byDate = new Map<string, any>(working.map((d) => [d.date, d]));
  const movedNames: string[] = [];

  for (const m of moves) {
    if (m.sourceDate === m.date) continue;
    const src = byDate.get(m.sourceDate);
    const dst = byDate.get(m.date);
    if (!src) throw new Error(`Source date ${m.sourceDate} is outside the current schedule window.`);
    if (!dst) throw new Error(`Target date ${m.date} is outside the current schedule window.`);
    if (src.locked) throw new Error(`${m.sourceDate} is already in the past or logged.`);
    if (dst.locked) throw new Error(`${m.date} is already in the past or logged.`);
    if (!src.session) throw new Error(`${m.sourceDate} has no workout to move.`);
    const moving = src.session;
    const displaced = dst.session;
    dst.session = moving;
    src.session = displaced ?? null;
    movedNames.push(`${moving.day ?? moving.name ?? 'Session'} → ${dayLabel(m.date)}`);
  }
  if (!movedNames.length) throw new Error('No sessions were moved.');
  return {
    proposedWeek: working,
    movedNames,
    summary: movedNames.length === 1 ? `Move ${movedNames[0]}` : `Move ${movedNames.length} sessions (${movedNames.join(', ')})`,
    rationale: `Updated ${plural(movedNames.length, 'session')} in one schedule change: ${movedNames.join('; ')}.`,
  };
}

function norm(s: string) { return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function findDay(phase: any, label: string): any | null {
  const days = phase?.trainingDays ?? [];
  const l = norm(label);
  return days.find((d: any) => norm(d.day ?? '') === l) ?? days.find((d: any) => norm(d.day ?? '').includes(l) || l.includes(norm(d.day ?? ''))) ?? days.find((d: any) => norm(d.focus ?? '').includes(l)) ?? null;
}
/**
 * The exercise an edit names on one day: the exact name, else the one
 * exercise whose name contains it (or is contained in it). Two or more such
 * candidates is ambiguous and matches nothing (Nov 2026: "Single arm tricep
 * pushdown" fell back to "Tricep Pushdown" on another day and overwrote it).
 */
function findEx(day: any, name: string, opts: { exactOnly?: boolean } = {}): number {
  const exs = day?.exercises ?? [];
  const n = norm(name);
  const i = exs.findIndex((e: any) => norm(exName(e)) === n);
  if (i >= 0 || opts.exactOnly) return i;
  const partial = exs.map((e: any, k: number) => (norm(exName(e)).includes(n) || n.includes(norm(exName(e))) ? k : -1)).filter((k: number) => k >= 0);
  return partial.length === 1 ? partial[0] : -1;
}

/** Pure: does any day of the phase have an exercise named exactly this? */
const hasExactSomewhere = (phase: any, name: string) => (phase?.trainingDays ?? []).some((d: any) => (d.exercises ?? []).some((e: any) => norm(exName(e)) === norm(name)));

const fmtKg = (kg: number) => String(Math.round(kg * 10) / 10);

/** Apply edit ops to the current phase (or all phases) of a program copy. Returns the copy and diff rows. */
export function applyProgramEdits(program: any, edits: EditOp[], opts: { phaseIndex: number; allPhases?: boolean; programStartDate?: Date | null }): { program: any; diff: { key: string; from?: string; to: string; removed?: boolean }[] } {
  const p = JSON.parse(JSON.stringify(program));
  const diff: { key: string; from?: string; to: string; removed?: boolean }[] = [];
  const phases = opts.allPhases ? p.phases.map((_: any, i: number) => i) : [Math.min(opts.phaseIndex, p.phases.length - 1)];
  for (const e of edits) {
    // Day-level edits (add / remove a training day, days per week, recurring weekdays) change
    // the week's shape: the schedule maps trainingDays[i] to weekSlots[i].
    if (e.type === 'set_training_weekdays') {
      const { slots, labels } = weekdaysToWeekSlots(e.weekdays, opts.programStartDate);
      const beforeLabels = weekSlotsToWeekdays(p.phases[phases[0]]?.weekSlots, opts.programStartDate, (p.phases[phases[0]]?.trainingDays ?? []).length);
      for (const pi of phases) {
        const phase = p.phases[pi];
        const days: any[] = phase.trainingDays ?? (phase.trainingDays = []);
        if (slots.length < days.length) {
          days.splice(slots.length);
        } else if (slots.length > days.length && days.length > 0) {
          const origLen = days.length;
          for (let i = origLen; i < slots.length; i++) {
            const src = days[(i - origLen) % origLen];
            const label = `${String(src.day ?? `Day ${i + 1}`).split(/[—–·]/)[0].trim()} (repeat)`;
            days.push({ ...JSON.parse(JSON.stringify(src)), day: days.some((d) => d.day === label) ? `${label} ${i + 1}` : label });
          }
        }
        phase.weekSlots = [...slots];
      }
      p.daysPerWeek = slots.length;
      diff.push({ key: 'Training days', from: beforeLabels.join(', ') || `${p.daysPerWeek} days`, to: labels.join(', ') });
      continue;
    }
    if (e.type === 'add_day' || e.type === 'remove_day' || e.type === 'set_days_per_week') {
      applyDayEdit(p, e, phases, diff);
      continue;
    }
    let touched = false;
    for (const pi of phases) {
      const phase = p.phases[pi];
      const day = 'day' in e && e.day ? findDay(phase, e.day) : null;
      if (e.type !== 'set_target' && !day) continue;
      const first = !touched;
      if (e.type === 'set_scheme') {
        const i = findEx(day, e.exercise); if (i < 0) continue;
        const ex = day.exercises[i]; const before = `${scheme(ex)}${ex.intensity ? ` · ${ex.intensity}` : ''}`;
        if (e.sets != null) ex.sets = e.sets; if (e.reps != null) ex.reps = String(e.reps); if (e.intensity) ex.intensity = e.intensity;
        if (first) diff.push({ key: `${exName(ex)} · ${day.day}`, from: before, to: `${scheme(ex)}${ex.intensity ? ` · ${ex.intensity}` : ''}` });
      } else if (e.type === 'add') {
        const ex = { exercise: e.exercise, sets: e.sets, reps: String(e.reps), intensity: e.intensity ?? 'RPE 7' };
        const at = e.after ? findEx(day, e.after) : -1;
        if (at >= 0) day.exercises.splice(at + 1, 0, ex); else day.exercises.push(ex);
        if (first) diff.push({ key: `+ ${e.exercise} · ${day.day}`, to: scheme(ex) });
      } else if (e.type === 'remove') {
        const i = findEx(day, e.exercise); if (i < 0) continue;
        if (day.exercises.length <= 1) throw new Error(`${day.day} needs at least one exercise.`);
        const [ex] = day.exercises.splice(i, 1);
        if (first) diff.push({ key: `− ${exName(ex)} · ${day.day}`, from: scheme(ex), to: 'Removed', removed: true });
      } else if (e.type === 'reorder') {
        const before = day.exercises.map(exName).join(', ');
        const ordered: any[] = [];
        for (const name of e.order) { const i = findEx({ exercises: day.exercises.filter((x: any) => !ordered.includes(x)) }, name); if (i >= 0) ordered.push(day.exercises.filter((x: any) => !ordered.includes(x))[i]); }
        day.exercises = [...ordered, ...day.exercises.filter((x: any) => !ordered.includes(x))];
        if (first) diff.push({ key: `Order · ${day.day}`, from: before, to: day.exercises.map(exName).join(', ') });
      } else if (e.type === 'focus') {
        const before = day.focus ?? '';
        day.focus = e.focus;
        if (first) diff.push({ key: `Focus · ${day.day}`, from: before, to: e.focus });
      } else if (e.type === 'set_target') {
        const targetDays = e.day ? [findDay(phase, e.day)].filter(Boolean) : phase.trainingDays;
        // Without a day the edit covers every day the lift is on — by its exact
        // name when it has one anywhere, so it never lands on a similarly named lift.
        const exactOnly = !e.day && hasExactSomewhere(phase, e.exercise);
        const hits = targetDays.map((d: any) => ({ d, i: findEx(d, e.exercise, { exactOnly }) })).filter((h: any) => h.i >= 0);
        for (const { d, i } of hits) {
          const ex = d.exercises[i];
          touched = true;
          const before = Number(ex.targetWeightKg) || 0;
          if (Math.abs(before - e.targetWeightKg) < 0.05) continue;
          // One row per exercise actually changed (by day when the lift is on several), so the card shows exactly what Apply saves.
          if (first) diff.push({ key: `${exName(ex)} target${hits.length > 1 ? ` · ${d.day}` : ''}`, from: before ? `${fmtKg(before)} kg` : 'None', to: `${fmtKg(e.targetWeightKg)} kg` });
          ex.targetWeightKg = e.targetWeightKg; ex.targetBasis = 'set in chat'; ex.targetSetAt = new Date().toISOString();
        }
        continue;
      }
      touched = true;
    }
    if (!touched) throw new Error(`Couldn’t find ${'exercise' in e ? `"${e.exercise}"` : ''}${'day' in e && e.day ? ` on "${e.day}"` : ''} in the program. Read the schedule for exact names.`);
  }
  return { program: p, diff };
}

const MIN_DAYS = 1;
const MAX_DAYS = 7;
const dayExerciseCount = (d: any) => (d?.exercises ?? []).length;

function syncDaysPerWeek(p: any, phases: number[]) {
  const n = p.phases[phases[0]]?.trainingDays?.length;
  if (n) p.daysPerWeek = n;
  // A spread week (weekSlots) stays spread when a day is added or removed.
  for (const pi of phases) respreadSlots(p.phases[pi]);
}

/** add_day / remove_day / set_days_per_week on the selected phases (mutates p). */
function applyDayEdit(p: any, e: Extract<EditOp, { type: 'add_day' | 'remove_day' | 'set_days_per_week' }>, phases: number[], diff: { key: string; from?: string; to: string; removed?: boolean }[]) {
  let first = true;
  for (const pi of phases) {
    const phase = p.phases[pi];
    const days: any[] = phase.trainingDays ?? (phase.trainingDays = []);
    if (e.type === 'add_day') {
      if (days.length >= MAX_DAYS) throw new Error(`There are already ${days.length} training days — remove one first.`);
      if (!str(e.day)) throw new Error('Name the new day (e.g. "Arms" or "Day 5 — Upper").');
      if (days.some((d) => norm(d.day ?? '') === norm(e.day))) throw new Error(`There’s already a day called "${e.day}".`);
      const source = e.copyFrom ? findDay(phase, e.copyFrom) : null;
      if (e.copyFrom && !source) throw new Error(`Couldn’t find "${e.copyFrom}" to copy. Read the schedule for exact day names.`);
      const exercises = (e.exercises ?? []).filter((x) => str(x?.exercise)).map((x) => ({ exercise: str(x.exercise), sets: x.sets ?? 3, reps: String(x.reps ?? '8-12'), intensity: x.intensity ?? 'RPE 7' }));
      const list = exercises.length ? exercises : source ? JSON.parse(JSON.stringify(source.exercises ?? [])) : [];
      if (!list.length) throw new Error('A new day needs exercises — list them, or copyFrom an existing day.');
      const day = { day: str(e.day), focus: e.focus ?? source?.focus ?? str(e.day), exercises: list };
      const at = e.after ? days.indexOf(findDay(phase, e.after)) : -1;
      if (at >= 0) days.splice(at + 1, 0, day); else days.push(day);
      if (first) diff.push({ key: `+ ${day.day}`, to: `${list.length} exercises${source ? ` · copy of ${source.day}` : ''}` });
    } else if (e.type === 'remove_day') {
      const day = findDay(phase, e.day);
      if (!day) throw new Error(`Couldn’t find "${e.day}" in the program. Read the schedule for exact day names.`);
      if (days.length <= MIN_DAYS) throw new Error('The program needs at least one training day.');
      days.splice(days.indexOf(day), 1);
      if (first) diff.push({ key: `− ${day.day}`, from: `${dayExerciseCount(day)} exercises`, to: 'Removed', removed: true });
    } else {
      const target = Math.round(Number(e.daysPerWeek));
      if (!Number.isFinite(target) || target < MIN_DAYS || target > MAX_DAYS) throw new Error(`Days per week must be ${MIN_DAYS}–${MAX_DAYS}.`);
      const before = days.length;
      if (target < before) {
        // Drop from the end of the week; the remaining days keep their order.
        const dropped = days.splice(target);
        if (first) diff.push({ key: 'Days per week', from: String(before), to: `${target} · drops ${dropped.map((d) => d.day).join(', ')}` });
      } else if (target > before) {
        if (!before) throw new Error('There are no days to build from — add a day with its exercises.');
        // Add days by repeating the existing ones in order (A/B rotation),
        // labelled so the user sees what was repeated. Specific new content
        // goes through add_day instead.
        const added: string[] = [];
        for (let i = before; i < target; i++) {
          const src = days[(i - before) % before];
          const label = `${String(src.day ?? `Day ${i + 1}`).split(/[—–·]/)[0].trim()} (repeat)`;
          days.push({ ...JSON.parse(JSON.stringify(src)), day: days.some((d) => d.day === label) ? `${label} ${i + 1}` : label });
          added.push(days[days.length - 1].day);
        }
        if (first) diff.push({ key: 'Days per week', from: String(before), to: `${target} · adds ${added.join(', ')}` });
      } else if (first) {
        diff.push({ key: 'Days per week', from: String(before), to: `${target} · unchanged` });
      }
    }
    first = false;
  }
  syncDaysPerWeek(p, phases);
}

async function currentPhaseIndex(userId: string, program: any): Promise<number> {
  const s = await getCurrentWeekSchedule(userId).catch(() => null) as any;
  const name = s?.phaseName;
  const i = (program?.phases ?? []).findIndex((ph: any) => ph.phaseName === name);
  return i >= 0 ? i : 0;
}

function weekTiles(weekDays: any[]) {
  return weekDays.map((d: any) => ({
    d: new Date(`${d.date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }),
    n: d.session ? String(d.session.name ?? d.session.day ?? d.session.focus ?? '').split(/[—–·/]/)[0].trim().split(/\s+/)[0] : undefined,
    s: (d.isLogged ? 'done' : d.isToday ? 'today' : d.session ? 'planned' : 'rest') as 'done' | 'today' | 'planned' | 'rest',
    date: d.date,
  }));
}

function sessionRows(exs: any[], loads: Map<string, number | null>, ctx: ToolCtx): CardRow[] {
  return exs.map((e) => {
    const kg = loads.get(exName(e).toLowerCase()) ?? null;
    return { key: exName(e), value: `${scheme(e)}${kg ? ` · ${weight(ctx.unit, kg, { unit: false })}` : ''}` };
  });
}
async function loadsFor(userId: string, names: string[]): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  try {
    const last = await lastForExercises(userId, names.slice(0, 20));
    for (const l of last) out.set(l.name.toLowerCase(), l.target?.targetWeightKg ?? l.exposures?.[0]?.top?.weightKg ?? null);
  } catch { /* loads are best-effort */ }
  return out;
}

// ── Rebuild inputs ───────────────────────────────────────────────────────────
type SplitId = 'ppl' | 'upper_lower' | 'full_body' | 'bro_split' | 'custom';
const SPLITS: Record<Exclude<SplitId, 'custom'>, { label: string; hint: string; match: RegExp }> = {
  ppl: { label: 'Push/Pull/Legs', hint: 'push days: chest, shoulders, triceps; pull days: back, biceps; leg days', match: /\bppl\b|push.?pull.?legs?/i },
  upper_lower: { label: 'Upper/Lower', hint: 'alternate upper-body and lower-body days', match: /upper.?lower|\bul\b/i },
  full_body: { label: 'Full body', hint: 'every session trains the whole body', match: /full.?body|total.?body|\bfb\b/i },
  bro_split: { label: 'Body-part split', hint: 'one or two muscle groups per day (chest, back, shoulders, arms, legs)', match: /bro.?split|body.?part/i },
};
const SPLIT_DAYS: Record<SplitId, number | null> = { ppl: 6, upper_lower: 4, full_body: 3, bro_split: 5, custom: null };

/** Free-text split → a known split (or the user's words). */
export function splitLabel(v: unknown): { id: SplitId; label: string; hint: string } | null {
  const s = str(v);
  if (!s) return null;
  const k = s.toLowerCase().replace(/[\s-]+/g, '_');
  for (const [id, sp] of Object.entries(SPLITS) as [Exclude<SplitId, 'custom'>, typeof SPLITS['ppl']][]) {
    if (k === id || sp.match.test(s)) return { id, label: sp.label, hint: sp.hint };
  }
  return { id: 'custom', label: s.slice(0, 60), hint: 'as the user described' };
}
const LEVELS = ['beginner', 'intermediate', 'advanced', 'elite'] as const;
export function levelOf(v: unknown): typeof LEVELS[number] | null {
  const s = str(v).toLowerCase();
  if (!s) return null;
  return LEVELS.find((l) => s.includes(l)) ?? (/novice|new/.test(s) ? 'beginner' : /intermed/.test(s) ? 'intermediate' : /advan|experienced/.test(s) ? 'advanced' : null);
}

export const PROGRAM_TOOLS = [
  tool({
    name: 'import_coach_program', kind: 'propose', core: true, fn: 'PRG-20',
    description: 'Also for a plan the user built WITH YOU in chat (a week of sessions you worked out together): write it out as text — each day, its exercises with sets × reps — pass it as text with coach "Built with Anakin", and the card makes it their program. Save a program the user got from THEIR OWN coach (S&C coach, trainer, team) exactly as written — never rewritten, never "improved". Use whenever they paste or describe a coach’s program/split ("here’s my S&C program", a pasted sheet): pass useMessage: true when it is in their latest message (don’t copy it), or text for one pasted earlier, plus coach if they named them. It shows a faithful preview card; they tap to make it their program (the current one is archived, Undo brings it back). Anything unreadable comes back as unclear — ask about those; don’t guess. Photos/screenshots of a program: tell them to use Training → Import a program. Never use propose_new_program for a coach’s plan.',
    input_schema: schema({ useMessage: { type: 'boolean' }, text: { type: 'string' }, coach: { type: 'string' } }),
    receipt: (i) => ({ verb: 'Reading', text: `${str(i.coach) ? `${str(i.coach)}’s` : 'Your coach’s'} program` }),
    refine: (r) => (r?.preview ? { verb: 'Read', text: `${r.name} · ${r.days} days a week` } : null),
    execute: async (input, userId) => {
      const { transcribeCoachProgram, toSavedProgram, previewLines } = await import('../../services/coachProgramImport.js');
      const { turnMessage } = await import('../turnMessage.js');
      const text = input.useMessage === true ? turnMessage(userId) : str(input.text);
      if (!text.trim()) throw new Error('Paste the program (or use Training → Import a program for photos).');
      const p = await transcribeCoachProgram({ text, coach: str(input.coach) || null });
      if (!p.phases.length) return { preview: null, unclear: p.unclear, note: 'Couldn’t find a program in that — ask them to paste it again or use Training → Import a program.' };
      // The source text travels with the program, so nothing the coach wrote can be lost.
      const program = { ...toSavedProgram(p), sourceText: text.slice(0, 20_000) };
      return {
        preview: previewLines(p), name: p.name, coach: p.coach, phases: p.phases.length, weeks: program.durationWeeks, days: program.daysPerWeek,
        exercises: p.phases.reduce((n, ph) => n + ph.trainingDays.reduce((m, d) => m + d.exercises.length, 0), 0),
        coachNotes: p.notes, unclear: p.unclear,
        howToAnswer: 'Say it’s transcribed exactly as their coach wrote it and is on the card to make it their program. If anything is unclear, ask about each in one short list. Don’t comment on or change the programming.',
        _program: program,
      };
    },
    card: (_i, r): CardDraft | null => (r?.preview ? {
      fn: 'PRG-20', pattern: 'proposal', rule: 'propose', meta: { label: `${r.coach ? `${r.coach}’s` : 'Coach’s'} program · ${r.days} days`, open: { page: 'training' } },
      rows: r.preview,
      ...(r.unclear?.length ? { why: `Unclear: ${r.unclear.slice(0, 3).join('; ').slice(0, 200)}` } : { note: `Transcribed exactly — ${r.exercises} exercises over ${r.weeks} week${r.weeks === 1 ? '' : 's'}. Progression suggestions stay out of it.` }),
      actions: [{ id: 'apply', label: 'Make it my program', kind: 'primary' }, { id: 'keep', label: 'Not now', kind: 'secondary' }],
      entity: 'program:import',
      undoLine: 'Undone — your previous program is back',
      pending: { actions: { apply: { op: 'program.activate', args: { program: r._program, summary: `Coach program · ${r.name}` }, line: 'Your coach’s program is live' }, keep: { kind: 'keep', line: 'Not imported' } } },
    } : null),
  }),
  tool({
    name: 'propose_rehab_program', kind: 'propose', fn: 'PRG-21',
    description: 'Build a rehab program the way an elite sports physiotherapist would prescribe it, for an injury or surgery their surgeon or physio has CLEARED them to start rehab for (only when this tool is available to them). Research first (query_research, search_web: systematic reviews, clinical practice guidelines, published accelerated protocols for that injury and stage). Pass: area, surgeryDate (YYYY-MM-DD) if surgical, clearedOn / clearedBy / clearedFor, program, limits (the protocol’s hard limits), criteria (objective tests to move to the next phase), sources (≥2: title, year, url). program is the prescription written out, STARTING AT THEIR CURRENT WEEK (no phases that are already over): phases keyed to weeks since surgery; each phase names its days (Monday…Sunday, or a "Daily" session for near-daily rehab, with times per day); every exercise has a dose — sets × reps or holds × seconds, load or effort (% of max effort, RPE, bodyweight, band), tempo where it matters — and a cue. No placeholders ("upper-body program", "balance work", "as tolerated"): write each exercise. The tool rejects vague programs and says what to fix.',
    input_schema: schema({
      area: { type: 'string' }, side: { type: 'string' }, surgeryDate: { type: 'string' }, clearedOn: { type: 'string' }, clearedBy: { type: 'string' }, clearedFor: { type: 'string' },
      program: { type: 'string' },
      limits: { type: 'array', items: { type: 'string' } }, criteria: { type: 'array', items: { type: 'string' } },
      sources: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, year: { type: 'string' }, url: { type: 'string' } }, required: ['title'] } },
    }, ['area', 'program', 'limits', 'criteria', 'sources']),
    receipt: (i) => ({ verb: 'Building', text: `Rehab program · ${str(i.area)}` }),
    refine: (r) => (r?.preview ? { verb: 'Built', text: `${r.preview.name} · ${r.preview.weeks} weeks` } : null),
    execute: async (input, userId) => {
      const { rehabOn } = await import('../../services/rehab/flag.js');
      if (!(await rehabOn(userId))) return { unavailable: true, note: 'Rehab programs aren’t on for this account yet. Build the rest of their training around the injury and send them to their physio for the rehab itself.' };
      const { rehabProblem, rehabMeta, postOpWeek, fromCurrentWeek, expandDaily, prescriptionProblem } = await import('../../services/rehab/program.js');
      const problem = rehabProblem(input as any);
      if (problem) return { error: problem };
      const { transcribeCoachProgram, toSavedProgram, previewLines } = await import('../../services/coachProgramImport.js');
      const meta = rehabMeta(input as any);
      const { todayIn } = await import('../cards/format.js');
      const { userTz } = await import('../cards/store.js');
      const week = postOpWeek(meta.surgeryDate, todayIn(await userTz(userId)));
      const p = await transcribeCoachProgram({ text: str(input.program), coach: 'Anakin · research-based rehab' });
      if (!p.phases.length) return { error: 'Couldn’t read a program in that — write it as phases, days and exercises with sets × reps.', unclear: p.unclear };
      // Opens on the phase they're in, "daily" is every day, and every entry is a dose — or it goes back to be rewritten.
      // The rehab helpers take loose phase/day shapes (index signatures); CoachPhase is a closed interface, same fields.
      type RehabPhases = Parameters<typeof prescriptionProblem>[0];
      p.phases = fromCurrentWeek(p.phases as unknown as RehabPhases, week).map((ph) => ({ ...ph, trainingDays: expandDaily(ph.trainingDays) })) as unknown as typeof p.phases;
      const notYet = prescriptionProblem(p.phases as unknown as RehabPhases, week);
      if (notYet) return { error: notYet, week };
      // Saved like a coach's program: faithful, and never auto-progressed (proposalService skips source 'coach').
      const program = { ...toSavedProgram(p, { goal: `${meta.area} rehab` }), rehab: meta, sourceText: str(input.program).slice(0, 20_000) };
      return {
        preview: { name: p.name, weeks: program.durationWeeks, days: program.daysPerWeek, rows: previewLines(p) },
        week, unclear: p.unclear,
        howToAnswer: 'Say in two sentences what the program does in this phase and when it moves on, that it’s built for them to review with their physio, and name the main sources. Include “This isn’t medical advice.”',
        _program: program, _meta: meta,
      };
    },
    card: (_i, r): CardDraft | null => {
      if (!r?.preview) return null;
      return rehabCardSync(r._meta, r.preview, r._program, r.week ?? null);
    },
  }),
  tool({
    name: 'read_program', kind: 'read', core: true, fn: 'PRG-01',
    description: 'Read the user’s saved training program: goal, phases (name, weeks, rationale), current training weekdays, each training day with its exercises (sets, reps, intensity), and where they are in it. Pass detail: "full" only if you need complete exercise coaching notes.',
    input_schema: schema({
      phase: { type: 'number', description: 'Phase number to focus on (1-based). Omit for the current phase.' },
      detail: { type: 'string', enum: ['summary', 'full'], description: 'Default "summary" keeps payloads compact; use "full" only when full coaching notes are needed.' },
    }),
    receipt: () => ({ verb: 'Read', text: 'Program' }),
    execute: async (input, userId) => {
      const u = await prisma.user.findUnique({ where: { id: userId }, select: { savedProgram: true, programStartDate: true } });
      const program = parseJson<any>(u?.savedProgram, null);
      if (!program) return { empty: true };
      const sched: any = await getCurrentWeekSchedule(userId).catch(() => null);
      const cur = await currentPhaseIndex(userId, program);
      const focus = numOr(input.phase) != null ? Math.max(0, Math.min(program.phases.length - 1, numOr(input.phase)! - 1)) : cur;
      const full = input.detail === 'full';
      return {
        goal: program.goal, durationWeeks: program.durationWeeks, weekNumber: sched?.weekNumber ?? null, currentPhase: cur + 1,
        phases: program.phases.map((ph: any, i: number) => ({
          number: i + 1,
          name: ph.phaseName,
          weeks: ph.durationWeeks,
          weeksLabel: ph.weeksLabel,
          ...(full || i === focus ? { rationale: typeof ph.rationale === 'string' && !full ? ph.rationale.slice(0, 180) : ph.rationale } : {}),
          ...(i === focus ? {
            trainingWeekdays: weekSlotsToWeekdays(ph.weekSlots, u?.programStartDate, (ph.trainingDays ?? []).length),
            trainingDays: ph.trainingDays?.map((d: any) => ({
              day: d.day,
              focus: d.focus,
              exercises: (d.exercises ?? []).map((e: any) => ({
                exercise: exName(e),
                sets: e.sets,
                reps: e.reps,
                intensity: e.intensity,
                ...(full && e.notes ? { notes: e.notes } : e.notes ? { notes: String(e.notes).slice(0, 90) } : {}),
              })),
            })),
          } : {}),
        })),
        focusPhase: focus + 1,
      };
    },
    card: (_i, r) => {
      if (r.empty) return { fn: 'PRG-01', pattern: 'glance', rule: 'show', meta: { label: 'Program' }, empty: 'You don’t have a program yet.', actions: [{ id: 'build', label: 'Build one', kind: 'primary', client: { action: 'send_message', args: { text: 'Build me a program.' } } }] };
      const total = r.durationWeeks ?? r.phases.reduce((n: number, p: any) => n + (p.weeks ?? 0), 0);
      const focus = r.phases[r.focusPhase - 1];
      if (focus?.trainingDays && r.focusPhase !== r.currentPhase) {
        return { fn: 'PRG-02', pattern: 'glance', rule: 'show', meta: { label: `Phase ${r.focusPhase} · ${focus.name}`, open: { page: 'phase', params: { i: String(r.focusPhase - 1) } } }, rows: focus.trainingDays.map((d: any) => ({ key: d.day, value: `${d.exercises.length} exercises`, sub: d.focus })) };
      }
      return {
        fn: 'PRG-01', pattern: 'glance', rule: 'show', meta: { label: r.goal ? `Program · ${String(r.goal).slice(0, 40)}` : 'Program', open: { page: 'training' } },
        hero: r.weekNumber ? { value: `Week ${r.weekNumber}`, unit: total ? `of ${total}` : undefined } : undefined,
        bars: { v: r.phases.map((p: any) => p.weeks ?? 1), labels: r.phases.map((p: any) => p.name), hi: r.currentPhase - 1 },
        rows: r.phases.map((p: any) => ({ key: `${p.number}. ${p.name}`, value: p.weeksLabel ?? `${p.weeks} wk`, mark: p.number === r.currentPhase ? 'chg' as const : undefined })),
      };
    },
  }),
  tool({
    name: 'read_schedule_week', kind: 'read', core: true, fn: 'SCH-01',
    description: "Read this week's resolved schedule (swaps and skips applied): each day's date, label, planned session (name, focus, exercises) or rest, whether it's today or already logged, plus week number and phase. Use for today, this week, tomorrow, or before moving/swapping anything.",
    input_schema: schema({}),
    receipt: () => ({ verb: 'Read', text: 'This week' }),
    execute: async (_i, userId) => getCurrentWeekSchedule(userId),
    card: (_i, r) => {
      if (!r?.weekDays?.length) return { fn: 'SCH-01', pattern: 'glance', rule: 'show', meta: { label: 'This week' }, empty: 'No program yet, so nothing is scheduled.' };
      return { fn: 'SCH-01', pattern: 'glance', rule: 'show', meta: { label: `This week${r.weekNumber ? ` · week ${r.weekNumber}` : ''}`, open: { page: 'training' } }, tiles: weekTiles(r.weekDays),
        pending: { actions: {} } };
    },
  }),
  tool({
    name: 'read_today', kind: 'read', core: true, fn: 'SCH-04',
    description: 'Today’s session with the loads to use (from progression targets or last time), or rest-day guidance if it’s a rest day. Use for "what am I doing today", "what weight for squats today".',
    input_schema: schema({}),
    receipt: () => ({ verb: 'Read', text: 'Today' }),
    execute: async (_i, userId) => {
      const t: any = await callApi(userId, 'GET', '/coach/today');
      const session = t?.session ?? t?.todaySession ?? null;
      const exs: any[] = session?.exercises ?? t?.exercises ?? [];
      const loads = await loadsFor(userId, exs.map(exName));
      return { restDay: !exs.length, minutes: sessionMinutes(session ?? { exercises: exs }), name: session?.name ?? t?.dayName ?? null, focus: session?.focus ?? t?.dayFocus ?? null, exercises: exs.map((e) => ({ exercise: exName(e), sets: e.sets, reps: e.reps, intensity: e.intensity, loadKg: loads.get(exName(e).toLowerCase()) ?? null })), tips: t?.tips ?? t?.coachingTips ?? null, phaseName: t?.phaseName ?? null, weekNumber: t?.weekNumber ?? null };
    },
    card: (_i, r, ctx) => {
      if (r.restDay) return { fn: 'SCH-05', pattern: 'glance', rule: 'show', meta: { label: 'Rest day' }, rows: (Array.isArray(r.tips) ? r.tips.slice(0, 3) : ['A 20–30 minute walk', '10 minutes of mobility for your hips and upper back', 'Hit your protein target — recovery happens today']).map((t: any) => ({ key: typeof t === 'string' ? t : t.text ?? String(t) })) };
      const minutes = r.minutes ?? sessionMinutes({ exercises: r.exercises });
      const loads = new Map<string, number | null>(r.exercises.map((e: any) => [e.exercise.toLowerCase(), e.loadKg]));
      return {
        fn: 'SCH-04', pattern: 'glance', rule: 'show', meta: { label: `Today · ${String(r.name ?? 'Session').split(/[—–·/]/)[0].trim()} · ${minutes} min`, open: { page: 'session' } },
        rows: sessionRows(r.exercises, loads, ctx), ...(r.focus ? { why: r.focus } : {}),
        actions: [
          { id: 'begin', label: 'Begin', kind: 'primary', client: { action: 'start_session' } },
          { id: 'move', label: 'Move it', kind: 'secondary', client: { action: 'send_message', args: { text: 'I can’t train today. Move today’s session.' } } },
        ],
      };
    },
  }),
  tool({
    name: 'propose_workout_swap', kind: 'propose', core: true, fn: 'SCH-02',
    description: "Propose moving one or more sessions to other days within this week (or into next week). For a single move, pass sourceDate and date. For MULTIPLE moves in the same week (e.g. moving Monday→Friday AND Wednesday→Sunday), pass moves: [{ sourceDate, date }, ...] in ONE call so all changes appear on a single week card — NEVER call propose_workout_swap twice in the same turn. For permanent recurring weekday changes ('only Fri/Sat/Sun work for me'), use propose_program_edit with set_training_weekdays instead. Read the week first. The user taps Apply on the week card; nothing changes until then.",
    input_schema: schema({
      sourceDate: { type: 'string', description: 'YYYY-MM-DD whose session moves (single move).' },
      date: { type: 'string', description: 'YYYY-MM-DD day it moves to. Default today (single move).' },
      moves: {
        type: 'array',
        description: 'Batch of { sourceDate, date } moves to apply together on one week card.',
        items: { type: 'object', properties: { sourceDate: { type: 'string' }, date: { type: 'string' } }, required: ['sourceDate', 'date'] },
      },
    }),
    receipt: () => ({ verb: 'Proposed', text: 'Session move' }),
    execute: async (input, userId) => {
      const s: any = await getCurrentWeekSchedule(userId);
      const rawMoves = Array.isArray(input.moves) ? (input.moves as Array<{ sourceDate?: string; date?: string }>).filter((m) => str(m?.sourceDate) && str(m?.date)) : [];
      if (rawMoves.length >= 2) {
        const moves = rawMoves.map((m) => ({ sourceDate: str(m.sourceDate), date: str(m.date) }));
        const { proposedWeek, summary, rationale, movedNames } = applyBatchMoves(s.weekDays ?? [], moves, { today: s.today });
        return {
          _proposal: true,
          kind: 'workout_swap',
          proposedWeek,
          rationale,
          sourceDate: moves[0].sourceDate,
          chosenSessionName: movedNames.join(', '),
          summary,
          weekDays: s.weekDays ?? [],
          label: 'Proposed · this week',
        };
      }
      const sourceDate = rawMoves.length === 1 ? str(rawMoves[0].sourceDate) : str(input.sourceDate);
      const date = (rawMoves.length === 1 ? str(rawMoves[0].date) : str(input.date)) || s.today;
      if (!sourceDate) return { error: 'Specify sourceDate (or moves) to move a session.' };
      try {
        const { proposedWeek, rationale, chosenSessionName, beforeWeek } = await buildSwapProposal(userId, date, sourceDate);
        // A move into next week shows the 7 days from the earlier of the two, so both ends are on the card.
        const before: any[] = beforeWeek ?? s.weekDays;
        const first = [sourceDate, date].sort()[0];
        const start = before.length > 7 ? Math.max(0, Math.min(before.length - 7, before.findIndex((d: any) => d.date === first))) : 0;
        const shown = before.slice(start, start + 7);
        const isThisWeek = shown[0]?.date === s.weekDays?.[0]?.date;
        return { _proposal: true, kind: 'workout_swap', proposedWeek, rationale, sourceDate, chosenSessionName, summary: `Move ${chosenSessionName} to ${dayLabel(date)}`, weekDays: shown, label: isThisWeek ? 'Proposed · this week' : 'Proposed · next 7 days' };
      } catch (err) {
        if (err instanceof SwapProposalError) return { error: err.message };
        throw err;
      }
    },
    card: (_i, r) => {
      if (r.error) return null;
      const byDate = new Map<string, any>(r.proposedWeek.map((d: any) => [d.date, d]));
      const tiles = weekTiles(r.weekDays.map((d: any) => ({ ...d, session: byDate.has(d.date) ? byDate.get(d.date).session : d.session }))).map((t: any) => {
        const before = r.weekDays.find((d: any) => d.date === t.date);
        // Sessions are named by `day` ("Upper Vertical Push/Pull"); a day is moved when its session changed.
        const after = byDate.has(t.date) ? byDate.get(t.date).session : before?.session;
        const moved = (before?.session?.day ?? null) !== (after?.day ?? null);
        return moved ? { ...t, s: 'moved' as const } : t;
      });
      return {
        fn: 'SCH-02', pattern: 'proposal', rule: 'propose', meta: { label: r.label ?? 'Proposed · this week', open: { page: 'training' } }, tiles, why: r.rationale,
        actions: [{ id: 'apply', label: 'Apply', kind: 'primary' }, { id: 'keep', label: 'Keep', kind: 'secondary' }],
        entity: 'schedule:week',
        pending: { actions: { apply: { op: 'schedule.set_days', args: { days: r.proposedWeek.filter((d: any) => !d.locked).map((d: any) => ({ date: d.date, session: d.session ?? null })), reason: 'Moved in chat', summary: r.summary } }, keep: { kind: 'keep' } } },
      };
    },
  }),
  tool({
    name: 'propose_rest_days', kind: 'propose', fn: 'SCH-03',
    description: 'Propose turning dates into rest days — skip today, or pause training for a trip or illness (from–to). The card shows the days affected; the user applies it. Sessions aren’t lost: the program continues after.',
    input_schema: schema({ from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD, default = from' }, reason: { type: 'string' } }, ['from']),
    receipt: (i) => ({ verb: 'Proposed', text: i.to && i.to !== i.from ? 'Pause' : 'Rest day' }),
    execute: async (input, userId) => {
      const from = str(input.from); const to = str(input.to) || from;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || to < from) throw new Error('Give dates as YYYY-MM-DD, from before to.');
      const days: string[] = []; for (let d = from; d <= to && days.length < 60; d = shiftDate(d, 1)) days.push(d);
      const s: any = await getCurrentWeekSchedule(userId).catch(() => null);
      const known = new Map<string, any>((s?.weekDays ?? []).map((d: any) => [d.date, d.session]));
      return { days, affected: days.map((d) => ({ date: d, session: known.get(d)?.name ?? null })), reason: str(input.reason) };
    },
    card: (_i, r) => ({
      fn: r.days.length > 1 ? 'PRG-11' : 'SCH-03', pattern: 'proposal', rule: 'propose', meta: { label: r.days.length > 1 ? `Proposed · pause ${dayLabel(r.days[0])} – ${dayLabel(r.days[r.days.length - 1])}` : `Proposed · rest ${dayLabel(r.days[0])}` },
      diff: r.affected.filter((a: any) => a.session).slice(0, 8).map((a: any) => ({ key: dayLabel(a.date), from: a.session, to: 'Rest' })),
      why: r.days.length > 1 ? `${plural(r.days.length, 'day')} off. Your program picks up where it left off.` : 'The rest of the week stays as planned.',
      actions: [{ id: 'apply', label: 'Apply', kind: 'primary' }, { id: 'keep', label: 'Keep', kind: 'secondary' }],
      pending: { actions: { apply: { op: 'schedule.set_days', args: { days: r.days.map((date: string) => ({ date, session: null })), reason: r.reason || 'Rest in chat', summary: r.days.length > 1 ? `Paused ${plural(r.days.length, 'day')}` : `Rest day ${dayLabel(r.days[0])}` } }, keep: { kind: 'keep' } } },
    }),
  }),
  tool({
    name: 'propose_program_shift', kind: 'propose', fn: 'PRG-10',
    description: 'Life happened (sick, travel, missed days): propose pushing the whole program back by N days so no phase is skipped (negative brings it forward). Explain the training impact in your text; the card applies the shift.',
    input_schema: schema({ days: { type: 'number' }, reason: { type: 'string' } }, ['days']),
    receipt: () => ({ verb: 'Proposed', text: 'Program shift' }),
    execute: async (input) => {
      const days = Math.round(numOr(input.days, 0)!);
      if (!days || Math.abs(days) > 60) throw new Error('Shift by 1–60 days.');
      return { days, reason: str(input.reason) };
    },
    card: (_i, r) => ({
      fn: 'PRG-10', pattern: 'proposal', rule: 'propose', meta: { label: 'Proposed · program' },
      diff: [{ key: 'Program', from: 'As planned', to: `${r.days > 0 ? 'Pushed back' : 'Brought forward'} ${plural(Math.abs(r.days), 'day')}` }],
      why: r.reason || 'Every phase stays; the dates move.',
      actions: [{ id: 'apply', label: 'Apply', kind: 'primary' }, { id: 'keep', label: 'Keep as is', kind: 'secondary' }],
      pending: { actions: { apply: { op: 'schedule.shift', args: { days: r.days } }, keep: { kind: 'keep' } } },
    }),
  }),
  tool({
    name: 'propose_program_edit', kind: 'propose', core: true, fn: 'PRG-05',
    description: 'Propose program edits the user asked for. edits = list of: set_scheme {day, exercise, sets?, reps?, intensity?}; add {day, exercise, sets, reps, intensity?, after?}; remove {day, exercise}; reorder {day, order:[names]}; focus {day, focus}; set_target {exercise, day?, targetWeight (user unit)}; add_day {day (new label), focus?, exercises?:[{exercise, sets, reps, intensity?}], copyFrom? (existing day), after?}; remove_day {day}; set_days_per_week {daysPerWeek} (fewer drops days from the end of the week, more repeats existing days — use add_day for new content); set_training_weekdays {weekdays:["Friday","Saturday","Sunday"]} (permanently maps the recurring training days to those weekdays across all phases). Applies to the current phase unless allPhases (set_training_weekdays automatically applies to all phases). Use exact day labels and exercise names from read_schedule_week or read_program. Keep the goal; change as little as possible.',
    input_schema: schema({
      edits: { type: 'array', items: { type: 'object', properties: { type: { type: 'string', enum: ['set_scheme', 'add', 'remove', 'reorder', 'focus', 'set_target', 'add_day', 'remove_day', 'set_days_per_week', 'set_training_weekdays'] }, day: { type: 'string' }, exercise: { type: 'string' }, sets: { type: 'number' }, reps: { type: 'string' }, intensity: { type: 'string' }, after: { type: 'string' }, order: { type: 'array', items: { type: 'string' } }, focus: { type: 'string' }, targetWeight: { type: 'number' }, exercises: { type: 'array', items: { type: 'object', properties: { exercise: { type: 'string' }, sets: { type: 'number' }, reps: { type: 'string' }, intensity: { type: 'string' } }, required: ['exercise'] } }, copyFrom: { type: 'string' }, daysPerWeek: { type: 'number' }, weekdays: { type: 'array', items: { type: 'string' } } }, required: ['type'] } },
      allPhases: { type: 'boolean' },
      why: { type: 'string', description: 'One sentence shown on the card.' },
    }, ['edits']),
    receipt: () => ({ verb: 'Proposed', text: 'Program edit' }),
    execute: async (input, userId) => {
      const u = await prisma.user.findUnique({ where: { id: userId }, select: { savedProgram: true, unitPreference: true, programStartDate: true } });
      const program = parseJson<any>(u?.savedProgram, null);
      if (!program) throw new Error('There’s no program yet — build one first.');
      const edits = (Array.isArray(input.edits) ? input.edits : []).map((e: any) => e.type === 'set_target' ? { ...e, targetWeightKg: u?.unitPreference === 'metric' ? Number(e.targetWeight) : Number(e.targetWeight) * 0.45359237 } : e) as EditOp[];
      if (!edits.length) throw new Error('Say what to change.');
      const kinds = new Set(edits.map((e) => e.type));
      const hasWeekdayChange = kinds.has('set_training_weekdays');
      const { program: next, diff } = applyProgramEdits(program, edits, {
        phaseIndex: await currentPhaseIndex(userId, program),
        allPhases: hasWeekdayChange ? true : !!input.allPhases,
        programStartDate: u?.programStartDate ?? null,
      });
      // Re-asked for targets that are already set (Tarek tapped it twice): say so instead of an empty card.
      if (!diff.length) throw new Error('Those targets are already set in the program — nothing to change. Tell them what is set now (read_program) instead of proposing again.');
      const summary = diff.map((d) => d.key).join('; ');
      // _proposal/updatedProgram: the classic app renders this as its program diff card.
      return { diff, why: str(input.why), fn: kinds.has('set_target') ? 'PRG-15' : kinds.has('add') || kinds.has('remove') || kinds.has('add_day') || kinds.has('remove_day') || kinds.has('set_days_per_week') || hasWeekdayChange ? 'PRG-06' : kinds.has('reorder') || kinds.has('focus') ? 'PRG-08' : 'PRG-05', _programNext: next, _clearFutureOverrides: hasWeekdayChange, summary,
        _proposal: true, kind: 'program_update', updatedProgram: next, changedDays: [...new Set(edits.map((e: any) => e.day).filter(Boolean))] };
    },
    card: (_i, r, ctx) => ({
      fn: r.fn, pattern: 'proposal', rule: 'propose', meta: { label: 'Proposed · program', open: { page: 'training' } },
      diff: r.diff.map((d: any) => r.fn === 'PRG-15' ? { ...d, from: d.from?.replace(/(\d+(?:\.\d+)?) kg/g, (_m: string, kg: string) => weight(ctx.unit, Number(kg))), to: d.to.replace(/(\d+(?:\.\d+)?) kg/g, (_m: string, kg: string) => weight(ctx.unit, Number(kg))) } : d),
      ...(r.why ? { why: r.why } : {}),
      actions: [{ id: 'apply', label: 'Apply', kind: 'primary' }, { id: 'keep', label: 'Keep', kind: 'secondary' }],
      pending: { actions: { apply: { op: 'program.replace', args: { program: r._programNext, summary: `Program · ${r.summary}`, ...(r._clearFutureOverrides ? { clearFutureOverrides: true } : {}) } }, keep: { kind: 'keep' } } },
    }),
  }),
  tool({
    // Feed · Saved → "Try it" (bug fixes 5 Oct 2026, 3d): the client sends
    // "program.fitWorkout(<id>)"; this reads the workout next to the program
    // so the reply can be a propose_program_edit card.
    name: 'fit_workout', kind: 'read', fn: 'PRG-16',
    description: 'Read a workout the user saved or posted from the feed (by post id, e.g. from "program.fitWorkout(<id>)") next to their program days, to fit it in. Follow with propose_program_edit — usually add_day, or add/remove on the closest day — so the reply is a Proposal card. Change as little as possible.',
    input_schema: schema({ id: { type: 'string', description: 'The post id.' } }, ['id']),
    receipt: () => ({ verb: 'Read', text: 'Saved workout' }),
    execute: async (input, userId) => {
      const id = str(input.id).replace(/^program\.fitWorkout\(|\)$/g, '');
      // Only a workout the user saved or posted — the feed decided they could see it then.
      const post = await prisma.sharedItem.findFirst({
        where: { id, OR: [{ sharerId: userId }, { saves: { some: { userId } } }] },
        select: { payload: true, caption: true, sharer: { select: { name: true, username: true } } },
      });
      if (!post) throw new Error('That workout isn’t in your saved list.');
      const p = parseJson<any>(post.payload, {});
      const exercises: any[] = Array.isArray(p?.exercises) ? p.exercises : [];
      if (!exercises.length) throw new Error('That post has no exercises to fit in.');
      const program = await loadProgram(userId);
      const phase = program ? program.phases?.[await currentPhaseIndex(userId, program)] : null;
      return {
        workout: { title: p.title ?? post.caption ?? null, from: post.sharer?.name ?? post.sharer?.username ?? null, exercises: exercises.map((e) => ({ exercise: String(e.name ?? e.exercise ?? 'Exercise'), sets: e.sets ?? null, reps: e.reps ?? null })) },
        program: program ? { goal: program.goal ?? null, days: (phase?.trainingDays ?? []).map((d: any) => ({ day: d.day, focus: d.focus ?? null, exercises: (d.exercises ?? []).map((e: any) => e.exercise ?? e.name) })) } : null,
      };
    },
    // No card of its own: the propose_program_edit that follows is the reply.
    card: () => null,
  }),
  tool({
    name: 'find_exercise_swaps', kind: 'read', fn: 'PRG-07',
    description: 'Ranked swaps for ONE exercise that keep its job in the session: same movement, same target muscles and region, as heavy for a main lift, never easier unless the reason is pain. Uses their equipment, injuries and the lifts they already do. Returns best (top 3 with a one-line why), yours (lifts they have logged that fit), variants. Call before propose_exercise_swap whenever they ask to swap without naming the replacement. reason "pain" (with painJoint when known) only when something hurts.',
    input_schema: schema({ exercise: { type: 'string' }, reps: { type: 'string' }, notes: { type: 'string' }, reason: { type: 'string', enum: ['default', 'pain', 'equipment'] }, painJoint: { type: 'string', enum: ['shoulder', 'elbow', 'wrist', 'knee', 'lower_back', 'hip', 'ankle', 'neck'] } }, ['exercise']),
    receipt: (i) => ({ verb: 'Read', text: `Swaps for ${str(i.exercise)}` }),
    execute: async (input, userId) => {
      const { swapOptions } = await import('../../services/swap/index.js');
      const r = await swapOptions(userId, { name: str(input.exercise), reps: str(input.reps) || null, notes: str(input.notes) || null, reason: (['pain', 'equipment'].includes(str(input.reason)) ? str(input.reason) : 'default') as any, painJoint: (str(input.painJoint) || null) as any });
      if (!r.original.known) return { unknown: true, note: 'I don’t know that exercise well enough to rank swaps. Ask what they want instead, or suggest from their program.' };
      return {
        replacing: r.original.name, role: r.job?.role, best: r.best.map((b) => ({ name: b.name, why: b.why })),
        yours: r.yours.map((y) => ({ name: y.name, why: y.why, lastDone: y.lastDone })), variants: r.variants.map((v) => v.name),
        ...(r.lowConfidence ? { lowConfidence: true, note: 'No close match in their setup — say so and ask what they have in mind.' } : {}),
      };
    },
    card: () => null,
  }),
  tool({
    name: 'propose_exercise_swap', kind: 'propose', core: true, fn: 'PRG-07',
    description: "Propose swapping ONE exercise for another. Read the week first for exact stored names and today's day label. scope 'day' (default, that day only) or 'program' (everywhere). If the name is ambiguous you get { error, candidates } — call again with the exact name. Give a one-line rationale.",
    input_schema: schema({ fromExerciseName: { type: 'string' }, toExerciseName: { type: 'string' }, scope: { type: 'string', enum: ['day', 'program'] }, day: { type: 'string' }, toSets: { type: 'string' }, toReps: { type: 'string' }, rationale: { type: 'string' } }, ['fromExerciseName', 'toExerciseName']),
    receipt: () => ({ verb: 'Proposed', text: 'Exercise swap' }),
    execute: async (input, userId) => {
      const program = await loadProgram(userId);
      if (!program) return { error: 'No program is active (freestyle, or none built), so there is nothing to swap. Say that plainly — do not say you swapped or will swap anything.' };
      const base = { fromName: str(input.fromExerciseName), toName: str(input.toExerciseName), day: input.day != null ? str(input.day) : undefined, toSets: input.toSets != null ? str(input.toSets) : undefined, toReps: input.toReps != null ? str(input.toReps) : undefined, rationale: str(input.rationale) };
      const day = buildPlanPatchProposal(program, { ...base, scope: 'day' });
      const everywhere = buildPlanPatchProposal(program, { ...base, scope: 'program' });
      const chosen = input.scope === 'program' ? everywhere : day;
      if (!chosen.ok) return { error: chosen.reason, candidates: chosen.candidates };
      return { _proposal: true, ...chosen.proposal, _alts: { day: day.ok ? day.proposal.updatedProgram : null, program: everywhere.ok ? everywhere.proposal.updatedProgram : null } };
    },
    card: (_i, r) => {
      if (r.error) return null;
      const alts = [r._alts.day, r._alts.program];
      return {
        fn: 'PRG-07', pattern: 'proposal', rule: 'propose', meta: { label: `Proposed · ${r.day ?? 'program'}`, open: { page: 'training' } },
        diff: [{ key: 'Exercise', from: r.from.name, to: r.to.name }, ...(r.from.sets !== r.to.sets || r.from.reps !== r.to.reps ? [{ key: 'Scheme', from: `${r.from.sets} × ${r.from.reps}`, to: `${r.to.sets} × ${r.to.reps}` }] : [])],
        ...(r.rationale ? { why: r.rationale } : {}),
        choice: { options: ['This day', 'Everywhere'], value: r.scope === 'program' ? 1 : 0, field: 'scope' },
        actions: [{ id: 'apply', label: 'Apply', kind: 'primary' }, { id: 'keep', label: 'Keep', kind: 'secondary' }],
        pending: {
          actions: { apply: { op: 'program.replace', args: { program: r.scope === 'program' ? alts[1] : alts[0], summary: `Swap · ${r.from.name} → ${r.to.name}` } }, keep: { kind: 'keep' } },
          choice: { field: 'scope', argKey: 'program', values: alts },
        },
      };
    },
  }),
  tool({
    name: 'propose_deload', kind: 'propose', fn: 'PRG-09',
    description: 'Propose a deload for the next 7 days: same exercises, about 40% fewer sets and easier effort (RPE 6). Doesn’t change the program; only those dates.',
    input_schema: schema({ startDate: { type: 'string', description: 'YYYY-MM-DD, default tomorrow' } }),
    receipt: () => ({ verb: 'Proposed', text: 'Deload week' }),
    execute: async (input, userId) => {
      const s: any = await getCurrentWeekSchedule(userId);
      const start = str(input.startDate) || shiftDate(s.today, 1);
      const byDate = new Map<string, any>((s.weekDays ?? []).map((d: any) => [d.date, d.session]));
      // Next week's dates reuse this week's weekday pattern.
      const days: { date: string; session: any | null; before?: any }[] = [];
      for (let i = 0; i < 7; i++) {
        const date = shiftDate(start, i);
        const same = byDate.get(date) ?? byDate.get(shiftDate(date, -7)) ?? null;
        if (!same) continue;
        const light = { ...same, name: `${same.name ?? same.day} · deload`, exercises: (same.exercises ?? []).map((e: any) => ({ ...e, sets: Math.max(1, Math.ceil(Number(e.sets) * 0.6) || 2), intensity: 'RPE 6', notes: 'Deload: leave 4 in the tank.' })) };
        days.push({ date, session: light, before: same });
      }
      if (!days.length) throw new Error('No sessions in the next 7 days to deload.');
      return { days };
    },
    card: (_i, r) => ({
      fn: 'PRG-09', pattern: 'proposal', rule: 'propose', meta: { label: 'Proposed · deload week' },
      diff: r.days.map((d: any) => ({ key: `${dayLabel(d.date)} · ${String(d.before?.name ?? '').split(/[—–·/]/)[0].trim()}`, from: `${(d.before?.exercises ?? []).reduce((n: number, e: any) => n + (Number(e.sets) || 0), 0)} sets`, to: `${d.session.exercises.reduce((n: number, e: any) => n + (Number(e.sets) || 0), 0)} sets · RPE 6` })),
      why: 'Lighter week so fatigue drops and the next block starts fresh.',
      actions: [{ id: 'apply', label: 'Apply', kind: 'primary' }, { id: 'keep', label: 'Keep', kind: 'secondary' }],
      pending: { actions: { apply: { op: 'schedule.set_days', args: { days: r.days.map((d: any) => ({ date: d.date, session: d.session })), reason: 'Deload', summary: 'Deload week' } }, keep: { kind: 'keep' } } },
    }),
  }),
  tool({
    name: 'propose_today_adjustment', kind: 'propose', fn: 'WEL-03',
    description: 'The user feels rough (bad sleep, sore, stressed): propose a lighter version of today’s session — one set fewer per exercise and easier effort. Only today changes.',
    input_schema: schema({ why: { type: 'string' } }),
    receipt: () => ({ verb: 'Proposed', text: 'Lighter today' }),
    execute: async (input, userId) => {
      const s: any = await getCurrentWeekSchedule(userId);
      const today = (s.weekDays ?? []).find((d: any) => d.isToday);
      if (!today?.session) throw new Error('Nothing is scheduled today.');
      const light = { ...today.session, exercises: (today.session.exercises ?? []).map((e: any) => ({ ...e, sets: Math.max(1, (Number(e.sets) || 3) - 1), intensity: 'RPE 6–7', notes: [e.notes, 'Lighter day — stop 3 reps short.'].filter(Boolean).join(' ') })) };
      return { date: today.date, before: today.session, session: light, why: str(input.why) };
    },
    card: (_i, r) => ({
      fn: 'WEL-03', pattern: 'proposal', rule: 'propose', meta: { label: 'Proposed · today' },
      diff: (r.before.exercises ?? []).slice(0, 6).map((e: any, i: number) => ({ key: exName(e), from: scheme(e), to: scheme(r.session.exercises[i]) })),
      why: r.why || 'Same session, less fatigue. Tomorrow goes back to plan.',
      actions: [{ id: 'apply', label: 'Apply', kind: 'primary' }, { id: 'keep', label: 'Keep', kind: 'secondary' }],
      pending: { actions: { apply: { op: 'schedule.set_days', args: { days: [{ date: r.date, session: r.session }], reason: 'Lighter day', summary: 'Today · lighter session' } }, keep: { kind: 'keep' } } },
    }),
  }),
  tool({
    name: 'propose_new_program', kind: 'propose', fn: 'PRG-04',
    description: 'Build a new program: a new goal, a new schedule, a different split ("give me a PPL split", "upper/lower"), a level change ("I\'m intermediate now", "make it more advanced"), or when the current one is finished. BEFORE generating, have a short intake like a coach would: call it with confirmed=false (or leave it out) and it returns what is known and what to ask; ask those in ONE message (goal and what success looks like by when, days a week and minutes a session that fit the goal and any injury, anything to work around, preferences), using what you already know rather than re-asking it. Only call with confirmed=true once they have answered, and put their answers in notes. Days a week must suit the goal and recovery — with an injury that rules out the lower body, 3–4 upper-body days, never 6. It writes ONE program per turn and takes about 30 seconds. Pass goal ONLY when the user wants a different goal — otherwise their current goal is kept. trainingAge = the level they state (call update_coaching_profile with trainingAge first so it sticks); split = ppl | upper_lower | full_body | bro_split | or their words. The card shows the phases; the user taps to make it their program. Their current program is archived; Undo restores it. Pro feature when they already have a program.',
    input_schema: schema({
      goal: { type: 'string', description: 'Only for a goal change.' },
      daysPerWeek: { type: 'number' }, durationWeeks: { type: 'number' },
      bodyCompositionGoal: { type: 'string', enum: ['fat_loss', 'muscle_gain', 'recomp', 'maintenance'] },
      trainingAge: { type: 'string', description: 'beginner | intermediate | advanced | elite' },
      split: { type: 'string', description: 'ppl | upper_lower | full_body | bro_split | free text' },
      fromLogs: { type: 'boolean', description: 'true = build it from the workouts they have actually logged (their exercises, days and loads) instead of generating one — "turn my workouts into a program", "use what I did this week".' },
      confirmed: { type: 'boolean', description: 'true only after the intake questions are answered in this conversation.' },
      notes: { type: 'string', description: 'Their answers: timeline, what success looks like, session length, constraints, preferences — passed to the program writer.' },
    }),
    receipt: () => ({ verb: 'Reading', text: 'Building a new program' }),
    refine: (r: any) => (r?.needsAnswers ? { verb: 'Checked', text: 'What I know about you' } : r?.error ? { verb: 'Checked', text: 'New program' } : { verb: 'Proposed', text: 'New program' }),
    execute: async (input, userId) => {
      const u = await prisma.user.findUnique({ where: { id: userId }, select: { coachGoal: true, tier: true, coachProfile: true, trainingAge: true, savedProgram: true, constraintsText: true, equipment: true } });
      const blob = parseJson<any>(u?.coachProfile, {});
      const current = parseJson<any>(u?.savedProgram, null);
      // Intake first (founder feedback): a program is built from answers, not guessed.
      if (input.fromLogs !== true && input.confirmed !== true) {
        const { cleanInjuryText, lowerBodyBlocked } = await import('../../services/injuryGuard.js');
        const injury = cleanInjuryText(u?.constraintsText, typeof blob.injuries === 'string' ? blob.injuries : null);
        const known = { goal: current?.goal ?? u?.coachGoal ?? blob.primaryGoal ?? null, level: u?.trainingAge ?? null, daysPerWeek: blob.daysPerWeek ?? current?.daysPerWeek ?? null, equipment: u?.equipment ?? null, injury: injury || null };
        // A mostly empty intake (direct entry skips the interview): offer the
        // two ways — one question at a time here, or the interview screen.
        if ([known.goal, known.level, known.daysPerWeek, known.equipment].filter((v) => v == null).length >= 3) {
          return {
            needsAnswers: true, emptyIntake: true, known,
            instruction: 'Their intake is empty. The card offers two ways: answer here one question at a time, or the intake interview. Say that in one short line and stop — don’t list the questions. If they pick here, call next_intake_question (search for it if it isn’t loaded).',
          };
        }
        return {
          needsAnswers: true,
          known,
          ask: [
            'The goal, and what success looks like by when (e.g. "bench 225 by March", "lose 6 kg in 12 weeks")',
            injury && lowerBodyBlocked(injury) ? 'How many days a week and how long a session (with the lower body off-limits, 3–4 upper-body days is the useful range)' : 'How many days a week and how long a session',
            injury ? `Anything else to work around besides: ${injury.slice(0, 120)}` : 'Anything to work around — injuries, equipment, schedule',
            'Any preferences — a split, lifts they love or want to avoid',
          ],
          instruction: 'Ask these in one short message, using what is known instead of re-asking it. Call again with confirmed=true and their answers in notes.',
        };
      }
      // One program write per turn: re-generating in a loop is what timed the founder's turn out.
      const { currentRun, agentProgress } = await import('../turnRun.js');
      const run = currentRun();
      if (input.fromLogs !== true) {
        if (run && run.programGenerations >= 1) return { error: 'A program was already written this turn. Show it and let them react — change it with propose_program_edit, don’t write another.' };
        if (run) run.programGenerations++;
        agentProgress('prog-ctx', 'Read', 'Your profile, injuries and recent training');
      }
      const split = splitLabel(input.split);
      const level = levelOf(input.trainingAge);
      const daysPerWeek = Math.min(6, Math.max(2, Math.round(numOr(input.daysPerWeek) ?? (split ? SPLIT_DAYS[split.id] : null) ?? numOr(blob.daysPerWeek) ?? numOr(current?.daysPerWeek) ?? 4)));
      const durationWeeks = Math.min(16, Math.max(2, Math.round(numOr(input.durationWeeks) ?? 12)));
      // Goal: an explicit new goal is a goal change; otherwise keep what the
      // current program trains for (a split or level change isn't a new goal).
      const keepGoal: string | null = current?.goal ?? null;
      const askedGoal = str(input.goal);
      const goalChange = !!askedGoal && (!keepGoal || norm(askedGoal) !== norm(keepGoal));
      const baseGoal = askedGoal || keepGoal || u?.coachGoal || undefined;
      const levelChanged = !!level && level !== String(u?.trainingAge ?? '').toLowerCase();
      // generateProgramForUser has no split / level inputs: the brief rides on
      // the goal line it puts in the prompt (and the level is also read from the
      // profile, which update_coaching_profile updates). The clean goal is
      // restored on the result below.
      const brief = [
        baseGoal ?? 'balanced strength and muscle',
        split ? `structure the week as a ${split.label} split (${split.hint})` : '',
        level ? `program it for a${/^[aeiou]/.test(level) ? 'n' : ''} ${level} lifter` : '',
      ].filter(Boolean).join(' — ');
      try {
        let generated: any;
        if (input.fromLogs === true) {
          // Their own week, as a program: each weekday as they logged it, the rest as rest. No model call.
          const { programFromRecentLogs } = await import('../../services/programFromLogs.js');
          const [{ todayIn }, { userTz }] = await Promise.all([import('../cards/format.js'), import('../cards/store.js')]);
          const today = todayIn(await userTz(userId));
          const since = new Date(`${today}T12:00:00Z`); since.setUTCDate(since.getUTCDate() - 6);
          const logs = await prisma.workoutLog.findMany({ where: { userId, date: { gte: since.toISOString().slice(0, 10), lte: today } }, select: { date: true, title: true, exercises: true } });
          const parsed = logs.map((l) => ({ date: l.date, title: l.title, exercises: parseJson<any[]>(l.exercises as any, []) }));
          const unitPref = (await prisma.user.findUnique({ where: { id: userId }, select: { unitPreference: true } }))?.unitPreference;
          generated = programFromRecentLogs(parsed, today, { weeks: numOr(input.durationWeeks) ?? 4, goal: baseGoal ?? null, unit: unitPref === 'metric' ? 'kg' : 'lb' });
          if (!generated) return { error: 'Nothing logged in the last seven days to build a program from — log a session, or I can generate one.' };
        } else {
          // Their intake answers ride on the goal line the generator puts in the prompt.
          const notes = str(input.notes);
          const goalLine = [split || level ? brief : baseGoal, notes ? `client's answers: ${notes}` : ''].filter(Boolean).join(' — ');
          // Credits: a rebuild costs program_rebuild (charged once it's generated); short of credits = the Pro card.
          const { programRebuildCheck, creditsPayForRebuild } = await import('../../services/credits/program.js');
          const { chargeCredits } = await import('../../services/credits/ledger.js');
          const { check: credits, user: creditUser } = await programRebuildCheck(userId);
          if (credits.kind === 'insufficient') return { proOnly: true, outOfCredits: true, daysPerWeek, durationWeeks, goal: baseGoal ?? null };
          generated = await generateProgramForUser(userId, { goal: goalLine || baseGoal, daysPerWeek, durationWeeks, bodyCompositionGoal: input.bodyCompositionGoal as any, save: false, creditsPaid: creditsPayForRebuild(credits) });
          if (creditUser) await chargeCredits(creditUser, credits);
        }
        const program = { ...generated, goal: goalChange ? (generated?.goal || askedGoal) : (keepGoal ?? (split || level ? baseGoal ?? generated?.goal : generated?.goal)) };
        const phases = (program?.phases ?? []).map((ph: any) => `${ph.phaseName} (${ph.durationWeeks} wk)`);
        const firstDays = ((program?.phases ?? [])[0]?.trainingDays ?? []).map((d: any) => String(d.day ?? '')).filter(Boolean);
        const summary = `New ${program.durationWeeks ?? durationWeeks}-week program · ${program.daysPerWeek ?? daysPerWeek} days a week${split ? ` · ${split.label}` : ''}${level ? ` · ${level}` : ''}. ${phases.length ? `Phases: ${phases.join(', ')}. ` : ''}${current ? 'Your current program is saved in past programs.' : ''}`.trim();
        return {
          program, daysPerWeek, durationWeeks, phases, goal: program?.goal, goalChange, split: split?.label ?? null, trainingAge: level,
          ...(levelChanged ? { profileNote: `Their saved level is "${u?.trainingAge ?? 'not set'}" — call update_coaching_profile with trainingAge "${level}" so it sticks.` } : {}),
          // Classic app (card contract 1): rendered as its program-change card;
          // Apply goes through confirm-proposal → applyProgramUpdate, which sees
          // the rebuild marker and activates it like "Make this my program".
          _proposal: true, kind: 'program_update', summary, changedDays: firstDays,
          // The marker is only an opaque id; the program + goalChange are kept
          // server-side (issueRebuild) so the confirm tap can't be forged.
          updatedProgram: { ...program, [REBUILD_MARKER]: { id: issueRebuild(userId, program, goalChange) } },
        };
      } catch (err: any) {
        if (err?.status === 403) return { proOnly: true, daysPerWeek, durationWeeks, goal: baseGoal ?? null };
        throw err;
      }
    },
    card: (_i, r) => {
      if (r.emptyIntake) return buildChoiceCard();
      if (r.error || r.needsAnswers) return null;
      if (r.proOnly) return { fn: 'PRG-04', pattern: 'proposal', rule: 'propose', pro: true, meta: { label: r.outOfCredits ? 'New program · out of credits' : 'New program · Pro' }, rows: [{ key: 'Goal', value: String(r.goal ?? '—').slice(0, 60) }, { key: 'Length', value: `${r.durationWeeks} weeks` }, { key: 'Days', value: `${r.daysPerWeek} a week` }], actions: [{ id: 'pro', label: 'Unlock with Pro', kind: 'primary', client: { action: 'purchase' } }] };
      const p = r.program;
      return {
        fn: 'PRG-04', pattern: 'proposal', rule: 'propose', meta: { label: `Proposed · ${p.durationWeeks ?? r.durationWeeks}-week program`, open: { page: 'programreview' } },
        rows: (p.phases ?? []).map((ph: any) => ({ key: ph.phaseName, value: ph.weeksLabel ?? `${ph.durationWeeks} wk`, sub: String(ph.rationale ?? '').slice(0, 90) })),
        why: `${p.daysPerWeek ?? r.daysPerWeek} days a week toward ${String(p.goal ?? 'your goal').slice(0, 60)}.${(p.sources ?? []).length ? ` Built on ${plural(p.sources.length, 'source')}.` : ''}`,
        actions: [{ id: 'apply', label: 'Make this my program', kind: 'primary' }, { id: 'keep', label: 'Keep current', kind: 'secondary' }],
        entity: 'program:new',
        pending: { actions: { apply: { op: 'program.activate', args: { program: p, summary: 'New program started' }, line: 'Started' }, keep: { kind: 'keep', line: 'Kept your current program' } } },
      };
    },
  }),
  tool({
    name: 'read_past_programs', kind: 'read', fn: 'PRG-12',
    description: 'List finished or replaced programs (dates, goal, workouts logged, weight change), or one in detail with its phases.',
    input_schema: schema({ id: { type: 'string', description: 'Program id for detail.' } }),
    receipt: () => ({ verb: 'Read', text: 'Past programs' }),
    execute: async (input, userId) => {
      if (str(input.id)) {
        const p = await prisma.completedProgram.findFirst({ where: { id: str(input.id), userId } });
        if (!p) throw new Error('That program isn’t in your history.');
        const program = parseJson<any>(p.programJson, {});
        return { detail: { id: p.id, goal: p.goal, startDate: p.startDate, endDate: p.endDate, reason: p.reason, stats: parseJson(p.stats, {}), phases: (program.phases ?? []).map((ph: any) => ({ name: ph.phaseName, weeks: ph.durationWeeks })) } };
      }
      const list = await prisma.completedProgram.findMany({ where: { userId }, orderBy: { endDate: 'desc' }, take: 10 });
      return { programs: list.map((p) => ({ id: p.id, goal: p.goal, startDate: p.startDate, endDate: p.endDate, reason: p.reason, stats: parseJson<any>(p.stats, {}) })) };
    },
    card: (_i, r) => {
      const range = (p: any) => `${new Date(p.startDate).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })} – ${new Date(p.endDate).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
      if (r.detail) return { fn: 'PRG-12', pattern: 'glance', rule: 'show', meta: { label: String(r.detail.goal ?? 'Past program').slice(0, 50), open: { page: 'pastprogram', params: { id: r.detail.id } } }, rows: [{ key: 'When', value: range(r.detail) }, { key: 'Workouts', value: String(r.detail.stats.workoutsLogged ?? '—') }, ...r.detail.phases.map((ph: any) => ({ key: ph.name, value: `${ph.weeks} wk` }))],
        actions: [{ id: 'restore', label: 'Go back to this program', kind: 'secondary', client: { action: 'send_message', args: { text: `Put me back on my old program (${r.detail.id}).` } } }] };
      if (!r.programs.length) return { fn: 'PRG-12', pattern: 'glance', rule: 'show', meta: { label: 'Past programs' }, empty: 'No finished programs yet.' };
      return { fn: 'PRG-12', pattern: 'glance', rule: 'show', meta: { label: 'Past programs', open: { page: 'past' } }, rows: r.programs.map((p: any) => ({ key: String(p.goal ?? 'Program').slice(0, 40), value: `${p.stats.workoutsLogged ?? 0} workouts`, sub: `${range(p)} · ${p.reason === 'replaced' ? 'Replaced' : 'Completed'}` })) };
    },
  }),
  tool({
    name: 'propose_restore_program', kind: 'propose', fn: 'PRG-13',
    description: 'Propose going back to a past program (id from read_past_programs). It restarts from week 1; the current one is archived; Undo reverses it.',
    input_schema: schema({ id: { type: 'string' } }, ['id']),
    receipt: () => ({ verb: 'Proposed', text: 'Restore program' }),
    execute: async (input, userId) => {
      const p = await prisma.completedProgram.findFirst({ where: { id: str(input.id), userId } });
      if (!p) throw new Error('That program isn’t in your history.');
      const program = parseJson<any>(p.programJson, null);
      if (!program?.phases?.length) throw new Error('That program can’t be restored — its plan is missing.');
      const current = await loadProgram(userId);
      return { program, goal: p.goal, currentGoal: current?.goal ?? null, phases: program.phases.map((ph: any) => ph.phaseName) };
    },
    card: (_i, r) => ({
      fn: 'PRG-13', pattern: 'proposal', rule: 'propose', meta: { label: 'Proposed · restore program' },
      diff: [{ key: 'Program', from: String(r.currentGoal ?? 'Current').slice(0, 40), to: String(r.goal ?? 'Past program').slice(0, 40) }, { key: 'Phases', to: r.phases.join(', ') }],
      why: 'Starts again from week 1. Your current program is saved in past programs.',
      actions: [{ id: 'apply', label: 'Restore', kind: 'primary' }, { id: 'keep', label: 'Keep current', kind: 'secondary' }],
      pending: { actions: { apply: { op: 'program.activate', args: { program: r.program, summary: 'Restored a past program' }, line: 'Restored' }, keep: { kind: 'keep' } } },
    }),
  }),
  tool({
    name: 'propose_freestyle', kind: 'propose', core: true, fn: 'PRG-17',
    description: 'They want to train without a program ("I want to freestyle", "drop the program", "I\'ll do my own thing"): propose setting the program aside. It is archived, not deleted — Undo, or propose_restore_program later, brings it back. They then log as they go and get session suggestions and progression from their logs.',
    input_schema: schema({ why: { type: 'string' } }),
    receipt: () => ({ verb: 'Proposed', text: 'Freestyle' }),
    execute: async (_input, userId) => {
      const u = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
      const { freestyleAvailableFor } = await import('../../services/featureFlags.js');
      if (!freestyleAvailableFor(userId, u?.email)) return { error: 'Freestyle isn’t switched on for this account yet.' };
      const current = await loadProgram(userId);
      if (!current) return { error: 'They’re already training freestyle — there’s no program to set aside.' };
      return { goal: current.goal ?? null, weeks: current.durationWeeks ?? null };
    },
    card: (_i, r) => (r.error ? null : {
      fn: 'PRG-17', pattern: 'proposal', rule: 'propose', meta: { label: 'Proposed · train freestyle', open: { page: 'training' } },
      diff: [{ key: 'Program', from: String(r.goal ?? 'Current program').slice(0, 40), to: 'Set aside' }, { key: 'Training', to: 'Log as you go' }],
      why: 'Your program is saved, not deleted — bring it back any time. I’ll suggest sessions from what you log.',
      actions: [{ id: 'apply', label: 'Go freestyle', kind: 'primary' }, { id: 'keep', label: 'Keep the program', kind: 'secondary' }],
      pending: { actions: { apply: { op: 'program.freestyle', args: {}, line: 'Freestyle' }, keep: { kind: 'keep' } } },
    }),
  }),
  tool({
    name: 'find_exercise_video', kind: 'read', fn: 'PRG-14',
    description: 'Find a demo video for an exercise ("how do I do a Bulgarian split squat"). Give 2–3 cues in your text.',
    input_schema: schema({ exercise: { type: 'string' } }, ['exercise']),
    receipt: (i) => ({ verb: 'Searched', text: `Demo · ${str(i.exercise)}` }),
    execute: async (input, userId) => ({ exercise: str(input.exercise), video: await callApi(userId, 'GET', `/coach/exercise-video?name=${encodeURIComponent(str(input.exercise))}`).catch(() => null) }),
    card: (_i, r) => {
      const v = r.video as any;
      const id = v?.videoId ?? v?.id ?? null;
      if (!id) return { fn: 'PRG-14', pattern: 'glance', rule: 'show', meta: { label: r.exercise }, empty: 'I couldn’t find a demo for that one.' };
      return { fn: 'PRG-14', pattern: 'glance', rule: 'show', meta: { label: r.exercise }, media: { kind: 'video', uri: v.thumbnailUrl ?? `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, caption: String(v.channelTitle ?? v.title ?? 'Demo').slice(0, 40) },
        actions: [{ id: 'play', label: 'Play video', kind: 'primary', client: { action: 'play_video', args: { videoId: id, title: v.title ?? r.exercise } } }, { id: 'swap', label: 'Swap it', kind: 'secondary', client: { action: 'send_message', args: { text: `Swap ${r.exercise} for something similar.` } } }] };
    },
  }),
];

registerToolkit(PROGRAM_TOOLS);
