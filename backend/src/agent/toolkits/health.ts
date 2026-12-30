// Nutrition targets & insight (NTP-01…12), body weight (BW-01…03), wellness
// (WEL-01…02), memory (MEM-01…03, 05, 06) and streaks (STK-01…02).

import { registerToolkit } from '../registry.js';
import { defineOp, executeOp, UNDO_DELETE_MS } from '../ops.js';
import { callApi } from '../loopback.js';
import { tool, schema, str, numOr, prisma, parseJson, UNIT_FIELD, unitArg, implausibleBodyWeight } from './kit.js';
import { applyMacroChange } from '../applyTools.js';
import { logBodyWeight, deleteBodyWeight, restoreBodyWeight, removeBodyWeightOn } from '../../services/bodyWeightService.js';
import { upsertCheckin, revertCheckin } from '../../services/wellnessService.js';
import { readMemory, appendMemoryDetailed, replaceMemory, splitNote, isPinned, PINNED_PREFIX, looksLikeInstruction, MEMORY_CATEGORIES } from '../memory.js';
import { mergeBlobKeys, parseBlob } from '../profile/coachProfile.js';
import { cacheDelete, cacheClearByPrefix } from '../../services/cacheService.js';
import { dayNutrition } from './nutrition.js';
import { bodyWeight, dayLabel, kgTo, toKg, num, plural, shiftDate } from '../cards/format.js';
import type { CardDraft, CardRow } from '../cards/types.js';
import type { ToolCtx } from '../types.js';
import { planChanges, applyChanges, changeSummary, type PlanChange, type PlanState, type StoredPlan, type RequestedChange } from '../../services/nutritionPlanSummary.js';
import { resolveTargets } from '../../services/nutritionTargets.js';

const ctxOf = async (userId: string): Promise<ToolCtx> => (await import('../turn.js')).toolCtx(userId);

// ── Ops ──────────────────────────────────────────────────────────────────────
defineOp({
  name: 'nutrition.set_macros',
  run: async (userId, args) => {
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { savedProgram: true, dailyCalorieTarget: true, coachProfile: true } });
    // The plan's macros, or the user's own targets when there's no plan (both change the same way).
    const prev = parseJson<any>(u?.savedProgram, null)?.nutritionPlan?.macros ?? resolveTargets(u ?? {}) ?? {};
    const change = args.change as Record<string, number>;
    const r = await applyMacroChange(userId, change);
    cacheClearByPrefix(`nutrition_profile:${userId}`);
    const lines = Object.keys(change).map((k) => `${LABEL[k]} · ${num(prev[k])}${UNIT[k]} → ${num(r.macros[k as keyof typeof r.macros] as number)}${UNIT[k]}`);
    return { result: r, inverse: { op: 'nutrition.restore_macros', args: { macros: Object.fromEntries(Object.keys(change).map((k) => [k, prev[k]])), dailyCalorieTarget: u?.dailyCalorieTarget ?? null } }, summary: `Targets · ${lines.join('; ')}${r.floorNote ? ` (${r.floorNote})` : ''}` };
  },
});
defineOp({
  name: 'nutrition.restore_macros',
  run: async (userId, args) => {
    await applyMacroChange(userId, args.macros as any);
    // applyMacroChange mirrors calories into dailyCalorieTarget; put the user's own value back.
    await prisma.user.update({ where: { id: userId }, data: { dailyCalorieTarget: await flooredTarget(userId, args.dailyCalorieTarget) } });
    return { inverse: null, summary: 'Targets restored' };
  },
});
/** A restored dailyCalorieTarget still respects the calorie floor. */
async function flooredTarget(userId: string, v: unknown): Promise<number | null> {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const { clampDailyCalories, floorProfileFor } = await import('../../services/nutritionSafety.js');
  return clampDailyCalories(v, await floorProfileFor(prisma, userId)).calories;
}
const LABEL: Record<string, string> = { calories: 'Calories', proteinG: 'Protein', carbsG: 'Carbs', fatG: 'Fat' };
const UNIT: Record<string, string> = { calories: ' kcal', proteinG: ' g', carbsG: ' g', fatG: ' g' };

/**
 * Rebuild the plan, with the way back. A rebuild rewrites the current row, so
 * Undo puts that row's old contents back; it only deletes when there was none.
 */
async function rebuildPlan(userId: string): Promise<{ r: any; inverse: { op: string; args: Record<string, unknown> } | null; hadPlan: boolean }> {
  const before = await prisma.nutritionPlan.findFirst({
    where: { userId }, orderBy: { generatedAt: 'desc' },
    select: { id: true, planJson: true, microTargetsJson: true, gutScoreJson: true, sourcesJson: true, generatedAt: true },
  });
  const r: any = await callApi(userId, 'POST', '/nutrition/plan/generate', {});
  const inverse = !r?.planId ? null
    : before ? { op: 'nutrition.restore_plan', args: { row: before, id: r.planId } }
    : { op: 'nutrition.remove_plan', args: { id: r.planId } };
  return { r, inverse, hadPlan: !!before };
}

defineOp({
  name: 'nutrition.generate_plan',
  run: async (userId) => {
    const { r, inverse } = await rebuildPlan(userId);
    return { result: { planId: r.planId, focus: (r.plan?.focusNutrients ?? []).map((f: any) => f.label) }, inverse, summary: 'New nutrition plan saved' };
  },
});
defineOp({
  name: 'nutrition.restore_plan',
  run: async (userId, args) => {
    const { id, ...row } = args.row as any;
    const data = { ...row, generatedAt: new Date(row.generatedAt) };
    const { count } = await prisma.nutritionPlan.updateMany({ where: { id: String(id), userId }, data });
    if (!count) await prisma.nutritionPlan.create({ data: { ...data, userId } });
    // Saved as its own row: take the new one away as well.
    if (args.id !== id) await prisma.nutritionPlan.deleteMany({ where: { id: String(args.id), userId } });
    cacheClearByPrefix(`nutrition_profile:${userId}`);
    return { inverse: null, summary: 'Previous nutrition plan is current again' };
  },
});
defineOp({
  name: 'nutrition.remove_plan',
  run: async (userId, args) => {
    await prisma.nutritionPlan.deleteMany({ where: { id: String(args.id), userId } });
    cacheClearByPrefix(`nutrition_profile:${userId}`);
    return { inverse: null, summary: 'Previous nutrition plan is current again' };
  },
});

// Plan changes from a Proposal card (P-04): targets, focus, supplements, gut
// targets and macros. Plan edits save a new plan row (the old one stays in
// history), so Undo removes the new row; macro edits restore the old macros.
async function planState(userId: string): Promise<PlanState & { generatedAt: Date | null; sources: unknown[]; dailyCalorieTarget: number | null }> {
  // Lazy: the plan service pulls in the RAG client, which needs OpenAI configured at import.
  const { latestNutritionPlan, starterPlanFor } = await import('../../services/nutritionPlanService.js');
  const [cur, u] = await Promise.all([
    latestNutritionPlan(userId),
    prisma.user.findUnique({ where: { id: userId }, select: { savedProgram: true, coachProfile: true, dailyCalorieTarget: true } }),
  ]);
  // No plan yet (never did the gut check-in): start from their deterministic
  // targets so focus nutrients, targets and supplements can still be set.
  const starter = cur ? null : await starterPlanFor(userId);
  // Macros: the program's, else the targets they set themselves (freestyle has no program).
  const fromProgram = parseJson<any>(u?.savedProgram, null)?.nutritionPlan?.macros ?? null;
  const own = fromProgram ? null : resolveTargets({ savedProgram: u?.savedProgram, coachProfile: u?.coachProfile, dailyCalorieTarget: u?.dailyCalorieTarget });
  const macros = fromProgram ?? (own ? { calories: own.calories, ...(own.proteinG != null ? { proteinG: own.proteinG } : {}), ...(own.carbsG != null ? { carbsG: own.carbsG } : {}), ...(own.fatG != null ? { fatG: own.fatG } : {}) } : null);
  return {
    plan: (cur?.plan as StoredPlan) ?? (starter?.plan as StoredPlan) ?? null, targets: cur?.targets ?? starter?.targets ?? null,
    generatedAt: cur?.generatedAt ?? (starter ? new Date() : null), sources: cur?.sources ?? [],
    macros, dailyCalorieTarget: u?.dailyCalorieTarget ?? null,
  };
}
defineOp({
  name: 'nutrition.plan.apply',
  run: async (userId, args) => {
    const st = await planState(userId);
    // Re-validated against the plan as it is now, not as it was when proposed.
    const changes = planChanges(st, args.changes as RequestedChange[]);
    const macro = Object.fromEntries(changes.filter((c) => c.kind === 'macro').map((c) => [c.field, c.to as number]));
    const planEdits = changes.filter((c) => c.kind !== 'macro');
    let planId: string | null = null;
    if (planEdits.length && st.plan && st.targets && st.generatedAt) {
      const next = applyChanges(st.plan, st.targets, planEdits, st.generatedAt);
      const row = await prisma.nutritionPlan.create({
        data: { userId, planJson: JSON.stringify(next.plan), microTargetsJson: JSON.stringify(next.targets), sourcesJson: JSON.stringify(st.sources) },
        select: { id: true },
      });
      planId = row.id;
    }
    if (Object.keys(macro).length) await applyMacroChange(userId, macro);
    cacheClearByPrefix(`nutrition_profile:${userId}`);
    const prevMacros = Object.keys(macro).length && st.macros ? Object.fromEntries(Object.keys(macro).map((k) => [k, (st.macros as any)[k]])) : null;
    return {
      result: { planId, changes: changes.map((c) => c.row) },
      inverse: { op: 'nutrition.plan.revert', args: { planId, macros: prevMacros, dailyCalorieTarget: st.dailyCalorieTarget } },
      summary: `Nutrition plan · ${changeSummary(changes)}`,
    };
  },
});
defineOp({
  name: 'nutrition.plan.revert',
  run: async (userId, args) => {
    if (args.planId) await prisma.nutritionPlan.deleteMany({ where: { id: String(args.planId), userId } });
    if (args.macros) {
      await applyMacroChange(userId, args.macros as any);
      await prisma.user.update({ where: { id: userId }, data: { dailyCalorieTarget: await flooredTarget(userId, args.dailyCalorieTarget) } });
    }
    cacheClearByPrefix(`nutrition_profile:${userId}`);
    return { inverse: null, summary: 'Nutrition plan restored' };
  },
});

// Gut & nutrition assessment as a Flow: one question per card.
interface Q { key: string; q: string; options: { label: string; value: unknown }[]; typeInstead?: boolean; set: (a: Record<string, any>, v: unknown) => void }
const Q: Q[] = [
  { key: 'mealsPerDay', q: 'How many times do you eat on a typical day?', options: [{ label: '1–2', value: 2 }, { label: '3', value: 3 }, { label: '4–5', value: 5 }, { label: '6 or more', value: 6 }], set: (a, v) => { a.mealsPerDay = v; } },
  { key: 'orderOutPerWeek', q: 'How often do you order takeout or eat out?', options: [{ label: 'Rarely', value: 0 }, { label: '1–2 a week', value: 2 }, { label: '3–5 a week', value: 4 }, { label: 'Most days', value: 7 }], set: (a, v) => { a.orderOutPerWeek = v; } },
  { key: 'bloating', q: 'How often do you feel bloated after eating?', options: [{ label: 'Never', value: 'never' }, { label: 'Sometimes', value: 'sometimes' }, { label: 'Often', value: 'often' }], set: (a, v) => { a.digestion = { ...(a.digestion ?? {}), bloating: v }; } },
  { key: 'regularity', q: 'Are you regular?', options: [{ label: 'Yes', value: 'regular' }, { label: 'Not really', value: 'irregular' }], set: (a, v) => { a.digestion = { ...(a.digestion ?? {}), regularity: v }; } },
  { key: 'intolerances', q: 'Any foods that bother you?', options: [{ label: 'None', value: [] }, { label: 'Dairy', value: ['dairy'] }, { label: 'Gluten', value: ['gluten'] }, { label: 'Beans or onions', value: ['legumes', 'onion'] }], typeInstead: true, set: (a, v) => { a.digestion = { ...(a.digestion ?? {}), intolerances: Array.isArray(v) ? v : String(v).split(',').map((s) => s.trim()).filter(Boolean).slice(0, 15) }; } },
  { key: 'afternoonCrashes', q: 'Do you crash in the afternoon?', options: [{ label: 'Most days', value: true }, { label: 'Rarely', value: false }], set: (a, v) => { a.energy = { ...(a.energy ?? {}), afternoonCrashes: v }; } },
  { key: 'caffeinePerDay', q: 'How much coffee or other caffeine a day?', options: [{ label: 'None', value: 0 }, { label: '1–2 drinks', value: 2 }, { label: '3–4', value: 4 }, { label: '5 or more', value: 5 }], set: (a, v) => { a.energy = { ...(a.energy ?? {}), caffeinePerDay: v }; } },
  { key: 'alcoholPerWeek', q: 'Drinks of alcohol a week?', options: [{ label: 'None', value: 0 }, { label: '1–3', value: 2 }, { label: '4–7', value: 6 }, { label: '8 or more', value: 10 }], set: (a, v) => { a.energy = { ...(a.energy ?? {}), alcoholPerWeek: v }; } },
  { key: 'sleepQualityLow', q: 'How do you usually sleep?', options: [{ label: 'Well', value: false }, { label: 'Badly', value: true }], set: (a, v) => { a.sleepQualityLow = v; } },
  { key: 'fermentedPerWeek', q: 'Fermented foods (yogurt, kefir, kimchi) a week?', options: [{ label: 'None', value: 0 }, { label: '1–2', value: 2 }, { label: '3–5', value: 4 }, { label: 'Daily', value: 7 }], set: (a, v) => { a.fermentedPerWeek = v; } },
  { key: 'dietaryStyle', q: 'How do you eat?', options: [{ label: 'Everything', value: 'omnivore' }, { label: 'Pescatarian', value: 'pescatarian' }, { label: 'Vegetarian', value: 'vegetarian' }, { label: 'Vegan', value: 'vegan' }], set: (a, v) => { a.dietaryStyle = v; } },
  { key: 'goals', q: 'What should food do for you most?', options: [{ label: 'More energy', value: ['energy'] }, { label: 'Calmer gut', value: ['gut_comfort'] }, { label: 'Better recovery', value: ['recovery'] }, { label: 'Better sleep', value: ['sleep'] }], set: (a, v) => { a.goals = v; } },
  { key: 'medicalFlags', q: 'Any diagnosed digestive condition?', options: [{ label: 'None', value: [] }, { label: 'IBS', value: ['ibs'] }, { label: 'Reflux', value: ['gerd'] }, { label: 'Coeliac or IBD', value: ['celiac_or_ibd'] }], typeInstead: true, set: (a, v) => { a.medicalFlags = Array.isArray(v) ? v : [String(v).slice(0, 120)]; } },
];
// Progress lives on the server (coachProfile.nutritionDraft), not only in the
// card: 20 Oct 2026 a user's question-1 card scrolled away, he asked again
// twice, and Anakin said "it's already on your screen" with nothing to show.
// Asking again now always brings the card back at the next unanswered question;
// answers given in plain chat count too (answer_nutrition_questions); and the
// last answer builds the plan and puts it on Fuel, with Undo.
interface Draft { answers: Record<string, any>; answered: string[]; done: [string, string][] }

/** Pure: the next question nobody has answered yet (-1 when all are). */
export function nextQuestion(answered: string[]): number {
  return Q.findIndex((q) => !answered.includes(q.key));
}

/** Pure: an answer in the user's words → the question's value (option label, or free text where allowed). */
export function answerValue(q: Q, text: string): { value: unknown; label: string } | null {
  const t = String(text ?? '').trim();
  if (!t) return null;
  const fold = (x: string) => x.toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  const opt = q.options.find((o) => fold(o.label) === fold(t));
  if (opt) return { value: opt.value, label: opt.label };
  return q.typeInstead ? { value: t, label: t } : null;
}

export const ASSESSMENT_QUESTIONS = Q;

function flowCard(step: number, d: Draft): CardDraft {
  const q = Q[step];
  return {
    fn: 'NTP-04', pattern: 'flow', rule: 'change_undo', meta: { label: 'Gut and nutrition' },
    step: { i: d.answered.length + 1, n: Q.length, done: d.done.slice(-3) },
    ask: { q: q.q, options: q.options.map((o) => o.label), typeInstead: !!q.typeInstead },
    actions: [{ id: 'pause', label: 'Pause', kind: 'secondary' }],
    pending: { answer: { op: 'assessment.answer', args: { step, answers: d.answers, answered: d.answered, done: d.done }, valueKey: 'value' }, actions: { pause: { kind: 'dismiss', line: 'Paused — tap Nutrition plan on Fuel, or say “carry on with my gut questions”' } } },
  };
}

const emptyDraft = (): Draft => ({ answers: {}, answered: [], done: [] });

async function loadDraft(userId: string): Promise<Draft> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { coachProfile: true } });
  const d = parseBlob(u?.coachProfile).nutritionDraft;
  return d && typeof d === 'object' ? { answers: d.answers ?? {}, answered: Array.isArray(d.answered) ? d.answered : [], done: Array.isArray(d.done) ? d.done : [] } : emptyDraft();
}

/** Older question cards stop taking answers: one live question at a time. */
async function retireQuestionCards(userId: string) {
  const live = await prisma.agentCard.findMany({ where: { userId, fn: 'NTP-04', pattern: 'flow', status: 'live' }, select: { id: true, payloadJson: true } });
  for (const c of live) {
    const card = JSON.parse(c.payloadJson);
    card.state = { status: 'replaced', line: 'Continued below', at: new Date().toISOString() };
    await prisma.agentCard.update({ where: { id: c.id }, data: { status: 'replaced', payloadJson: JSON.stringify(card) } });
  }
}

/** All answered: save the assessment, build the plan, put it on Fuel (Undo removes it, or brings the last one back). */
async function finishAssessment(userId: string, d: Draft): Promise<{ result: any; inverse: any; summary: string }> {
  await callApi(userId, 'POST', '/nutrition/assessment', d.answers);
  await mergeBlobKeys(userId, { nutritionDraft: null });
  const built = await rebuildPlan(userId).catch(() => null);
  const plan = built?.r;
  if (!built || !plan?.planId) {
    return { result: { nextCard: {
      fn: 'NTP-04', pattern: 'setting', rule: 'change_undo', meta: { label: 'Gut and nutrition · done' },
      rows: d.done.slice(-4).map(([k, v]) => ({ key: k, value: v })), note: 'Answers saved. The plan didn’t build just now — tap to try again.',
      actions: [{ id: 'build', label: 'Build my nutrition plan', kind: 'primary', client: { action: 'send_message', args: { text: 'Build my nutrition plan from my answers.' } } }],
    } as CardDraft }, inverse: null, summary: 'Gut assessment saved' };
  }
  const p = plan.plan ?? {};
  const focus: any[] = Array.isArray(p.focusNutrients) ? p.focusNutrients : [];
  const supps: any[] = Array.isArray(p.supplements) ? p.supplements : [];
  const nextCard: CardDraft = {
    fn: 'NTP-05', pattern: 'logged', rule: 'change_undo', meta: { label: 'Nutrition plan · on Fuel', open: { page: 'fuelplan' } },
    rows: [
      ...focus.slice(0, 4).map((f) => ({ key: String(f.label ?? f.key ?? 'Focus'), value: f.target != null ? `${f.target} ${f.unit ?? ''}`.trim() : '' })),
      ...supps.slice(0, 3).map((x) => ({ key: String(x.name ?? 'Supplement'), value: String(x.doseRange ?? x.dose ?? ''), ...(x.when ? { sub: String(x.when) } : {}) })),
    ],
    note: 'Built from your 13 answers and what you log. The Micronutrients page tracks it daily.',
    undoLine: built.hadPlan ? 'Undone — previous plan is back' : 'Undone — plan removed',
  };
  return { result: { nextCard, nextOwnsChange: true, focus: focus.map((f) => f.label) }, inverse: built.inverse, summary: 'Nutrition plan on Fuel' };
}

defineOp({
  name: 'assessment.answer',
  run: async (userId, args) => {
    const step = Number(args.step);
    const q = Q[step];
    const d: Draft = {
      answers: { ...(args.answers as Record<string, any>) },
      // Cards made before saved progress carry only the step.
      answered: [...((args.answered as string[] | undefined) ?? Q.slice(0, step).map((x) => x.key))],
      done: [...((args.done as [string, string][]) ?? [])],
    };
    const idx = typeof args.optionIndex === 'number' ? args.optionIndex : -1;
    const value = idx >= 0 && q.options[idx] ? q.options[idx].value : args.value;
    q.set(d.answers, value);
    if (!d.answered.includes(q.key)) d.answered.push(q.key);
    d.done.push([q.q.replace(/\?$/, ''), String(args.value)]);
    const next = nextQuestion(d.answered);
    if (next >= 0) {
      await mergeBlobKeys(userId, { nutritionDraft: { ...d, at: new Date().toISOString() } });
      return { result: { nextCard: flowCard(next, d) }, inverse: null, summary: `Answered · ${q.key}` };
    }
    return finishAssessment(userId, d);
  },
});
defineOp({ name: 'assessment.finish', run: async (userId, args) => finishAssessment(userId, args.draft as Draft) });

defineOp({
  name: 'weight.log',
  run: async (userId, args) => {
    const r = await logBodyWeight(userId, { date: String(args.date), weightKg: Number(args.weightKg), notes: args.notes ? String(args.notes) : undefined });
    await prisma.user.update({ where: { id: userId }, data: { weightKg: Number(args.weightKg) } }).catch(() => {});
    return { result: { entry: r.entry, warnings: r.warnings, moment: r.moment }, inverse: r.before ? { op: 'weight.restore', args: { row: r.before } } : { op: 'weight.remove_on', args: { date: String(args.date) } }, summary: `Weigh-in · ${String(args.display)}` };
  },
});
defineOp({ name: 'weight.restore', run: async (userId, args) => { await restoreBodyWeight(userId, args.row); return { inverse: null, summary: 'Weigh-in restored' }; } });
defineOp({ name: 'weight.remove_on', run: async (userId, args) => { await removeBodyWeightOn(userId, String(args.date)); return { inverse: null, summary: 'Weigh-in removed' }; } });
defineOp({
  name: 'weight.delete', undoMs: UNDO_DELETE_MS,
  run: async (userId, args) => {
    const row = await deleteBodyWeight(userId, String(args.id));
    if (!row) throw new Error('That weigh-in is already gone.');
    return { inverse: { op: 'weight.restore', args: { row } }, summary: `Removed weigh-in · ${dayLabel(row.date)}` };
  },
});
// Inline correction of a weigh-in value on the Logged card (user's unit).
defineOp({
  name: 'weight.edit',
  run: async (userId, args) => {
    const unit = (args.unit as 'metric' | 'imperial') ?? 'imperial';
    const kg = toKg(unit, Number(args.value));
    const r = await logBodyWeight(userId, { date: String(args.date), weightKg: kg });
    return { result: { display: bodyWeight(unit, kg) }, inverse: r.before ? { op: 'weight.restore', args: { row: r.before } } : null, summary: `Weigh-in corrected · ${bodyWeight(unit, kg)}` };
  },
});

defineOp({
  name: 'wellness.log',
  run: async (userId, args) => {
    const r = await upsertCheckin(userId, args.input as any);
    return { result: { checkin: r.checkin }, inverse: { op: 'wellness.revert', args: { date: (args.input as any).date, before: r.before } }, summary: `Check-in · sleep ${(args.input as any).sleepHours} h` };
  },
});
defineOp({ name: 'wellness.revert', run: async (userId, args) => { await revertCheckin(userId, String(args.date), args.before ?? null); return { inverse: null, summary: 'Check-in undone' }; } });

defineOp({
  name: 'memory.add',
  run: async (userId, args) => {
    const before = await readMemory(userId);
    const detail = await appendMemoryDetailed(userId, String(args.note), {
      pinned: typeof args.pinned === 'boolean' ? args.pinned : undefined,
      category: typeof args.category === 'string' ? args.category : undefined,
      subject: typeof args.subject === 'string' ? args.subject : undefined,
      replaces: typeof args.replaces === 'string' ? args.replaces : undefined,
    });
    cacheDelete(`userctx:${userId}`);
    return {
      result: { superseded: detail.superseded, category: detail.category, subject: detail.subject },
      inverse: { op: 'memory.set', args: { notes: before } },
      summary: `${detail.superseded.length ? 'Updated' : 'Noted'} · ${String(args.note).slice(0, 80)}`,
    };
  },
});
defineOp({
  name: 'memory.set',
  run: async (userId, args) => {
    const before = await readMemory(userId);
    await replaceMemory(userId, args.notes as string[]);
    cacheDelete(`userctx:${userId}`);
    return { inverse: { op: 'memory.set', args: { notes: before } }, summary: String(args.summary ?? 'Memory updated') };
  },
});

// ── Tools ────────────────────────────────────────────────────────────────────
export const HEALTH_TOOLS = [
  tool({
    name: 'read_nutrition_plan', kind: 'read', core: true, fn: 'NTP-01',
    description: 'The user’s nutrition targets (calories, protein, carbs, fat), why, projected weight change, and their gut / micronutrient plan if they have one.',
    input_schema: schema({}),
    receipt: () => ({ verb: 'Read', text: 'Nutrition plan' }),
    execute: async (_i, userId) => {
      const u = await prisma.user.findUnique({ where: { id: userId }, select: { savedProgram: true, coachProfile: true, dailyCalorieTarget: true } });
      const np = parseJson<any>(u?.savedProgram, null)?.nutritionPlan ?? null;
      // Freestyle (or no program): the targets they set themselves.
      const own = np?.macros ? null : resolveTargets(u ?? {});
      const macros = np?.macros ?? (own ? { calories: own.calories, proteinG: own.proteinG, carbsG: own.carbsG, fatG: own.fatG } : null);
      const gut: any = await callApi(userId, 'GET', '/nutrition/plan').catch(() => null);
      const focus = (gut?.plan?.focusNutrients ?? []).map((f: any) => ({ label: f.label, target: `${f.target} ${f.unit}` }));
      return {
        macros, macrosFrom: np?.macros ? 'program' : own ? 'your own targets' : null,
        rationale: np?.rationale ?? null, outcomes: np?.expectedOutcomes ?? null,
        gutPlan: gut ? { summary: gut.plan?.summary, focus: focus.map((f: any) => f.label), focusTargets: focus, supplements: (gut.plan?.supplements ?? []).map((x: any) => `${x.name} ${x.doseRange ?? x.dose ?? ''}${x.when ? ` · ${x.when}` : ''}`.trim()), generatedAt: gut.generatedAt } : null,
        tracks: 'The Fuel plan tracks these focus-nutrient targets and supplements daily; change them with propose_nutrition_plan_change.',
      };
    },
    card: (_i, r, ctx) => {
      if (!r.macros) return { fn: 'NTP-01', pattern: 'glance', rule: 'show', meta: { label: 'Targets' }, empty: 'No daily targets set yet — ask Anakin to set calories and protein.' };
      const wk = r.outcomes?.weeklyWeightChangeLb;
      return { fn: 'NTP-01', pattern: 'glance', rule: 'show', meta: { label: 'Daily targets', open: { page: 'fuel' } },
        hero: { value: num(r.macros.calories), unit: 'kcal' },
        rows: [{ key: 'Protein', value: r.macros.proteinG != null ? `${num(r.macros.proteinG)} g` : '—' }, { key: 'Carbs', value: r.macros.carbsG != null ? `${num(r.macros.carbsG)} g` : '—' }, { key: 'Fat', value: r.macros.fatG != null ? `${num(r.macros.fatG)} g` : '—' },
          ...(wk != null ? [{ key: 'Projected', value: `${wk > 0 ? '+' : '−'}${bodyWeight(ctx.unit, Math.abs(wk) * 0.45359237)} a week` }] : []),
          ...(r.gutPlan?.focus?.length ? [{ key: 'Focus nutrients', value: r.gutPlan.focus.slice(0, 3).join(', ') }] : [])],
        ...(r.rationale ? { why: String(r.rationale).slice(0, 220) } : {}),
        actions: [{ id: 'change', label: 'Change', kind: 'secondary', client: { action: 'send_message', args: { text: 'I want to change my macro targets.' } } }] };
    },
  }),
  tool({
    name: 'propose_macro_change', kind: 'propose', core: true, fn: 'NTP-02',
    description: 'Propose new daily targets the user asked for (absolute values: calories, proteinG, carbsG, fatG — only what changes). The card shows old → new and the projected weekly change; the user applies it. Undo restores the old targets.',
    input_schema: schema({ calories: { type: 'number' }, proteinG: { type: 'number' }, carbsG: { type: 'number' }, fatG: { type: 'number' }, why: { type: 'string' } }),
    receipt: () => ({ verb: 'Proposed', text: 'New targets' }),
    execute: async (input, userId) => {
      const u = await prisma.user.findUnique({ where: { id: userId }, select: { savedProgram: true, coachProfile: true, dailyCalorieTarget: true } });
      const np = parseJson<any>(u?.savedProgram, null)?.nutritionPlan;
      // No plan (freestyle): the user's own targets change instead — never "build a program first".
      const before: any = np?.macros ?? resolveTargets(u ?? {}) ?? {};
      const change = Object.fromEntries(['calories', 'proteinG', 'carbsG', 'fatG'].filter((k) => numOr(input[k]) != null).map((k) => [k, Math.round(numOr(input[k])!)]));
      if (!Object.keys(change).length) throw new Error('Say which targets to change.');
      if (!before.calories && change.calories == null) throw new Error('Set a calorie target first — say the number.');
      // The card shows the floor, not the request, when the request is below it.
      let floorNote: string | null = null;
      if (change.calories != null) {
        const { clampDailyCalories, floorProfileFor } = await import('../../services/nutritionSafety.js');
        const c = clampDailyCalories(change.calories, await floorProfileFor(prisma, userId));
        if (c.clamped) { change.calories = c.calories; floorNote = c.note; }
      }
      const kcal = (change.calories ?? before.calories) as number;
      // Maintenance measured from their weigh-ins + logs when possible (goals.ts), else the plan's estimate.
      const { goalInputs, projectionLine } = await import('./goals.js');
      const g = await goalInputs(userId).catch(() => null);
      const tdee = g?.maintenance.kcal ?? np?.expectedOutcomes?.tdee;
      // With a dated goal, the card says where this lands — the user sees what their numbers mean before applying.
      const projection = await projectionLine(userId, kcal);
      return { change, before, weeklyLb: tdee ? Math.round((((kcal - tdee) * 7) / 3500) * 10) / 10 : null, why: str(input.why), ...(projection ? { projection, tellUser: projection } : {}), ...(floorNote ? { floorNote, tellUser: floorNote } : {}) };
    },
    card: (_i, r, ctx) => ({
      fn: 'NTP-02', pattern: 'proposal', rule: 'propose', meta: { label: 'Proposed · nutrition plan', open: { page: 'fuelplan' } },
      diff: Object.keys(r.change).map((k) => ({ key: LABEL[k], from: `${num(r.before[k])}${UNIT[k]}`, to: `${num(r.change[k])}${UNIT[k]}` })),
      // One consequence line (P-04): the calorie-floor note, else the projected weekly change, else the reason.
      why: r.floorNote ? r.floorNote : r.projection ? r.projection : r.weeklyLb != null ? `Projected ${r.weeklyLb > 0 ? '+' : '−'}${bodyWeight(ctx.unit, Math.abs(r.weeklyLb) * 0.45359237)} a week.` : (r.why || undefined),
      actions: [{ id: 'apply', label: 'Apply', kind: 'primary' }, { id: 'keep', label: 'Keep', kind: 'secondary' }],
      entity: 'nutrition:targets',
      pending: { actions: { apply: { op: 'nutrition.set_macros', args: { change: r.change } }, keep: { kind: 'keep' } } },
    }),
  }),
  tool({
    name: 'start_nutrition_assessment', kind: 'set', fn: 'NTP-04',
    description: 'Start — or resume — the 13-question gut and nutrition assessment: one question per card, progress saved after every answer, and the last answer builds their nutrition plan and puts it on Fuel. Call it EVERY time they ask to start or carry on, even if a question card went up earlier — it brings the card back at the next unanswered question. Never say a card is already on their screen instead of calling it.',
    input_schema: schema({}),
    receipt: () => ({ verb: 'Started', text: 'Gut and nutrition questions' }),
    execute: async (_i, userId) => {
      const d = await loadDraft(userId);
      await retireQuestionCards(userId);
      const next = nextQuestion(d.answered);
      return { resumed: d.answered.length > 0, answered: d.answered.length, of: Q.length, showingQuestion: next < 0 ? 1 : d.answered.length + 1, _step: next < 0 ? 0 : next, _draft: next < 0 ? emptyDraft() : d };
    },
    card: (_i, r) => flowCard(r._step, r._draft),
  }),
  tool({
    name: 'answer_nutrition_questions', kind: 'set', fn: 'NTP-14',
    description: `Record gut and nutrition assessment answers the user gave in plain chat, so they aren't asked again ("I eat 4 times a day, takeout twice a week, dairy bothers me"). answers: { key: their answer } — an option label where one fits, else their words (only intolerances and medicalFlags take free text). Keys and options: ${Q.map((q) => `${q.key} (${q.options.map((o) => o.label).join(' | ')})`).join('; ')}. Shows the next unanswered question; when all 13 are in, it builds their plan and puts it on Fuel.`,
    input_schema: schema({ answers: { type: 'object', additionalProperties: { type: 'string' } } }, ['answers']),
    receipt: () => ({ verb: 'Saved', text: 'Gut and nutrition answers' }),
    execute: async (input, userId) => {
      const d = await loadDraft(userId);
      const given = (input.answers && typeof input.answers === 'object' ? input.answers : {}) as Record<string, unknown>;
      const saved: string[] = [];
      const unclear: string[] = [];
      for (const [key, raw] of Object.entries(given)) {
        const q = Q.find((x) => x.key === key);
        const a = q ? answerValue(q, String(raw)) : null;
        if (!q || !a) { unclear.push(key); continue; }
        q.set(d.answers, a.value);
        if (!d.answered.includes(q.key)) d.answered.push(q.key);
        d.done.push([q.q.replace(/\?$/, ''), a.label]);
        saved.push(q.key);
      }
      await retireQuestionCards(userId);
      const next = nextQuestion(d.answered);
      if (next < 0) {
        const fin = await executeOp(userId, 'assessment.finish', { draft: d });
        return { saved, unclear, done: true, planOnFuel: !!(fin.result as any)?.nextOwnsChange, _card: (fin.result as any)?.nextCard ?? null, _change: fin };
      }
      await mergeBlobKeys(userId, { nutritionDraft: { ...d, at: new Date().toISOString() } });
      return { saved, unclear, answered: d.answered.length, of: Q.length, nextQuestion: Q[next].q, _step: next, _draft: d };
    },
    card: (_i, r) => (r.done ? (r._card ?? null) : flowCard(r._step, r._draft)),
  }),
  tool({
    name: 'propose_nutrition_plan', kind: 'propose', fn: 'NTP-05',
    description: 'Build or refresh the user’s gut and micronutrient plan (focus nutrients, gut protocol, supplements, sources) from their assessment, diet and recent logs. Suggest the assessment first if they haven’t done it. Applies on tap; Undo brings the old plan back.',
    input_schema: schema({}),
    receipt: () => ({ verb: 'Proposed', text: 'Nutrition plan' }),
    execute: async (_i, userId) => {
      const u = await prisma.user.findUnique({ where: { id: userId }, select: { coachProfile: true } });
      const has = !!parseBlob(u?.coachProfile).nutrition;
      const cur: any = await callApi(userId, 'GET', '/nutrition/plan').catch(() => null);
      return { hasAssessment: has, current: cur ? (cur.plan?.focusNutrients ?? []).map((f: any) => f.label) : null };
    },
    card: (_i, r) => r.hasAssessment
      ? { fn: 'NTP-05', pattern: 'proposal', rule: 'propose', meta: { label: 'Proposed · nutrition plan', open: { page: 'fuelplan' } },
          diff: [{ key: 'Plan', from: r.current ? `Focus · ${r.current.slice(0, 3).join(', ')}` : 'None', to: 'Rebuilt from your answers and 7 days of logs' }],
          why: r.current ? 'It replaces your current plan — Undo brings that one back.' : 'Focus nutrients, a gut protocol and where food alone falls short, with sources.',
          actions: [{ id: 'apply', label: 'Apply', kind: 'primary' }, { id: 'keep', label: 'Keep', kind: 'secondary' }],
          entity: 'nutrition:plan',
          pending: { actions: { apply: { op: 'nutrition.generate_plan', args: {}, line: 'Applied' }, keep: { kind: 'keep' } } } }
      : { fn: 'NTP-05', pattern: 'glance', rule: 'show', meta: { label: 'Nutrition plan' }, empty: 'It builds from 13 quick questions first.', actions: [{ id: 'start', label: 'Answer the questions', kind: 'primary', client: { action: 'send_message', args: { text: 'Start my gut and nutrition questions.' } } }] },
  }),
  tool({
    name: 'propose_nutrition_plan_change', kind: 'propose', core: true, fn: 'NTP-13',
    description: 'Propose a change to the user’s nutrition plan — the way any nutrient advice you give becomes something they track. Works even if they never did the gut check-in (it starts a plan from their targets) and on freestyle. Use it for: a nutrient target ("raise my fiber target" → field "fiberG"), the focus nutrients ("focus on iron instead" → field "focus", to: the full new list), a supplement (field "supplement" with name; to: null drops it, to: { dose, when } adds or changes it), a gut target (field "plants" / "fermentedDays" / "upfMax") or daily macros (calories / proteinG / carbsG / fatG). Use ramp.weeks to step a target up gradually (fiber especially). Add one short consequence line when there is one (cost, comfort, timing), e.g. "+$9 a week". The card shows before → after; the user applies it, and Undo restores the old plan.',
    input_schema: schema({
      changes: { type: 'array', items: { type: 'object', properties: {
        field: { type: 'string' },
        to: { description: 'New value: a number, a list of nutrients for focus, { dose, when } for a supplement, or null to drop a supplement.' },
        name: { type: 'string', description: 'Supplement name, for field "supplement".' },
        ramp: { type: 'object', properties: { weeks: { type: 'number' } } },
      }, required: ['field'] } },
      consequence: { type: 'string', description: 'One short line, e.g. "+$9 a week" or "Expect more gas for a week".' },
    }, ['changes']),
    receipt: () => ({ verb: 'Proposed', text: 'Nutrition plan change' }),
    execute: async (input, userId) => {
      const st = await planState(userId);
      const changes: PlanChange[] = planChanges(st, (Array.isArray(input.changes) ? input.changes : []) as RequestedChange[]);
      // A calorie change against a dated goal says where it lands (goals.ts).
      const kcal = changes.find((c) => c.field === 'calories')?.to;
      const projection = typeof kcal === 'number' ? await (await import('./goals.js')).projectionLine(userId, kcal) : null;
      return { changes: changes.map((c) => ({ field: c.field, to: c.to, name: c.name, ramp: c.ramp ?? null })), diff: changes.map((c) => c.row), consequence: str(input.consequence), ...(projection ? { projection, tellUser: projection } : {}) };
    },
    card: (_i, r) => ({
      fn: 'NTP-13', pattern: 'proposal', rule: 'propose', meta: { label: 'Proposed · nutrition plan', open: { page: 'fuelplan' } },
      diff: r.diff,
      ...(r.projection ? { why: String(r.projection).slice(0, 220) } : r.consequence ? { why: String(r.consequence).slice(0, 120) } : {}),
      actions: [{ id: 'apply', label: 'Apply', kind: 'primary' }, { id: 'keep', label: 'Keep', kind: 'secondary' }],
      entity: 'nutrition:plan',
      pending: { actions: { apply: { op: 'nutrition.plan.apply', args: { changes: r.changes }, line: 'Applied' }, keep: { kind: 'keep' } } },
    }),
  }),
  tool({
    name: 'read_micro_status', kind: 'read', fn: 'NTP-06',
    description: 'Micronutrients for a day (default today) against targets: each nutrient’s % of target and status, focus nutrients first.',
    input_schema: schema({ date: { type: 'string' } }),
    receipt: () => ({ verb: 'Computed', text: 'Micronutrients' }),
    execute: async (input, userId) => callApi(userId, 'GET', `/nutrition/micros/daily${/^\d{4}-\d{2}-\d{2}$/.test(str(input.date)) ? `?date=${str(input.date)}` : ''}`),
    card: (_i, r: any) => {
      const list = [...(r.nutrients ?? [])].sort((a: any, b: any) => Number(b.focus) - Number(a.focus) || a.pct - b.pct).slice(0, 8);
      if (!r.mealsLogged) return { fn: 'NTP-06', pattern: 'glance', rule: 'show', meta: { label: 'Micronutrients' }, empty: 'Log a meal and your nutrients fill in.' };
      return { fn: 'NTP-06', pattern: 'glance', rule: 'show', meta: { label: 'Micronutrients · today', open: { page: 'micros' } },
        bars: { v: list.map((n: any) => Math.min(150, n.pct)), labels: list.map((n: any) => n.label), hi: list.findIndex((n: any) => n.status !== 'ok') },
        rows: list.map((n: any) => ({ key: n.label, value: `${n.pct}%`, sub: `${num(n.actual, 1)} of ${num(n.target, 1)} ${n.unit}${n.direction === 'limit' ? ' limit' : ''}`, mark: n.status === 'ok' ? undefined : 'chg' as const })),
        note: 'Estimates, ±30%.' };
    },
  }),
  tool({
    name: 'read_gut_week', kind: 'read', fn: 'NTP-07',
    description: 'The 7-day gut score: fiber, plant variety (count toward 30), fermented foods, ultra-processed foods and meal rhythm.',
    input_schema: schema({}),
    receipt: () => ({ verb: 'Computed', text: 'Gut week' }),
    execute: async (_i, userId) => callApi(userId, 'GET', '/nutrition/gut/week'),
    card: (_i, r: any) => ({ fn: 'NTP-07', pattern: 'glance', rule: 'show', meta: { label: `Gut week · ${r.days} ${r.days === 1 ? 'day' : 'days'} logged`, open: { page: 'gut' } },
      hero: { value: String(r.overall ?? '—'), unit: 'of 100' },
      rows: [{ key: 'Plants this week', value: `${r.plantCount} of ${r.plantTarget}` }, ...(r.pillars ?? []).map((p: any) => ({ key: p.label, value: `${p.score}`, sub: p.detail, mark: p.status === 'ok' ? undefined : 'chg' as const }))],
      note: 'Estimates, ±30%.' }),
  }),
  tool({
    name: 'read_nutrition_profile', kind: 'read', fn: 'NTP-08',
    description: 'How the user’s diet affects their body. view: overview (systems — recovery, energy, sleep, mood, cognition — and the top food move), system (one system’s drivers; pass systemId), nutrient (one nutrient: current vs target, why, sources; pass key), meal (per-ingredient breakdown; pass mealId), trend (coverage over 7 or 30 days). range today | 7d | 30d.',
    input_schema: schema({ view: { type: 'string', enum: ['overview', 'system', 'nutrient', 'meal', 'trend'] }, range: { type: 'string', enum: ['today', '7d', '30d'] }, systemId: { type: 'string' }, key: { type: 'string' }, mealId: { type: 'string' } }),
    receipt: (i) => ({ verb: 'Computed', text: i.view === 'nutrient' ? `Nutrient · ${str(i.key)}` : i.view === 'system' ? `System · ${str(i.systemId)}` : 'Diet and your body' }),
    execute: async (input, userId) => {
      const range = ['today', '7d', '30d'].includes(str(input.range)) ? str(input.range) : '7d';
      const view = str(input.view) || 'overview';
      const path = view === 'system' ? `/nutrition-profile/effect/${encodeURIComponent(str(input.systemId))}?range=${range}`
        : view === 'nutrient' ? `/nutrition-profile/nutrient/${encodeURIComponent(str(input.key))}?range=${range}`
        : view === 'meal' ? `/nutrition-profile/meal/${encodeURIComponent(str(input.mealId))}`
        : view === 'trend' ? `/nutrition-profile/trend?range=${range === 'today' ? '7d' : range}`
        : `/nutrition-profile?range=${range}`;
      return { view, range, data: await callApi(userId, 'GET', path) };
    },
    card: (_i, r): CardDraft => {
      const d: any = r.data;
      if (r.view === 'overview') {
        if (!d.hasData) return { fn: 'NTP-08', pattern: 'glance', rule: 'show', meta: { label: 'Diet and your body' }, empty: 'Log a few meals and this fills in.' };
        return { fn: 'NTP-08', pattern: 'glance', rule: 'show', meta: { label: `Diet and your body · ${r.range === 'today' ? 'today' : r.range}`, open: { page: 'systems' } }, hero: { value: String(d.profileScore ?? '—'), unit: 'score' },
          rows: (d.systems ?? []).map((s: any) => ({ key: s.name, value: String(s.score), sub: s.driver })), ...(d.topMove ? { why: `${d.topMove.title}. ${d.topMove.mechanism}` } : {}) };
      }
      if (r.view === 'system') return { fn: 'NTP-08', pattern: 'glance', rule: 'show', meta: { label: d.name ?? 'System', open: { page: 'sys', params: { id: d.systemId } } }, hero: { value: String(d.score ?? '—'), unit: 'score' }, rows: (d.drivers ?? []).slice(0, 6).map((x: any) => ({ key: x.label, value: `${x.pct}%`, mark: x.status === 'ok' ? undefined : 'chg' as const })), ...(d.summary ? { why: d.summary } : {}) };
      if (r.view === 'nutrient') return { fn: 'NTP-09', pattern: 'glance', rule: 'show', meta: { label: d.label ?? 'Nutrient', open: { page: 'mic', params: { key: d.key } } }, hero: { value: `${d.pct ?? '—'}%`, unit: 'of target' }, rows: [{ key: 'Now', value: `${d.current} ${d.unit}` }, { key: 'Target', value: `${d.target} ${d.unit}` }, ...(d.sources ?? []).slice(0, 4).map((s: any) => ({ key: s.food, value: s.amount }))], ...(d.why ? { why: String(d.why).slice(0, 240) } : {}) };
      if (r.view === 'meal') return { fn: 'NTP-11', pattern: 'glance', rule: 'show', meta: { label: d.name ?? 'Meal' }, rows: (d.ingredients ?? []).slice(0, 10).map((x: any) => ({ key: x.name, value: (x.chips ?? []).slice(0, 2).join(', ') || '—' })) };
      return { fn: 'NTP-12', pattern: 'glance', rule: 'show', meta: { label: `Coverage · ${d.range}` }, line: (d.series ?? []).map((x: any) => x.coveragePct ?? 0), rows: (d.consistency ?? []).slice(0, 5).map((x: any) => ({ key: x.label, value: `${x.pctDaysOnTarget}% of days` })) };
    },
  }),
  tool({
    name: 'read_food_recommendations', kind: 'read', fn: 'NTP-10',
    description: 'Up to 8 foods that would close the user’s nutrient gaps, each with a serving and why. The card can log one.',
    input_schema: schema({ range: { type: 'string', enum: ['today', '7d', '30d'] } }),
    receipt: () => ({ verb: 'Computed', text: 'Foods for your gaps' }),
    execute: async (input, userId) => {
      const ctx = await ctxOf(userId);
      const d: any = await callApi(userId, 'GET', `/nutrition-profile/recommendations?range=${['today', '7d', '30d'].includes(str(input.range)) ? str(input.range) : '7d'}`);
      return { recs: (d.recommendations ?? []).slice(0, 6), date: ctx.today };
    },
    card: (_i, r) => r.recs.length
      ? { fn: 'NTP-10', pattern: 'glance', rule: 'show', meta: { label: 'Foods to close your gaps' },
          rows: r.recs.map((x: any, i: number) => ({ key: x.name, value: x.serving, sub: x.gain ?? x.mechanism, action: `log${i}` })),
          actions: r.recs.slice(0, 4).map((x: any, i: number) => ({ id: `log${i}`, label: `Log ${x.name}`.slice(0, 32), kind: 'secondary' as const, client: { action: 'send_message' as const, args: { text: `Log ${x.prefill?.name ?? x.name}.` } } })) }
      : { fn: 'NTP-10', pattern: 'glance', rule: 'show', meta: { label: 'Foods to close your gaps' }, empty: 'No gaps to close — nice.' },
  }),

  // ── Body weight ──
  tool({
    name: 'log_body_weight', kind: 'log', core: true, fn: 'BW-01',
    description: 'Log a weigh-in (one per day — a second one that day replaces the first) with unit = the unit they used. Log it the moment they say it. A weight far from their last one is questioned first: ask, then call again with confirmed: true.',
    input_schema: schema({ weight: { type: 'number' }, unit: UNIT_FIELD, date: { type: 'string' }, notes: { type: 'string' }, confirmed: { type: 'boolean' } }, ['weight']),
    receipt: (i) => ({ verb: 'Logged', text: `Weigh-in · ${i.weight}` }),
    execute: async (input, userId) => {
      const ctx = await ctxOf(userId);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(str(input.date)) ? str(input.date) : ctx.today;
      const unit = unitArg(input.unit, ctx.unit);
      const kg = toKg(unit, Number(input.weight));
      if (input.confirmed !== true) {
        const last = await prisma.bodyWeightLog.findFirst({ where: { userId, date: { not: date } }, orderBy: { date: 'desc' }, select: { weightKg: true } });
        const u = last ? null : await prisma.user.findUnique({ where: { id: userId }, select: { weightKg: true } });
        const q = implausibleBodyWeight(kg, last?.weightKg ?? u?.weightKg ?? null, unit);
        if (q) return { notSaved: true, ask: q, date, weightKg: kg };
      }
      const change = await executeOp(userId, 'weight.log', { date, weightKg: kg, notes: str(input.notes) || null, display: bodyWeight(ctx.unit, kg) });
      const r = change.result as any;
      return { logged: change.summary, date, weightKg: kg, warnings: r.warnings, _change: change };
    },
    card: async (_i, r, ctx) => {
      if (r?.notSaved) return null;
      const logs = await prisma.bodyWeightLog.findMany({ where: { userId: ctx.userId, date: { gte: shiftDate(r.date, -13), lte: r.date } }, orderBy: { date: 'asc' }, select: { date: true, weightKg: true } });
      const last7 = logs.filter((l) => l.date > shiftDate(r.date, -7)).map((l) => l.weightKg ?? 0).filter(Boolean);
      const prev7 = logs.filter((l) => l.date <= shiftDate(r.date, -7)).map((l) => l.weightKg ?? 0).filter(Boolean);
      const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
      const a7 = avg(last7), p7 = avg(prev7);
      return {
        fn: 'BW-01', pattern: 'logged', rule: 'log_undo', meta: { label: `Weigh-in · ${r.date === ctx.today ? 'today' : dayLabel(r.date)}`, open: { page: 'body' } },
        rows: [{ key: 'Weight', value: bodyWeight(ctx.unit, r.weightKg), editable: { field: 'w', kind: 'number' } }, ...(a7 ? [{ key: '7-day average', value: bodyWeight(ctx.unit, a7) }] : [])],
        line: logs.map((l) => Math.round((kgTo(ctx.unit, l.weightKg ?? 0) ?? 0) * 10) / 10),
        ...(a7 && p7 ? { note: `${a7 < p7 ? 'Down' : 'Up'} ${bodyWeight(ctx.unit, Math.abs(a7 - p7))} on the week.` } : {}),
        ...(r.warnings?.length ? { why: r.warnings[0] } : {}),
        pending: { edits: { w: { op: 'weight.edit', args: { date: r.date, unit: ctx.unit }, valueKey: 'value', parse: 'number' } } },
        undoLine: 'Undone — weigh-in removed',
      };
    },
  }),
  tool({
    name: 'read_body_weight_trend', kind: 'read', core: true, fn: 'BW-02',
    description: 'Body-weight trend over a window (default 30 days, up to 180): weigh-ins, weekly change, projection.',
    input_schema: schema({ days: { type: 'number' } }),
    receipt: () => ({ verb: 'Pulled', text: 'Weight trend' }),
    execute: async (input, userId) => {
      const ctx = await ctxOf(userId);
      const days = Math.min(180, Math.max(7, Math.round(numOr(input.days, 30)!)));
      const logs = await prisma.bodyWeightLog.findMany({ where: { userId, date: { gte: shiftDate(ctx.today, -days) } }, orderBy: { date: 'asc' }, select: { id: true, date: true, weightKg: true } });
      const pts = logs.filter((l) => l.weightKg);
      let perWeekKg: number | null = null;
      if (pts.length >= 4) {
        const n = pts.length, xs = pts.map((p) => new Date(p.date).getTime() / 86400000), ys = pts.map((p) => p.weightKg!);
        const mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
        const slope = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / Math.max(1e-9, xs.reduce((a, x) => a + (x - mx) ** 2, 0));
        perWeekKg = slope * 7;
      }
      const u = await prisma.user.findUnique({ where: { id: userId }, select: { goalWeightKg: true } });
      return { days, entries: pts.map((p) => ({ id: p.id, date: p.date, weightKg: p.weightKg })), perWeekKg, goalWeightKg: u?.goalWeightKg ?? null };
    },
    card: (_i, r, ctx) => {
      if (!r.entries.length) return { fn: 'BW-02', pattern: 'glance', rule: 'show', meta: { label: 'Weight' }, empty: 'No weigh-ins yet.', rows: [{ key: 'Log today', value: ctx.unit === 'metric' ? 'kg' : 'lb', editable: { field: 'w', kind: 'number' } }], pending: { edits: { w: { op: 'weight.edit', args: { date: ctx.today, unit: ctx.unit }, valueKey: 'value', parse: 'number' } } } };
      const last = r.entries[r.entries.length - 1];
      return {
        fn: 'BW-02', pattern: 'glance', rule: 'show', meta: { label: `Weight · ${r.days} days`, open: { page: 'body' } },
        hero: { value: bodyWeight(ctx.unit, last.weightKg).replace(/ (kg|lb)$/, ''), unit: ctx.unit === 'metric' ? 'kg' : 'lb', ...(r.perWeekKg != null ? { delta: `${r.perWeekKg < 0 ? '−' : '+'}${(kgTo(ctx.unit, Math.abs(r.perWeekKg)) ?? 0).toFixed(1)} a week` } : {}) },
        line: r.entries.map((e: any) => Math.round((kgTo(ctx.unit, e.weightKg) ?? 0) * 10) / 10),
        rows: [{ key: 'Weigh-ins', value: String(r.entries.length) }, ...(r.goalWeightKg ? [{ key: 'Goal', value: bodyWeight(ctx.unit, r.goalWeightKg) }] : [])],
      };
    },
  }),
  tool({
    name: 'delete_body_weight', kind: 'confirm', fn: 'BW-03',
    description: 'Remove a weigh-in (by date, default the latest). Undo for 30 seconds.',
    input_schema: schema({ date: { type: 'string' } }),
    receipt: () => ({ verb: 'Read', text: 'Weigh-in to remove' }),
    execute: async (input, userId) => {
      const row = /^\d{4}-\d{2}-\d{2}$/.test(str(input.date))
        ? await prisma.bodyWeightLog.findFirst({ where: { userId, date: str(input.date) } })
        : await prisma.bodyWeightLog.findFirst({ where: { userId }, orderBy: { date: 'desc' } });
      if (!row) throw new Error('No weigh-in on that date.');
      const ctx = await ctxOf(userId);
      return { id: row.id, date: row.date, display: bodyWeight(ctx.unit, row.weightKg) };
    },
    card: (_i, r) => ({ fn: 'BW-03', pattern: 'confirm', rule: 'confirm_delete', meta: { label: 'Remove weigh-in' }, lose: { items: [`${r.display} on ${dayLabel(r.date)}`] },
      actions: [{ id: 'delete', label: 'Remove', kind: 'destructive' }, { id: 'keep', label: 'Keep', kind: 'cancel' }],
      pending: { actions: { delete: { op: 'weight.delete', args: { id: r.id }, status: 'deleted', line: 'Removed · Undo' }, keep: { kind: 'keep' } } } }),
  }),

  // ── Wellness ──
  tool({
    name: 'log_wellness', kind: 'log', core: true, fn: 'WEL-01',
    description: 'Log a check-in (one per day; a second replaces the first): sleepHours, mood 1–5, energy 1–5, stress 1–10 (1–3 fresh, 4–6 moderate, 7–10 fatigued). Save only what they told you — leave out anything they did not say; never estimate it from another answer. If they haven’t given sleep, ask with ask_checkin instead.',
    input_schema: schema({ sleepHours: { type: 'number' }, mood: { type: 'number' }, energy: { type: 'number' }, stress: { type: 'number' }, date: { type: 'string' } }, ['sleepHours']),
    receipt: () => ({ verb: 'Logged', text: 'Check-in' }),
    execute: async (input, userId) => {
      const ctx = await ctxOf(userId);
      const clamp = (v: unknown, lo: number, hi: number, d: number) => Math.min(hi, Math.max(lo, Math.round(numOr(v, d)!)));
      // Only what was said: an answer not given stays empty (null), never a middle-of-the-scale guess.
      const opt = (v: unknown, lo: number, hi: number) => (numOr(v, null) == null ? null : clamp(v, lo, hi, lo));
      const inputRow = { date: /^\d{4}-\d{2}-\d{2}$/.test(str(input.date)) ? str(input.date) : ctx.today, sleepHours: Math.min(24, Math.max(0, numOr(input.sleepHours, 7)!)), mood: opt(input.mood, 1, 5), energy: opt(input.energy, 1, 5), stress: opt(input.stress, 1, 10) };
      const change = await executeOp(userId, 'wellness.log', { input: inputRow });
      return { logged: change.summary, ...inputRow, _change: change };
    },
    card: (_i, r) => ({ fn: 'WEL-01', pattern: 'logged', rule: 'log_undo', meta: { label: 'Check-in', open: { page: 'you' } },
      rows: [{ key: 'Sleep', value: `${num(r.sleepHours, 1)} h` }, ...(r.energy != null ? [{ key: 'Energy', value: `${r.energy} of 5` }] : []), ...(r.mood != null ? [{ key: 'Mood', value: `${r.mood} of 5` }] : []), ...(r.stress != null ? [{ key: 'Stress', value: `${r.stress} of 10` }] : [])],
      ...(r.sleepHours < 6 ? { actions: [{ id: 'lighter', label: 'Go easier today', kind: 'secondary', client: { action: 'send_message', args: { text: 'I slept badly. Make today lighter.' } } }] } : {}), undoLine: 'Undone — check-in removed' }),
  }),
  tool({
    name: 'ask_checkin', kind: 'read', fn: 'WEL-01',
    description: 'Ask how the user slept as tap choices (before a session when there’s no check-in). Their answer comes back as their next message. Once a day at most: if they checked in or were already asked today, it returns skipped — don\'t ask in words either.',
    input_schema: schema({}),
    receipt: () => ({ verb: 'Checked', text: 'No check-in today' }),
    execute: async (_input, userId) => {
      const ctx = await ctxOf(userId);
      const { markSleepAsked, sleepAskAllowed, sleepAskedOn, watchSleepMinutes } = await import('../../services/sleepAsk.js');
      const [askedOn, last] = await Promise.all([sleepAskedOn(userId), prisma.wellnessCheckin.findFirst({ where: { userId, date: ctx.today }, select: { id: true } })]);
      if (!sleepAskAllowed(askedOn ? { sleepAskedOn: askedOn } : {}, ctx.today, !!last)) return { skipped: last ? 'They already checked in today.' : 'Already asked about sleep today — don\'t ask again.' };
      if (await watchSleepMinutes(userId, ctx.today).catch(() => null)) return { skipped: 'Their watch recorded last night\'s sleep. Read it with read_recovery instead of asking.' };
      await markSleepAsked(userId, ctx.today);
      return { ok: true };
    },
    card: (_i, r) => r?.skipped ? null : ({ fn: 'WEL-01', pattern: 'ask', rule: 'show', ask: { q: 'How did you sleep?', options: ['Under 6 hours', '6–7 hours', '7 or more'], typeInstead: true }, why: 'A short night makes today a lighter day, not a test.', pending: { answer: { asMessage: 'I slept {answer} last night.' } } }),
  }),
  tool({
    name: 'read_wellness', kind: 'read', core: true, fn: 'WEL-02',
    description: 'Recent check-ins (default 14): sleep, energy, mood, stress (stress is 1–10).',
    input_schema: schema({ limit: { type: 'number' } }),
    receipt: () => ({ verb: 'Pulled', text: 'Check-ins' }),
    refine: (r) => r?.checkins?.[0] ? `Wellness — sleep ${r.checkins[0].sleepHours} h` : null,
    execute: async (input, userId) => ({ checkins: await prisma.wellnessCheckin.findMany({ where: { userId }, orderBy: { date: 'desc' }, take: Math.min(30, Math.max(1, numOr(input.limit, 14)!)), select: { date: true, sleepHours: true, energy: true, mood: true, stress: true } }) }),
    card: (_i, r) => {
      const c = [...r.checkins].reverse();
      if (!c.length) return { fn: 'WEL-02', pattern: 'glance', rule: 'show', meta: { label: 'Check-ins' }, empty: 'No check-ins yet.' };
      const avg = (k: string) => c.reduce((n: number, x: any) => n + x[k], 0) / c.length;
      return { fn: 'WEL-02', pattern: 'glance', rule: 'show', meta: { label: `Check-ins · ${plural(c.length, 'day')}` }, hero: { value: num(avg('sleepHours'), 1), unit: 'h sleep a night' },
        bars: { v: c.map((x: any) => x.sleepHours), labels: c.map((x: any) => dayLabel(x.date).slice(0, 3)), hi: c.findIndex((x: any) => x.sleepHours < 6) },
        rows: [{ key: 'Energy', value: `${num(avg('energy'), 1)} of 5` }, { key: 'Stress', value: `${num(avg('stress'), 1)} of 10` }] };
    },
  }),

  // ── Memory ──
  tool({
    name: 'read_memory', kind: 'read', fn: 'MEM-01',
    description: 'What you (Anakin) remember about the user — durable notes. Each can be forgotten from the card.',
    input_schema: schema({}),
    receipt: () => ({ verb: 'Read', text: 'What I remember' }),
    execute: async (_i, userId) => ({ notes: await readMemory(userId) }),
    card: (_i, r) => {
      const notes = [...(r.notes as string[])].reverse().slice(0, 12);
      if (!notes.length) return { fn: 'MEM-01', pattern: 'glance', rule: 'show', meta: { label: 'What I remember' }, empty: 'Nothing yet. Tell me anything worth keeping.' };
      return { fn: 'MEM-01', pattern: 'glance', rule: 'show', meta: { label: 'What I remember', open: { page: 'memory' } },
        rows: notes.map((n, i) => ({ key: n, action: `forget${i}` })),
        actions: notes.slice(0, 6).map((n, i) => ({ id: `forget${i}`, label: `Forget: ${n}`.slice(0, 40), kind: 'secondary' as const })),
        pending: { actions: Object.fromEntries(notes.map((n, i) => [`forget${i}`, { op: 'memory.set', args: { notes: (r.notes as string[]).filter((x) => x !== n), summary: `Forgot · ${n.slice(0, 60)}` }, line: `Forgot · ${n.slice(0, 40)}` }])) } };
    },
  }),
  tool({
    name: 'remember', kind: 'log', core: true, fn: 'MEM-02',
    description: 'Save a durable fact about the user (a goal, injury, diet, preference, equipment, schedule) in third person — complete, with every number, date and dose they gave (up to ~2,000 characters; longer is split, never cut). pinned: true for things that must never be forgotten: event / weigh-in dates and weight classes, injuries and surgeries, allergies, medical constraints, an outside coach’s plan. Pass replaces (text of the older note) when updating a changed fact so the stale version is superseded.',
    input_schema: schema({
      note: { type: 'string' },
      pinned: { type: 'boolean' },
      category: { type: 'string', enum: [...MEMORY_CATEGORIES] },
      subject: { type: 'string' },
      replaces: { type: 'string' },
    }, ['note']),
    receipt: (i) => ({ verb: 'Noted', text: str(i.note).slice(0, 60) }),
    execute: async (input, userId) => {
      const note = str(input.note).slice(0, 12_000);
      if (!note) throw new Error('Nothing to remember.');
      const change = await executeOp(userId, 'memory.add', {
        note,
        ...(typeof input.pinned === 'boolean' ? { pinned: input.pinned } : {}),
        ...(str(input.category) ? { category: str(input.category) } : {}),
        ...(str(input.subject) ? { subject: str(input.subject) } : {}),
        ...(str(input.replaces) ? { replaces: str(input.replaces) } : {}),
      });
      const detail = (change.result as { superseded?: string[]; category?: string } | undefined) ?? {};
      // Instruction-like notes are kept for the user to see but never enter the prompt (memory.ts).
      if (looksLikeInstruction(note)) return { saved: note, flagged: true, note: 'Saved for the user to review only. Notes are facts, not instructions — it will not be used in future prompts.', _change: change };
      return {
        saved: note,
        ...(detail.category ? { category: detail.category } : {}),
        ...(detail.superseded?.length ? { superseded: detail.superseded } : {}),
        _change: change,
      };
    },
    card: (_i, r) => ({
      fn: 'MEM-02', pattern: 'logged', rule: r.superseded?.length ? 'change_undo' : 'log_undo',
      meta: { label: r.superseded?.length ? 'Updated memory' : 'Noted', open: { page: 'memory' } },
      rows: [
        ...(Array.isArray(r.superseded) ? r.superseded.map((s: string) => ({ key: s, mark: 'del' as const })) : []),
        { key: r.saved, ...(r.superseded?.length ? { mark: 'add' as const } : {}) },
      ],
      undoLine: r.superseded?.length ? 'Undone — previous note restored' : 'Undone — forgotten',
    }),
  }),
  tool({
    name: 'search_chat_history', kind: 'read', core: true, fn: 'MEM-06',
    description: 'Look up what was said in your chats with the user, any day back (about 90 days): their exact words, numbers, a plan or program they pasted, what you agreed. words: keywords or topic (ranked with fitness/injury synonyms); from / to: YYYY-MM-DD. Use it before saying you don’t know something they told you earlier, or when the running notes are too short.',
    input_schema: schema({ words: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, limit: { type: 'number' } }),
    receipt: (i) => ({ verb: 'Searched', text: `Our chats${str(i.words) ? ` · “${str(i.words).slice(0, 40)}”` : ''}` }),
    execute: async (input, userId) => {
      const { searchStoredChatHistory } = await import('../conversation.js');
      const day = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(str(v)) ? str(v) : null);
      const hits = await searchStoredChatHistory(userId, str(input.words), day(input.from), day(input.to), Math.min(30, Math.max(1, numOr(input.limit) ?? 12)));
      return hits.length ? { found: hits.length, messages: hits.map((h) => ({ at: h.at, who: h.role === 'user' ? 'them' : 'you', text: h.text })) } : { found: 0, note: 'Nothing matched — try fewer or different words, or a wider date range.' };
    },
    card: () => null, // a lookup for the reply, not something to show
  }),
  tool({
    name: 'forget', kind: 'log', fn: 'MEM-03',
    description: 'Forget or correct something you remembered ("forget that I have a bad knee", "I don’t train mornings any more"). Pass the text to match; pass replaceWith to correct it instead.',
    input_schema: schema({ match: { type: 'string' }, replaceWith: { type: 'string' } }, ['match']),
    receipt: (i) => ({ verb: 'Forgot', text: str(i.match).slice(0, 60) }),
    execute: async (input, userId) => {
      const notes = await readMemory(userId);
      const q = str(input.match).toLowerCase();
      const words = q.split(/\s+/).filter((w) => w.length > 3);
      const hits = notes.filter((n) => n.toLowerCase().includes(q) || (words.length && words.every((w) => n.toLowerCase().includes(w))));
      if (!hits.length) return { notFound: true, notes };
      const next = notes.filter((n) => !hits.includes(n));
      const replacementRaw = str(input.replaceWith).slice(0, 12_000);
      if (replacementRaw) {
        const keepPin = hits.some(isPinned) && !isPinned(replacementRaw);
        for (const part of splitNote(replacementRaw.replace(/^\[pinned\]\s*/, ''))) {
          next.push(`${keepPin || isPinned(replacementRaw) ? PINNED_PREFIX : ''}${part}`);
        }
      }
      const change = await executeOp(userId, 'memory.set', { notes: next, summary: `${replacementRaw ? 'Corrected' : 'Forgot'} · ${hits[0].slice(0, 60)}` });
      return { forgot: hits, replacedWith: replacementRaw || null, _change: change };
    },
    card: (_i, r) => r.notFound
      ? { fn: 'MEM-03', pattern: 'glance', rule: 'show', meta: { label: 'What I remember' }, empty: 'I don’t have that saved.' }
      : { fn: 'MEM-03', pattern: 'logged', rule: 'change_undo', meta: { label: r.replacedWith ? 'Corrected' : 'Forgotten', open: { page: 'memory' } }, rows: [...r.forgot.map((n: string) => ({ key: n, mark: 'del' as const })), ...(r.replacedWith ? [{ key: r.replacedWith, mark: 'add' as const }] : [])], undoLine: 'Undone — remembered again' },
  }),

  // ── Streaks ──
  tool({
    name: 'read_streaks', kind: 'read', fn: 'STK-01',
    description: 'The user’s workout and food-logging streaks, longest streaks, streak freezes left, and this week’s active days.',
    input_schema: schema({}),
    receipt: () => ({ verb: 'Read', text: 'Streaks' }),
    execute: async (_i, userId) => {
      const u = await prisma.user.findUnique({ where: { id: userId }, select: { currentStreak: true, longestStreak: true, nutritionStreak: true, longestNutritionStreak: true, streakFreezes: true, lastWorkoutDate: true, lastNutritionLogDate: true } });
      const ctx = await ctxOf(userId);
      const week = await prisma.activityLog.findMany({ where: { userId, date: { gte: shiftDate(ctx.today, -6) } }, select: { date: true } });
      return { ...u, activeDaysThisWeek: new Set(week.map((w) => w.date)).size };
    },
    card: (_i, r) => ({ fn: 'STK-01', pattern: 'glance', rule: 'show', meta: { label: 'Streaks', open: { page: 'streak' } }, hero: { value: String(r.currentStreak ?? 0), unit: `day${r.currentStreak === 1 ? '' : 's'} training` },
      rows: [{ key: 'Food logging', value: `${r.nutritionStreak ?? 0} days` }, { key: 'Longest training streak', value: `${r.longestStreak ?? 0} days` }, { key: 'Longest food streak', value: `${r.longestNutritionStreak ?? 0} days` }, { key: 'Freezes left', value: String(r.streakFreezes ?? 0), sub: 'A freeze saves a streak on a missed day.' }, { key: 'Active this week', value: `${r.activeDaysThisWeek} of 7 days` }] }),
  }),
  tool({
    name: 'read_activity', kind: 'read', fn: 'STK-02',
    description: 'The user’s activity calendar for the last year (days with workouts, food logs, check-ins, analyses).',
    input_schema: schema({ days: { type: 'number' } }),
    receipt: () => ({ verb: 'Read', text: 'Activity' }),
    execute: async (input, userId) => {
      const ctx = await ctxOf(userId);
      const days = Math.min(365, Math.max(7, Math.round(numOr(input.days, 84)!)));
      const logs = await prisma.activityLog.findMany({ where: { userId, date: { gte: shiftDate(ctx.today, -days + 1) } }, select: { date: true, count: true } });
      const byDate = new Map<string, number>();
      for (const l of logs) byDate.set(l.date, (byDate.get(l.date) ?? 0) + l.count);
      const series: number[] = [];
      for (let i = days - 1; i >= 0; i--) series.push(byDate.get(shiftDate(ctx.today, -i)) ?? 0);
      return { days, activeDays: byDate.size, series };
    },
    card: (_i, r) => ({ fn: 'STK-02', pattern: 'glance', rule: 'show', meta: { label: `Activity · ${r.days} days`, open: { page: 'streak' } }, hero: { value: String(r.activeDays), unit: 'active days' }, bars: { v: r.series.slice(-28) } }),
  }),
];

HEALTH_TOOLS.push(tool({
  name: 'query_research', kind: 'read', core: true, fn: 'MEM-06',
  description: 'Search Axiom\'s own research library by meaning: certification textbooks (NASM, ACE, NCSF, NFPT), nutrition-science notes, Huberman Lab transcripts (with the speaker), and the curated research feed (PubMed, NIH, medical schools). Use it first for training, nutrition, recovery and supplement questions; cite what you use. If it comes back thin or the question is recent, follow up with search_web.',
  input_schema: schema({ query: { type: 'string' }, limit: { type: 'number' } }, ['query']),
  receipt: (i) => ({ verb: 'Searched', text: `Library · ${str(i.query).slice(0, 40)}` }),
  refine: (r) => r?.count != null ? `Library · ${r.count} ${r.count === 1 ? 'passage' : 'passages'}` : null,
  execute: async (input) => {
    const q = str(input.query);
    const limit = Math.max(1, Math.min(6, numOr(input.limit, 4)!));
    if (!q) return { query: q, count: 0, results: [] };
    const [{ retrieveRelevantChunks }, { retrievePodcastChunks }, rel] = await Promise.all([
      import('../../services/ragService.js'),
      import('../../services/podcast/podcastRagService.js'),
      import('../../services/research/relevance.js'),
    ]);
    // Library (embeddings, by meaning) + podcasts + feed papers (FTS5 fast-path with Prisma fallback).
    const words = rel.contentWords(q).slice(0, 4);
    const feedP = (async () => {
      const { ftsSearchFeedItems } = await import('../../services/research/ftsIndex.js');
      const fts = await ftsSearchFeedItems(q, 20).catch(() => null);
      if (fts && fts.length) return fts;
      if (!words.length) return [] as any[];
      return prisma.feedItem.findMany({
        where: {
          AND: [
            { OR: words.flatMap((w) => [{ title: { contains: w } }, { summary: { contains: w } }]) },
            { NOT: { source: { contains: 'ClinicalTrials' } } },
          ],
        },
        orderBy: { fetchedAt: 'desc' }, take: 30, select: { title: true, summary: true, source: true, url: true },
      }).catch(() => []);
    })();
    const [book, pod, feed] = await Promise.all([
      retrieveRelevantChunks(q, limit).catch(() => []),
      retrievePodcastChunks(q, Math.min(3, limit)).catch(() => []),
      feedP,
    ]);
    // Match FeedItems where either title passes feedItemRelevant OR title+summary hits >=2 content words.
    const feedHits = feed.filter((x: any) => {
      if (rel.isTrialRegistration(x.source)) return false;
      if (rel.feedItemRelevant(x, q)) return true;
      const hay = `${x.title ?? ''} ${x.summary ?? ''}`.toLowerCase();
      return words.filter((w) => hay.includes(w)).length >= Math.min(2, words.length);
    }).slice(0, 2);
    // Floors per collection (different embedding models), checked on real questions in Nov 2026.
    const results = [
      ...book.filter((c: any) => c.score >= rel.BOOK_MIN).map((c: any) => ({ title: rel.libraryTitle(c.source, c.chapter), source: c.source, text: String(c.content).slice(0, 600), url: null as string | null })),
      ...pod.filter((c: any) => c.score >= rel.POD_MIN).map((c: any) => ({ title: `${c.guestName ?? c.speaker ?? 'Huberman Lab'} — ${c.episodeTitle}`, source: 'Huberman Lab', speaker: c.speaker, ...(c.contextHeader ? { context: String(c.contextHeader).slice(0, 140) } : {}), text: String(c.content).slice(0, 600), url: c.youtubeUrl })),
      ...feedHits.map((x: any) => ({ title: x.title, source: x.source, text: String(x.summary ?? '').slice(0, 400), url: x.url })),
    ];
    // Nothing on topic: say so, so the answer doesn't lean on the library.
    return { query: q, count: results.length, results, ...(results.length ? {} : { note: 'Nothing in the library on this. Use search_web, or say you are answering from general knowledge.' }) };
  },
  card: (_i, r) => r.count ? {
    fn: 'MEM-06', pattern: 'glance', rule: 'show', meta: { label: 'From the library' },
    // One row per source: several passages from the same episode or chapter are one source.
    rows: r.results.filter((x: any, i: number, all: any[]) => all.findIndex((y: any) => y.title === x.title) === i).slice(0, 5).map((x: any) => ({ key: x.title.slice(0, 80), sub: x.source })),
    actions: r.results.filter((x: any) => x.url).slice(0, 3).map((x: any, i: number) => ({ id: `open${i}`, label: `Open: ${x.title}`.slice(0, 36), kind: 'secondary' as const, client: { action: 'open_url' as const, args: { url: x.url } } })),
  } : null,
}));

const WEB_SEARCHES_PER_TURN = 3;
/** Count one web search against the turn; false when the turn has used them all. */
async function takeWebSearch(): Promise<boolean> {
  const { currentRun } = await import('../turnRun.js');
  const run = currentRun();
  if (!run) return true;
  if (run.webSearches >= WEB_SEARCHES_PER_TURN) return false;
  run.webSearches++;
  return true;
}
const SEARCH_LIMIT_NOTE = { note: 'Web search limit for this turn reached — answer with what you have.' };
const sourceCard = (label: string, r: any) => r?.sources?.length ? {
  fn: 'MEM-07', pattern: 'glance' as const, rule: 'show' as const, meta: { label },
  rows: r.sources.map((x: any, i: number) => ({ key: x.title.slice(0, 80), sub: x.site ?? undefined, ...(x.url ? { action: `src${i}` } : {}) })),
  actions: r.sources.filter((x: any) => x.url).slice(0, 5).map((x: any) => ({ id: `src${r.sources.indexOf(x)}`, label: `Open ${x.site ?? 'source'}`.slice(0, 36), kind: 'secondary' as const, client: { action: 'open_url' as const, args: { url: x.url } } })),
} : null;
HEALTH_TOOLS.push(tool({
  name: 'search_web', kind: 'read', core: true, fn: 'MEM-07',
  description: 'Search the web (Google) and get a short, sourced answer. Use it for research and evidence questions the library doesn\'t cover well ("what does the latest research say about…", supplements, injuries and recovery protocols, new studies), and for current facts (product details, guidelines, events, a restaurant\'s or brand\'s info). Never for the user\'s own data — use the read tools. Ask one focused question per call; up to 3 per turn. Cite the sources it returns.',
  input_schema: schema({ question: { type: 'string', description: 'One focused question, e.g. "evidence for collagen + vitamin C before rehab sessions for tendon repair"' } }, ['question']),
  receipt: (i) => ({ verb: 'Searched', text: `Web · ${str(i.question).slice(0, 44)}` }),
  refine: (r) => r?.sources ? `Web · ${r.sources.length} ${r.sources.length === 1 ? 'source' : 'sources'}` : r?.note ? 'Web · no reliable sources' : null,
  execute: async (input, userId) => {
    if (!await takeWebSearch()) return SEARCH_LIMIT_NOTE;
    const { searchWeb } = await import('../../services/webSearch.js');
    const r = await searchWeb(str(input.question));
    console.log(`[web-search] user=${userId.slice(0, 8)} kind=${r.kind} sources=${r.sources.length} ms=${r.ms}`);
    if (r.kind !== 'answered') return { note: r.kind === 'unavailable' ? 'Web search is unavailable right now — say so if it matters, and answer from what you know, flagged as such.' : 'No reliable sources found — say the evidence could not be confirmed online.' };
    // Sources numbered from 1; claims say which of them backs which sentence — cite those, not the rest.
    return { answer: r.answer, sources: r.sources.map((s, i) => ({ n: i + 1, ...s })), ...(r.claims?.length ? { claims: r.claims } : {}) };
  },
  card: (_i, r) => sourceCard('Sources', r),
}));
HEALTH_TOOLS.push(tool({
  name: 'find_nearby', kind: 'read', fn: 'MEM-07',
  description: 'Look up places near the user on Google: their gym\'s opening hours today and this week (gym_hours), food to buy or order near them that fits their targets (food), or gyms in an area, e.g. while travelling (gym). Uses the city and gym they saved; pass near when they name another place. For food, first check what they have left today and their diet, and put the need in looking ("around 40 g protein under 600 kcal, no dairy"). looking and near go into a web search: food needs only, never a medical condition, an injury, or anything that identifies them.',
  input_schema: schema({
    kind: { type: 'string', enum: ['gym_hours', 'food', 'gym'] },
    looking: { type: 'string', description: 'What to look for, in a few words (food and gym only)' },
    near: { type: 'string', description: 'A different place than the saved one, e.g. "downtown Chicago" or "GoodLife King West, Toronto"' },
  }, ['kind']),
  receipt: (i) => ({ verb: 'Searched', text: i.kind === 'gym_hours' ? 'Gym hours' : i.kind === 'gym' ? 'Gyms nearby' : 'Food nearby' }),
  refine: (r) => r?.sources ? `Nearby · ${r.sources.length} ${r.sources.length === 1 ? 'source' : 'sources'}` : null,
  execute: async (input, userId) => {
    const { homeBaseOf, nearbyQuestion } = await import('../../services/homeBase.js');
    const kind = input.kind === 'gym_hours' || input.kind === 'gym' ? input.kind : 'food';
    const [u, { today }] = await Promise.all([prisma.user.findUnique({ where: { id: userId }, select: { coachProfile: true } }), ctxOf(userId)]);
    const home = homeBaseOf(u?.coachProfile);
    const weekday = new Date(`${today}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
    const q = nearbyQuestion(kind, home, { looking: str(input.looking), near: str(input.near), today: `${weekday} ${today}` });
    if (!q) return { note: kind === 'gym_hours' ? 'Their gym and city aren\'t both saved. Ask which gym and which city, then call again with near. They can save both under You → Account → Location and gym.' : 'No city saved. Ask what city or area they are in, then call again with near. They can save it under You → Account → Location and gym.' };
    if (!await takeWebSearch()) return SEARCH_LIMIT_NOTE;
    const { searchWeb } = await import('../../services/webSearch.js');
    const r = await searchWeb(q, { mode: 'local' });
    console.log(`[find-nearby] user=${userId.slice(0, 8)} kind=${kind} result=${r.kind} sources=${r.sources.length} ms=${r.ms}`);
    const typed = kind === 'gym_hours' && home?.gymHours && !str(input.near) ? { hoursTheyGave: home.gymHours } : {};
    if (r.kind !== 'answered') return { ...typed, note: 'Nothing reliable found online. Say so, and don\'t guess hours, places or menu items.' };
    return { ...typed, answer: r.answer, sources: r.sources.map((s, i) => ({ n: i + 1, ...s })) };
  },
  card: (_i, r) => sourceCard('Nearby', r),
}));
registerToolkit(HEALTH_TOOLS);
export type { CardRow };
