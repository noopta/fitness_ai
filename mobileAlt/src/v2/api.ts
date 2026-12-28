// v2 API client — the agent stream and the handful of endpoints the new shell
// adds on top of the existing `src/lib/api.ts` surface.
//
// Streaming: RN's global fetch cannot expose a readable body, but Expo 55's
// `expo/fetch` can. We read the SSE body as it arrives and feed the parser
// from @axiom/agent-ui-core, so receipts appear as tools run. No native
// module involved — this ships OTA.

import { fetch as expoFetch } from 'expo/fetch';
import { apiFetch, getToken, API_BASE, LONG_TIMEOUT_MS } from '../lib/api';
import { isOutOfCredits, emitOutOfCredits } from '../lib/creditEvents';
import { createSseParser, parseJsonFrame, type StreamEvent, type Receipt as CoreReceipt, type Card, type HomeBase } from '@axiom/agent-ui-core';

/** What a tap can carry besides its action id: a typed confirm, a segmented choice, a batch card's ticks and dates. */
export interface CardActionExtra { typed?: string; choice?: number; selection?: { skip?: number[]; dates?: Record<string, string> } }

export type ReviewOp = 'apply' | 'keep' | 'undo' | 'apply_all' | 'expand';

/** This client renders server cards (card2 events, /coach/agent/cards/*). */
const CARD_CONTRACT = { 'X-Card-Contract': '2' };

export interface HistoryMessage { role: 'user' | 'assistant'; content: string; cardIds?: string[]; origin?: 'anakin'; at?: string; receipts?: { verb: string; text: string }[]; photos?: string[]; video?: { analysisId: string; lift: string; seconds: number | null } }

const post = (path: string, body: Record<string, unknown> = {}) =>
  apiFetch(path, { method: 'POST', body: JSON.stringify(body), timeoutMs: LONG_TIMEOUT_MS });

export interface Brief {
  date: string;
  sentence: string;
  receipts: Omit<CoreReceipt, 'id'>[];
  session: {
    name: string; focus: string | null; minutes: number | null; exerciseCount: number;
    date: string; isToday: boolean; isLogged: boolean;
  } | null;
  suggestions: string[];
  ask: { key: string; question: string; reason: string; options: string[] } | null;
  weekNumber: number | null;
  phaseName: string | null;
  source: 'agent' | 'fallback';
  /** Anakin's line is still being written — refetch shortly. */
  pending?: boolean;
}

/** GET /training/overview — the four Training bands (RN spec "Focus bands", 3 Oct 2026). */
export interface TrainingOverview {
  unit: 'lb' | 'kg';
  goal: {
    text: string | null;
    lifts: { name: string; start: number; current: number; target: number; reps: string; pace: 'ahead' | 'on' | 'behind'; progress: number; targetSource: 'goal' | 'projected' }[];
    pct: number;
  };
  program: {
    week: number; totalWeeks: number; currentPhase: number;
    phases: { name: string; focus: string; weeks: number; from: number; why: string; sessions: string; effort: string; focusLine: string }[];
  } | null;
  week: {
    done: number; planned: number;
    days: { dow: string; date: string; name: string; minutes: number | null; status: 'done' | 'today' | 'planned' | 'rest'; focus?: string | null;
      /** Everything after `spec` is absent on a copy cached before Dec 2026. */
      exercises: { name: string; spec: string; exercise?: string; sets?: number | string | null; reps?: string | null; notes?: string | null; targetWeightKg?: number | null }[] }[];
  };
  archive: {
    count: number;
    items: { kind: 'program' | 'diagnostic'; title: string; sub: string; value: string; id: string; source?: 'form' | 'lift'; flow?: 'conversation' | 'wizard'; done?: boolean }[];
  };
  /** Set the day the last session is logged (T-09); the tab shows the result until a new program replaces it. */
  finished?: { weeks: number; goal: string | null; sessionsLogged: number | null; sessionsPlanned: number | null; bodyWeightChangeLb: number | null } | null;
  /** Freestyle (no program): the strength lifts so the tab isn't empty. */
  strength?: { lifts: { name: string; current1RMkg: number; sessionCount: number | null; weekSeries: { week: string; rm: number }[] }[] };
}

/** GET /nutrition/plan — the plan page summary (bug fixes 5 Oct, 2b). 404 → no plan yet. */
export interface NutritionPlanSummary {
  week: number;
  weeks: number;
  onTrack: number;
  total: number;
  focus: { key: string; nutrient: string; amount: number; target: number; unit: string; onTrack: boolean }[];
  gut: {
    plants: { n: number; target: number };
    fiberG: { n: number; target: number };
    fermentedDays: { n: number; target: number };
    upfPct: { n: number; max: number };
  };
  supplements: { name: string; dose: string; when: string | null }[];
  sources: { id: number; type: string; title: string; detail?: string | null; url?: string | null; disclaimer?: string | null }[];
  /** origin 'onboarding': set from their goal at sign-up, before the gut check-in. */
  plan: { origin?: 'onboarding'; summary?: string; focusNutrients?: { key: string; why?: string; foods?: string[] }[] };
  generatedAt: string;
}

/** GET /nutrition/food-search — one ranked row (bug fixes 5 Oct, 4a). */
export interface FoodResult {
  kind: 'mine' | 'recipe' | 'usda';
  id: string;
  name: string;
  caption: string;
  kcal: number;
  portion: { grams: number | null; label: string };
  macros: { calories: number; proteinG: number; carbsG: number; fatG: number };
  per100g: { calories: number; proteinG: number; carbsG: number; fatG: number } | null;
  nutrients: Record<string, number> | null;
}

export const v2Api = {
  /** Null when there's no plan yet (the endpoint 404s). */
  foodSearch: (q: string, scope: 'all' | 'mine' | 'recipes'): Promise<{ results: FoodResult[] }> =>
    apiFetch(`/nutrition/food-search?q=${encodeURIComponent(q)}&scope=${scope}`) as Promise<{ results: FoodResult[] }>,
  /** Fuel with no plan yet: the gut and nutrition questions, put in the thread at the next unanswered one. */
  nutritionQuestions: (): Promise<{ card: Card | null }> =>
    apiFetch('/coach/agent/cards/nutrition-questions', { method: 'POST', body: '{}' }) as Promise<{ card: Card | null }>,
  /** A meal logged from search opened from chat → a Logged card in the thread. */
  loggedCard: (mealIds: string[]): Promise<{ card: Card }> =>
    apiFetch('/coach/agent/cards/logged', { method: 'POST', body: JSON.stringify({ mealIds }) }) as Promise<{ card: Card }>,
  nutritionPlan: async (): Promise<NutritionPlanSummary | null> => {
    try { return await apiFetch('/nutrition/plan', { silent404: true } as any) as NutritionPlanSummary; }
    catch (e: any) { if (e?.status === 404 || /no nutrition plan/i.test(String(e?.message))) return null; throw e; }
  },

  homeBase: (): Promise<HomeBase | null> => apiFetch('/me/home-base').then((r: any) => r?.homeBase ?? null),
  /** Replaces what's saved; null removes it. */
  setHomeBase: (h: HomeBase | null): Promise<HomeBase | null> =>
    apiFetch('/me/home-base', h ? { method: 'PUT', body: JSON.stringify(h) } : { method: 'DELETE' }).then((r: any) => r?.homeBase ?? null),

  trainingOverview: (): Promise<TrainingOverview> => apiFetch('/training/overview'),
  /** GET /training/freestyle — the no-program home (T-04): sessions as trained, lift trends. */
  freestyle: (): Promise<any> => apiFetch('/training/freestyle'),

  /** A native screen asks for one of Anakin's proposals (Swap, Life happened, freestyle pick). Nothing changes until Apply. */
  runTool: (tool: string, input: Record<string, unknown> = {}): Promise<{ result: any; cards: Card[] }> =>
    post('/coach/agent/cards/run', { tool, input }),
  /** The program a new-program proposal would start (T-07). */
  cardProgram: (id: string): Promise<{ card: Card; program: any }> => apiFetch(`/coach/agent/cards/${id}/program`),
  /** Fuel's targets, or none yet (N-07, N-08) — and today's workout burn. */
  dayTargets: (date: string): Promise<{ targets: { calories: number; proteinG: number | null; carbsG: number | null; fatG: number | null; fiberG: number | null; source: string } | null; burn: { kcal: number; label: string | null; addToTarget: boolean } }> =>
    apiFetch(`/nutrition/day-targets?date=${date}`),
  /** Set targets from four answers (N-08). */
  quickTargets: (a: { sex: 'male' | 'female' | 'unknown'; ageYears: number; heightCm: number; weightKg: number; goal: 'lose' | 'maintain' | 'gain' | 'strength'; trainingDaysPerWeek: number }): Promise<{ targets: any }> =>
    post('/nutrition/day-targets/quick', a as any),
  /** Change any daily target; with a program plan its macros change (same as chat). */
  editTargets: (edit: { calories?: number; proteinG?: number; carbsG?: number; fatG?: number; fiberG?: number }): Promise<{ targets: any }> =>
    apiFetch('/nutrition/day-targets', { method: 'PUT', body: JSON.stringify(edit) }),
  /** Opening chat raises pending suggestions it hasn't shown yet. */
  surfaceAdaptations: (): Promise<{ posted: number }> => post('/coach/agent/adaptation/surface'),
  /** Today / 7 / 30 days (N-09): daily totals, averages over logged days, meal shares. */
  nutritionSummary: (range: 'today' | '7d' | '30d', date: string): Promise<{ range: string; days: { date: string; logged: boolean; kcal: number; proteinG: number; carbsG: number; fatG: number; fiberG: number }[]; loggedDays: number; avg: { kcal: number; proteinG: number; carbsG: number; fatG: number; fiberG: number } | null; byMeal: { mealType: string; avgKcal: number; pct: number }[] }> =>
    apiFetch(`/nutrition/summary?range=${range}&date=${date}`),
  /** What Swap offers on an exercise page (T-10). */
  /** Swaps that keep the exercise's job (Oct 2026, flag swapV2): ranked, theirs, variants. */
  swapOptions: (body: { name: string; sets?: number | string | null; reps?: number | string | null; notes?: string | null; index?: number | null; session?: string[]; reason?: 'default' | 'pain' | 'equipment' }): Promise<SwapOptions> =>
    post('/workouts/swap-options', body),
  exerciseCatalog: (): Promise<{ exercises: { name: string; aka: string[]; group: string; modality: string }[] }> => apiFetch('/workouts/exercise-catalog'),
  /** A name they typed: the server classifies it so it ranks next time. */
  swapLearn: (name: string): Promise<{ ok: boolean }> => post('/workouts/swap-learn', { name }),
  exerciseAlternatives: (name: string): Promise<{ alternatives: { name: string; primaryMuscle: string; isCompound: boolean }[] }> =>
    apiFetch(`/workouts/exercise-alternatives?name=${encodeURIComponent(name)}`),

  brief: (): Promise<Brief> => apiFetch('/coach/brief', { timeoutMs: LONG_TIMEOUT_MS }),
  /** The brief's sleep ask was shown in chat: the server won't ask again today (nor will the agent). */
  briefAskShown: (): Promise<{ ok: boolean }> => post('/coach/brief/ask-shown', {}),

  /** Legacy non-streaming turn — the fallback when the stream can't open. */
  sendTurn: (message: string) =>
    apiFetch('/coach/agent', { method: 'POST', headers: CARD_CONTRACT, body: JSON.stringify({ message }), timeoutMs: LONG_TIMEOUT_MS }),

  history: (): Promise<{ messages: HistoryMessage[] }> => apiFetch('/coach/agent/history'),
  /** Is Anakin still working on the last message? Steps so far, so a returning screen can show them. */
  turnStatus: (): Promise<{ running: boolean; message: string | null; startedAt: string | null; steps: { id: string; verb: string; text: string }[]; finishedAt: string | null }> =>
    apiFetch('/coach/agent/turn-status', { silent404: true } as any),

  // ── Cards (spec §2, §6): taps name the card + action; the server runs it. ──
  cards: async (ids: string[]): Promise<Card[]> => {
    if (!ids.length) return [];
    const out: Card[] = [];
    // The route caps a batch at 60 ids.
    for (let i = 0; i < ids.length; i += 60) {
      const r = await apiFetch(`/coach/agent/cards?ids=${encodeURIComponent(ids.slice(i, i + 60).join(','))}`);
      out.push(...((r?.cards ?? []) as Card[]));
    }
    return out;
  },
  cardAction: (id: string, actionId: string, extra: CardActionExtra = {}): Promise<{ card: Card }> =>
    post(`/coach/agent/cards/${id}/action`, { actionId, ...extra }),
  cardUndo: (id: string): Promise<{ card: Card }> => post(`/coach/agent/cards/${id}/undo`),
  /** While you were away (design 3b): one card per absence, posted when chat opens; a row opened. */
  awayOpen: (lastOpenAt: string | null): Promise<{ posted: boolean; card: Card | null }> => post('/coach/agent/away', { lastOpenAt }),
  awayItemOpened: (cardId: string, itemId: string): Promise<{ card: Card }> => post(`/coach/agent/away/${cardId}/items/${encodeURIComponent(itemId)}/open`),
  /** Log review (design 1a): one flag's Apply / Keep as is / Undo, or the whole digest's Apply all / Show more. */
  logReview: (op: ReviewOp, id: string): Promise<{ card: Card }> =>
    post(op === 'apply_all' ? `/coach/agent/log-review/${id}/apply-all` : op === 'expand' ? `/coach/agent/log-review/${id}/expand` : `/coach/agent/log-review/flags/${id}/${op}`),
  cardEdit: (id: string, field: string, value: string | number): Promise<{ card: Card }> =>
    post(`/coach/agent/cards/${id}/edit`, { field, value }),
  cardToggle: (id: string, field: string, on: boolean): Promise<{ card: Card }> =>
    post(`/coach/agent/cards/${id}/toggle`, { field, on }),
  cardDraft: (id: string, body: string): Promise<{ card: Card }> => post(`/coach/agent/cards/${id}/draft`, { body }),
  cardAnswer: (id: string, answer: { option?: number; text?: string }): Promise<{ card: Card; sendAsMessage?: string; next?: Card | null }> =>
    post(`/coach/agent/cards/${id}/answer`, answer),
  /** A tap on an open-form surface's button; the server checks it against the stored surface. */
  cardUiAction: (id: string, tap: { name: string; sourceComponentId: string; context: Record<string, string | number | boolean | null> }): Promise<{ card: Card; sendAsMessage: string }> =>
    post(`/coach/agent/cards/${id}/ui-action`, tap),

  confirmProposal: (body: Record<string, unknown>) =>
    apiFetch('/coach/agent/confirm-proposal', { method: 'POST', body: JSON.stringify(body) }),

  runTask: (taskId: string, input?: string) =>
    apiFetch(`/coach/agent/task/${taskId}`, { method: 'POST', body: JSON.stringify({ input }), timeoutMs: LONG_TIMEOUT_MS }),

  // notes: saved from chat; profile: from the intake (older backends omit it).
  memory: (): Promise<{ notes: string[]; profile?: { label: string; value: string }[] }> => apiFetch('/coach/agent/memory'),

  lastExercise: (name: string) => apiFetch(`/workouts/exercise/${encodeURIComponent(name)}/last`),

  /**
   * Stream one agent turn. Resolves when the server sends `done` (or `end`),
   * rejects on transport failure before any `done` arrived. Events are
   * delivered in order; the caller feeds them to threadReducer.
   */
  async streamTurn(
    message: string,
    onEvent: (e: StreamEvent) => void,
    opts: { signal?: AbortSignal; resetConversation?: boolean; photoIds?: string[] } = {},
  ): Promise<void> {
    const token = await getToken();
    const res = await expoFetch(`${API_BASE}/coach/agent/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...CARD_CONTRACT,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ message, resetConversation: opts.resetConversation, ...(opts.photoIds?.length ? { photoIds: opts.photoIds } : {}) }),
      signal: opts.signal,
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      let code: string | undefined;
      try {
        const j = await res.json(); if (j?.error) msg = j.error; if (typeof j?.code === 'string') code = j.code;
        // Credits: 402 out_of_credits opens the upgrade sheet.
        if (isOutOfCredits(res.status, j)) emitOutOfCredits(j);
      } catch { /* keep */ }
      // The server answered and refused (limit, auth, validation): the turn never ran.
      // `code`: 403 'pro_required' (free account), 503 'limit_unavailable' (quota check down).
      throw Object.assign(new Error(msg), { status: res.status, code });
    }
    const body = res.body;
    if (!body) throw new Error('No response body');
    let sawDone = false;
    const parser = createSseParser((frame) => {
      if (frame.event === 'end') { sawDone = sawDone || true; return; }
      const ev = parseJsonFrame<StreamEvent>(frame);
      if (!ev || typeof ev !== 'object' || !('type' in ev)) return;
      if (ev.type === 'done') sawDone = true;
      onEvent(ev);
    });
    const reader = body.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parser.push(decoder.decode(value, { stream: true }));
      }
      parser.end();
    } finally {
      try { reader.releaseLock(); } catch { /* ignore */ }
    }
    if (!sawDone) throw new Error('Stream closed before done');
  },
};

/** Map a legacy tool name to a receipt, mirroring backend/src/agent/receipts.ts for history rendering. */
export function receiptForTool(tool: string): { verb: CoreReceipt['verb']; text: string } {
  const map: Record<string, { verb: CoreReceipt['verb']; text: string }> = {
    read_profile: { verb: 'Read', text: 'Profile' },
    read_program: { verb: 'Read', text: 'Program' },
    read_schedule_week: { verb: 'Read', text: 'This week' },
    read_latest_diagnostic: { verb: 'Read', text: 'Latest diagnostic' },
    read_nutrition_plan: { verb: 'Read', text: 'Nutrition plan' },
    read_adaptation: { verb: 'Checked', text: 'Pending adaptations' },
    read_recent_workouts: { verb: 'Pulled', text: 'Recent sessions' },
    read_nutrition_today: { verb: 'Pulled', text: 'Nutrition — today' },
    read_body_weight_trend: { verb: 'Pulled', text: 'Body weight' },
    read_wellness: { verb: 'Pulled', text: 'Wellness' },
    read_micro_status: { verb: 'Pulled', text: 'Micronutrients' },
    read_lift_progress: { verb: 'Pulled', text: 'Lift history' },
    query_research: { verb: 'Searched', text: 'Research' },
    log_meal: { verb: 'Logged', text: 'Meal' },
    log_body_weight: { verb: 'Logged', text: 'Body weight' },
    log_workout: { verb: 'Logged', text: 'Workout' },
    log_wellness: { verb: 'Logged', text: 'Wellness' },
    adjust_macros: { verb: 'Adjusted', text: 'Macros' },
    apply_program_update: { verb: 'Adjusted', text: 'Program' },
    swap_exercise_in_program: { verb: 'Adjusted', text: 'Exercise swap' },
    remember: { verb: 'Noted', text: 'For next time' },
    propose_program_update: { verb: 'Proposed', text: 'Program change' },
    propose_workout_swap: { verb: 'Proposed', text: 'Workout swap' },
    propose_exercise_swap: { verb: 'Proposed', text: 'Exercise swap' },
    delegate_task: { verb: 'Delegated', text: 'A sub-task' },
  };
  return map[tool] ?? { verb: 'Read', text: tool.replace(/_/g, ' ') };
}

export interface SwapRow { name: string; why: string; score: number; equipment: string; lastDone?: string | null }
export interface SwapOptions {
  original: { name: string; known: boolean };
  job: { role: string; energy: string; keepPattern: boolean } | null;
  best: SwapRow[];
  yours: SwapRow[];
  variants: SwapRow[];
  lowConfidence: boolean;
}

// ── Proactive coach (design v3): Working on · check-ins · photos · screens ──
export interface WorkingOnRow { id: string; title: string; sub: string; value: string | null; big: boolean; kind: string; status: string }
export interface ThreadDetail {
  id: string; kind: string; kindLabel: string; title: string; status: string; statusWord: string; read: string | null;
  sourceQuote: string | null; sourceLabel: string | null; checkBackAt: string | null; checkBackLabel: string | null; eventDate: string | null; affects: string[];
  history: { at: string; label: string; text: string }[]; resolution: string | null; openedLabel: string;
}
export interface ProactivePrefs { frequency: 'rarely' | 'normal' | 'often'; pushTimeSensitive: boolean; quietStart: number; quietEnd: number; outcomeReports: boolean; mutedTopics: { topic: string; until: string | null; mutedAt: string }[]; allCheckins: boolean; programOwner: 'me' | 'coach_offline' | 'coach_axiom'; photoRetentionDays: number; sessionTime: string | null }
export interface ChatPhotoMeta { id: string; kind: string; private: boolean; description: string | null; createdAt: string; hasImage: boolean }
export interface Screens {
  event: { threadId: string; title: string; date: string; dateLabel: string; daysOut: number; note: string | null; phases: string[]; phaseIndex: number; sub: string | null } | null;
  todayNote: { threadId: string; exercise: string; text: string; sub: string | null; options: [string, string] } | null;
  fuelInsight: { lift: string; lowDays: number; otherDays: number; gap: number; bars: { date: string; carbs: number; low: boolean }[]; headline: string; caption: string; proposal: { carbsG: number; text: string }; appliedCarbsG: number | null } | null;
  safety: { headline: string; help: string } | null;
  sparse: { text: string; progress: { done: number; of: number } } | null;
}
export const proactiveApi = {
  threads: (): Promise<{ open: WorkingOnRow[]; closed: WorkingOnRow[]; today: string }> => apiFetch('/coach/agent/threads'),
  thread: (id: string): Promise<ThreadDetail> => apiFetch(`/coach/agent/threads/${id}`),
  threadResolve: (id: string, resolution?: string) => post(`/coach/agent/threads/${id}/resolve`, { resolution }),
  threadWrong: (id: string) => post(`/coach/agent/threads/${id}/wrong`),
  threadAck: (id: string, answer: 'got_it' | 'fine') => post(`/coach/agent/threads/${id}/ack`, { answer }),
  threadEdit: (id: string, patch: Partial<Pick<ThreadDetail, 'title' | 'checkBackAt' | 'eventDate' | 'affects' | 'read'>>) => apiFetch(`/coach/agent/threads/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  checkins: (): Promise<{ prefs: ProactivePrefs; frequencyLabel: string; muted: { topic: string; until: string | null; label: string }[]; sessionTimeInferred: string | null }> => apiFetch('/coach/agent/checkins'),
  checkinsPatch: (patch: Partial<ProactivePrefs>): Promise<{ prefs: ProactivePrefs }> => apiFetch('/coach/agent/checkins', { method: 'PATCH', body: JSON.stringify(patch) }),
  unmute: (topic: string): Promise<{ prefs: ProactivePrefs }> => post('/coach/agent/checkins/unmute', { topic }),
  photoUpload: (image: string, mimeType = 'image/jpeg', intent: 'meal' | 'label' | 'program' | null = null): Promise<{ photo: { id: string; kind: string; private: boolean; description: string | null; url: string | null } }> =>
    apiFetch('/coach/agent/photos', { method: 'POST', body: JSON.stringify({ image, mimeType, intent }), timeoutMs: LONG_TIMEOUT_MS }),
  /** H1: the clip went to the form-analysis pipeline; this puts it in the thread as the user's turn. */
  formCheckSent: (body: { analysisId: string; lift: string; seconds: number | null; text?: string }): Promise<{ ok: boolean }> => post('/coach/agent/form-check/sent', body),
  photos: (): Promise<{ photos: ChatPhotoMeta[]; retentionDays: number }> => apiFetch('/coach/agent/photos'),
  photoUrl: (id: string): Promise<{ url: string }> => apiFetch(`/coach/agent/photos/${id}/url`),
  photoDelete: (id: string) => apiFetch(`/coach/agent/photos/${id}`, { method: 'DELETE' }),
  photosDeleteAll: () => apiFetch('/coach/agent/photos', { method: 'DELETE' }),
  screens: (exercises: string[] = []): Promise<Screens> => apiFetch(`/coach/agent/screens${exercises.length ? `?exercises=${encodeURIComponent(exercises.join('|'))}` : ''}`),
  carbDay: (carbsG: number): Promise<{ changeId: string; summary: string }> => post('/coach/agent/screens/carb-day', { carbsG }),
  flag: (body: { exercise: string; setIndex?: number; note?: string }): Promise<{ id: string; threadId: string | null }> => post('/workouts/flag', body),
};
