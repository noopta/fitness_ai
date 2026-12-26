import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { isOutOfCredits, emitOutOfCredits } from './creditEvents';
import { log } from './log';
import type { HomeBase } from '@axiom/agent-ui-core';
// Progress moments ride back on log responses; the v2 shell raises the share prompt.
import { withMoment } from '../v2/moments/bus';

let SecureStore: typeof import('expo-secure-store') | null = null;
if (Platform.OS !== 'web') {
  SecureStore = require('expo-secure-store');
}

import { API_BASE } from './apiBase';
export { API_BASE };
const TOKEN_KEY = 'liftoff_auth_token';

/**
 * Default deadline for every request. Ordinary reads finish in well under a
 * second; anything past this is a stuck endpoint, and the user is better served
 * by a visible error than an indefinite spinner.
 */
const DEFAULT_TIMEOUT_MS = 30_000;

/** IANA zone of the device ("America/Edmonton"), or null if the runtime won't say. Read per call so travel is picked up. */
export function deviceTimeZone(): string | null {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; }
}

/**
 * For endpoints that legitimately run long — LLM generation, vision, audio
 * transcription. These genuinely take tens of seconds, so the default deadline
 * would abort real work. Pass `{ timeoutMs: LONG_TIMEOUT_MS }` explicitly
 * rather than raising the default and losing the protection everywhere else.
 */
export const LONG_TIMEOUT_MS = 180_000;

export async function getToken(): Promise<string | null> {
  if (Platform.OS === 'web') {
    return AsyncStorage.getItem(TOKEN_KEY);
  }
  return SecureStore!.getItemAsync(TOKEN_KEY);
}

export async function setToken(token: string): Promise<void> {
  if (Platform.OS === 'web') {
    await AsyncStorage.setItem(TOKEN_KEY, token);
    return;
  }
  return SecureStore!.setItemAsync(TOKEN_KEY, token);
}

export async function clearToken(): Promise<void> {
  if (Platform.OS === 'web') {
    await AsyncStorage.removeItem(TOKEN_KEY);
    return;
  }
  return SecureStore!.deleteItemAsync(TOKEN_KEY);
}

export async function apiFetch(
  path: string,
  options?: RequestInit & { timeoutMs?: number },
  requiresAuth = true,
): Promise<any> {
  // RN's fetch has NO default timeout, so before this every endpoint except
  // /social/feed could hang a screen forever — no error, no retry, just an
  // infinite spinner. That is exactly how the 2026-08-03 incident presented:
  // the coach/nutrition/diagnostics tabs weren't failing, they were waiting.
  // Every request now gets a deadline; pass timeoutMs explicitly to widen it
  // for genuinely long operations (uploads, LLM generation).
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...fetchOptions } = options ?? {};
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(fetchOptions.headers as Record<string, string>),
  };
  // The phone's zone: the server saves it and uses it for "today" whenever a
  // request doesn't carry a date (and for the coach's notion of today).
  const tz = deviceTimeZone();
  if (tz && !headers['X-Timezone']) headers['X-Timezone'] = tz;
  if (requiresAuth) {
    const token = await getToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    } else {
      // No token for an auth-required endpoint: short-circuit instead of firing a
      // request that is guaranteed to 401. This silences the social-feed 401
      // spam on the signed-out onboarding screen without masking real failures
      // (getToken reads storage fresh each call, so authed users never hit this).
      const error = new Error('Authentication required');
      (error as any).status = 401;
      (error as any).skippedNoToken = true;
      throw error;
    }
  }

  const url = `${API_BASE}${path}`;
  log.debug(`[API] ${fetchOptions.method || 'GET'} ${path}`);

  // Abort the request if it exceeds timeoutMs so a slow/stuck endpoint fails
  // fast with a clean error instead of hanging the screen. Pass timeoutMs: 0
  // to opt out entirely (nothing should, but streaming callers might).
  const controller = timeoutMs ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetch(url, {
      ...fetchOptions,
      headers,
      signal: controller?.signal ?? fetchOptions.signal,
    });
    log.debug(`[API] ${path} -> ${res.status}`);

    // 304 is a SUCCESS, not a failure — but res.ok is false for it, so the
    // block below would throw on a routine cache revalidation. The body is
    // empty by definition, so return an empty object and let the caller fall
    // back to what it already had. Prod also has ETags disabled now; this
    // stays so a proxy or CDN adding them later can't resurrect the bug.
    if (res.status === 304) return {};

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      let parsed: any = {};
      try { parsed = JSON.parse(errBody); } catch {}
      const message = parsed.error || parsed.message || `API error: ${res.status}`;
      // 401 is an expected auth state (signed out / expired), not a code error —
      // log it quietly so it doesn't read as a red error in the console.
      if (res.status === 401) {
        log.debug(`[API] ${path} -> 401 (auth required)`);
      } else {
        // 404s on optional resources (e.g. "no nutrition plan yet") are an
        // expected state, not an error — keep the console clean.
        if (res.status === 404 && (options as any)?.silent404) {
          log.debug(`[API] ${path} -> 404 (expected: ${message})`);
        } else {
          log.error(`[API] Error ${res.status} on ${path}: ${message}`);
        }
      }
      const error = new Error(message);
      (error as any).status = res.status;
      // Machine-readable fields (e.g. /auth/set-dob → reason: 'underage').
      (error as any).body = parsed;
      if (typeof parsed?.reason === 'string') (error as any).reason = parsed.reason;
      // e.g. coach agent → 403 code 'pro_required', 503 code 'limit_unavailable'.
      if (typeof parsed?.code === 'string') (error as any).code = parsed.code;
      // Credits: 402 out_of_credits opens the v2 upgrade sheet (src/v2/shell/OutOfCreditsSheet).
      if (isOutOfCredits(res.status, parsed)) emitOutOfCredits(parsed);
      throw error;
    }

    const text = await res.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch {
      log.warn(`[API] Non-JSON response from ${path}`);
      return { raw: text };
    }
  } catch (err: any) {
    if (err?.status) throw err;
    if (err?.name === 'AbortError') {
      log.warn(`[API] ${path} timed out after ${timeoutMs}ms`);
      const e: any = new Error('Request timed out. Please try again.');
      e.status = 0;
      e.timedOut = true;
      throw e;
    }
    log.error(`[API] Network error on ${path}:`, err?.message || err);
    throw new Error(`Network error: ${err?.message || 'Could not connect to server'}`);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ─── Auth API ────────────────────────────────────────────────────────────────

export interface AuthSuccess {
  user: { id: string; name: string | null; email: string | null; tier: string };
  token: string;
  alreadyVerified?: boolean;
}
export interface AuthVerifyPending {
  requiresVerification: true;
  email: string;
  codeSent?: boolean;
  message?: string;
}
export type RegisterOrLoginResult = AuthSuccess | AuthVerifyPending;

// Type guard the screens use to fork between routing into the app vs into
// the verify-email flow.
export function isVerifyPending(r: any): r is AuthVerifyPending {
  return !!r?.requiresVerification && typeof r?.email === 'string';
}

export const authApi = {
  /** Always 200 (never reveals whether an account exists); emails a 6-digit code. */
  forgotPassword: (email: string): Promise<{ ok: true; cooldownRemainingSec?: number }> =>
    apiFetch('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }, false),
  /** Sets the new password and signs the user in. */
  resetPassword: (email: string, code: string, password: string): Promise<{ ok: true; token: string }> =>
    apiFetch('/auth/reset-password', { method: 'POST', body: JSON.stringify({ email, code, password }) }, false),

  login: (email: string, password: string): Promise<RegisterOrLoginResult> =>
    apiFetch('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }, false),

  register: (name: string, email: string, password: string, dateOfBirth?: string): Promise<RegisterOrLoginResult> =>
    apiFetch('/auth/register', { method: 'POST', body: JSON.stringify({ name, email, password, dateOfBirth }) }, false),

  // 6-digit OTP confirmation for email+password signups. Returns the same
  // AuthSuccess shape as login/register-after-verification so the caller
  // can route into the app immediately.
  verifyEmail: (email: string, code: string): Promise<AuthSuccess> =>
    apiFetch('/auth/verify-email', { method: 'POST', body: JSON.stringify({ email, code }) }, false),

  resendVerification: (email: string): Promise<{ sent: boolean; cooldownRemainingSec?: number; reason?: string }> =>
    apiFetch('/auth/resend-verification', { method: 'POST', body: JSON.stringify({ email }) }, false),

  logout: () => apiFetch('/auth/logout', { method: 'POST' }),
  /** Revokes every session for this account (bumps the server's tokenVersion). */
  logoutAll: () => apiFetch('/auth/logout-all', { method: 'POST' }),

  /** Records Terms/Privacy acceptance + explicit health-data consent (+ optional marketing). */
  setConsent: (c: { acceptedTerms: boolean; healthConsent?: boolean; marketingConsent?: boolean }) =>
    apiFetch('/auth/consent', { method: 'POST', body: JSON.stringify(c) }),

  getMe: () => apiFetch('/auth/me'),

  // C.3: total registered user count, used as social proof on the signup
  // screen. Cached server-side for 60s so a hot auth screen doesn't hammer
  // Prisma. Returns 0 on any failure so the caller can fall through gracefully.
  userCount: async (): Promise<number> => {
    try {
      const r = await apiFetch('/auth/user-count', undefined, false) as { count?: number };
      return typeof r?.count === 'number' ? r.count : 0;
    } catch { return 0; }
  },

  updateProfile: (profile: {
    trainingAge?: string;
    equipment?: string;
    heightCm?: number;
    weightKg?: number;
    constraintsText?: string;
    coachGoal?: string;
    coachBudget?: string;
    coachOnboardingDone?: boolean;
    coachProfile?: string;
    subtractWorkoutBurnFromCalories?: boolean;
    unitPreference?: 'metric' | 'imperial';
    foodRegion?: 'global' | 'ng' | 'gm' | 'wa';
  }) => apiFetch('/auth/profile', { method: 'PUT', body: JSON.stringify(profile) }),

  registerPushToken: (token: string) =>
    apiFetch('/auth/push-token', { method: 'PUT', body: JSON.stringify({ token }) }),

  checkUsername: (username: string) =>
    apiFetch(`/auth/check-username?username=${encodeURIComponent(username)}`),

  setUsername: (username: string) =>
    apiFetch('/auth/username', { method: 'PUT', body: JSON.stringify({ username }) }),

  setAvatar: (avatarBase64: string) =>
    apiFetch('/auth/avatar', { method: 'PUT', body: JSON.stringify({ avatarBase64 }) }),

  setDob: (dateOfBirth: string) =>
    apiFetch('/auth/set-dob', { method: 'POST', body: JSON.stringify({ dateOfBirth }) }),

  deleteAccount: () =>
    apiFetch('/auth/account', { method: 'DELETE' }),
};

// ─── Lift Coach API ───────────────────────────────────────────────────────────

export const liftCoachApi = {
  createSession: (data: {
    selectedLift: string;
    goal?: string;
    trainingAge?: string;
    equipment?: string;
    heightCm?: number;
    weightKg?: number;
    constraintsText?: string;
  }) => apiFetch('/sessions', {
    method: 'POST',
    body: JSON.stringify({
      selectedLift: data.selectedLift,
      goal: data.goal,
      profile: {
        trainingAge: data.trainingAge,
        equipment: data.equipment,
        heightCm: data.heightCm,
        weightKg: data.weightKg,
        constraintsText: data.constraintsText,
      },
    }),
  }),

  addSnapshots: (sessionId: string, snapshots: Array<{
    exerciseId: string;
    weight: number;
    sets: number;
    reps: number;
    rpe?: number;
    date?: string;
  }>) => apiFetch(`/sessions/${sessionId}/snapshots`, {
    method: 'POST',
    body: JSON.stringify({ snapshots }),
  }),

  sendMessage: (sessionId: string, content: string) =>
    apiFetch(`/sessions/${sessionId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ message: content }),
      timeoutMs: LONG_TIMEOUT_MS,
    }),

  // Results-page chat (Assistants API thread, separate from diagnostic messages)
  sendResultsChat: (sessionId: string, content: string) =>
    apiFetch(`/sessions/${sessionId}/chat`, {
      method: 'POST',
      body: JSON.stringify({ message: content }),
      timeoutMs: LONG_TIMEOUT_MS,
    }),

  generatePlan: (sessionId: string) =>
    apiFetch(`/sessions/${sessionId}/generate`, { method: 'POST' }),

  getCachedPlan: (sessionId: string) =>
    apiFetch(`/sessions/${sessionId}/plan`),

  getSession: (sessionId: string) =>
    apiFetch(`/sessions/${sessionId}`),

  getSessionHistory: () => apiFetch('/sessions/history'),

  deleteSession: (sessionId: string) =>
    apiFetch(`/sessions/${sessionId}`, { method: 'DELETE' }),

  sharePlan: (sessionId: string) =>
    apiFetch(`/sessions/${sessionId}/share`, { method: 'POST' }),

  getPublicSession: (sessionId: string) =>
    apiFetch(`/sessions/${sessionId}/public`, {}, false),

  getExerciseVideo: (exerciseId: string) =>
    apiFetch(`/exercises/${exerciseId}/video`),
};

// ─── Coach API ────────────────────────────────────────────────────────────────

// ─── Group Chats (#4) ─────────────────────────────────────────────────────
// Backend routes are AGENT_ENABLED-gated; calls fail (404) when off, which
// mirrors the agent gating pattern. Designed for the Groups list/create/chat
// screens.
export const groupsApi = {
  list: () => apiFetch('/groups'),
  create: (data: {
    name: string;
    groupGoal?: string;
    memberUsernames?: string[];
    selfGoal?: string;
    anakinDailyEnabled?: boolean;
  }) => apiFetch('/groups', { method: 'POST', body: JSON.stringify(data) }),
  get: (id: string) => apiFetch(`/groups/${id}`),
  postMessage: (id: string, text: string) =>
    apiFetch(`/groups/${id}/messages`, { method: 'POST', body: JSON.stringify({ text }) }),
  patch: (id: string, data: { groupGoal?: string | null; anakinDailyEnabled?: boolean; selfGoal?: string | null; name?: string }) =>
    apiFetch(`/groups/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  leave: (id: string) => apiFetch(`/groups/${id}/leave`, { method: 'POST' }),
  /** v2 S-07: who has trained this week, as counts. */
  progress: (id: string) => apiFetch(`/groups/${id}/progress`),
  // Manual trigger for testing Anakin's morning check-in. ?dryRun=1 returns
  // the draft without posting.
  anakinCheckin: (id: string, dryRun = false) =>
    apiFetch(`/groups/${id}/anakin-checkin${dryRun ? '?dryRun=1' : ''}`, { method: 'POST' }),
};

export const coachApi = {
  // Whether the agentic Anakin is available for this user (flag + allowlist).
  // Drives visibility of "Apply to my plan" affordances. Returns
  // { available: false } gracefully if the agent surface is off (404).
  agentStatus: async (): Promise<{ available: boolean }> => {
    try {
      return await apiFetch('/coach/agent/status');
    } catch {
      return { available: false };
    }
  },
  // Apply a Strength/Nutrition suggestion to the user's real plan.
  // For PROGRAM changes, the agent returns a `proposal` (no DB write yet) and
  // the client renders a side-by-side diff; the user taps Confirm and we call
  // confirmProposal to actually persist. For NUTRITION changes (adjust_macros)
  // the agent applies directly and `proposal` will be absent — the existing
  // single-step UX still works.
  applySuggestion: (suggestion: string): Promise<{
    reply: string;
    proposal?: {
      kind: 'program_update';
      updatedProgram: any;
      summary: string;
      changedDays?: string[];
    };
  }> =>
    apiFetch('/coach/agent/task/apply_suggestion', {
      method: 'POST', body: JSON.stringify({ input: suggestion }),
    }),
  // Persist a proposed program update (the second half of the propose →
  // confirm "Apply to my plan" flow). No LLM call — just the goal-preserving
  // validation + write path.
  // Accepts either { updatedProgram } (program_update kind) or
  // { proposedWeek, reason? } (workout_swap kind). Backend route
  // discriminates on which field is present.
  confirmProposal: (
    payload:
      | any
      | { updatedProgram: any }
      | { proposedWeek: any[]; reason?: string }
  ) => {
    const body =
      payload && (payload.updatedProgram || payload.proposedWeek)
        ? payload
        : { updatedProgram: payload };
    return apiFetch('/coach/agent/confirm-proposal', {
      method: 'POST', body: JSON.stringify(body),
    });
  },
  // Messages / chat thread
  getMessages: () => apiFetch('/coach/messages'),
  // The agent's server-side transcript. Used by the chat's reply-recovery
  // path: ~10% of /coach/agent calls die client-side (OS kills the long-held
  // socket mid tool-loop; nginx logs a 499) while the server finishes the
  // turn and persists the reply anyway — so on a network error the chat polls
  // this before telling the user Anakin was unreachable.
  agentHistory: (): Promise<{ messages?: Array<{ role: string; content: string }> }> =>
    apiFetch('/coach/agent/history'),
  // Try the agentic Anakin first; the backend allowlist (AGENT_USER_ALLOWLIST)
  // decides who gets it. A 404 means "not enabled for this user" → fall back
  // to the classic coach so everyone else is unaffected. Both endpoints return
  // a { reply } shape, so the chat UI doesn't change. The agent path can take
  // longer (it reads data + reasons), which the existing send spinner covers.
  sendChat: async (content: string) => {
    try {
      return await apiFetch('/coach/agent', { method: 'POST', body: JSON.stringify({ message: content }), timeoutMs: LONG_TIMEOUT_MS });
    } catch (err: any) {
      if (err?.status === 404) {
        return apiFetch('/coach/chat', { method: 'POST', body: JSON.stringify({ message: content }), timeoutMs: LONG_TIMEOUT_MS });
      }
      throw err;
    }
  },
  deleteThread: () => apiFetch('/coach/thread', { method: 'DELETE' }),

  // Insights
  getInsights: () => apiFetch('/coach/insights'),

  // Program
  getProgram: () => apiFetch('/coach/program'),
  // Finished-programs archive: history of prior programs with stats.
  getCompletedPrograms: () => apiFetch('/coach/completed-programs'),
  getCompletedProgram: (id: string) => apiFetch(`/coach/completed-programs/${id}`),
  // Freestyle (contract 4): archive the current program (reason 'freestyle')
  // and train from logs; restore brings back the most recent such archive
  // (404 when there is none).
  goFreestyle: (): Promise<{ ok: true; archivedId: string }> =>
    apiFetch('/coach/program/freestyle', { method: 'POST' }),
  restoreProgram: (): Promise<{ ok: true }> =>
    apiFetch('/coach/program/restore', { method: 'POST', silent404: true } as any),
  generateProgram: (data: any) =>
    apiFetch('/coach/program', { method: 'POST', body: JSON.stringify(data), timeoutMs: LONG_TIMEOUT_MS }),
  updateProgram: (data: any) =>
    apiFetch('/coach/program', { method: 'PUT', body: JSON.stringify({ program: data }) }),
  adjustProgram: (data: any) =>
    apiFetch('/coach/adjust', { method: 'POST', body: JSON.stringify(data), timeoutMs: LONG_TIMEOUT_MS }),
  applyAdjustment: (data: any) =>
    apiFetch('/coach/apply-adjustment', { method: 'POST', body: JSON.stringify(data) }),

  // Today / schedule
  getToday: () => apiFetch('/coach/today'),
  getSchedule: () => apiFetch('/coach/schedule'),
  // Swap today's workout with another day's, then re-balance the week (LLM).
  swapDay: (data: { date: string; sourceDate: string }) =>
    apiFetch('/coach/swap-day', { method: 'POST', body: JSON.stringify(data) }),
  applyWeekPlan: (data: { week: Array<{ date: string; session: any; locked?: boolean }>; reason?: string }) =>
    apiFetch('/coach/apply-week-plan', { method: 'POST', body: JSON.stringify(data) }),

  // Nutrition
  generateNutritionPlan: (data: any) =>
    apiFetch('/coach/nutrition-plan', { method: 'POST', body: JSON.stringify(data) }),
  getMealSuggestions: (data: any) =>
    apiFetch('/coach/meal-suggestions', { method: 'POST', body: JSON.stringify(data) }),
  setNutritionBudget: (data: any) =>
    apiFetch('/coach/budget', { method: 'PUT', body: JSON.stringify(data) }),
  adjustNutrition: (data: any) =>
    apiFetch('/coach/nutrition-adjustment', { method: 'PUT', body: JSON.stringify(data) }),

  // Analytics / body weight
  getAnalytics: () => apiFetch('/coach/analytics'),
  // Body weight is stored canonically in kilograms. Callers convert the user's
  // typed value via useUnits().toKg() before calling this. (Legacy weightLbs is
  // still accepted by the backend, but new code sends weightKg.)
  logBodyWeight: (weightKg: number, date?: string) =>
    apiFetch('/coach/body-weight', {
      method: 'POST',
      body: JSON.stringify({ weightKg, date: date || (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })() }),
    }).then(withMoment),
  getBodyWeight: () => apiFetch('/coach/body-weight'),

  // Wellness
  getWellnessCheckins: () => apiFetch('/wellness/checkins'),
  postCheckin: (data: {
    date?: string;
    mood?: number;
    energy?: number;
    sleepHours?: number;
    stress?: number;
    hrv?: number;
    notes?: string;
  }) => apiFetch('/wellness/checkin', {
    method: 'POST',
    body: JSON.stringify({
      date: data.date || (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })(),
      mood: data.mood ?? 5,
      energy: data.energy ?? 5,
      sleepHours: data.sleepHours ?? 7,
      stress: data.stress ?? 5,
      ...(data.hrv !== undefined ? { hrv: data.hrv } : {}),
      ...(data.notes ? { notes: data.notes } : {}),
    }),
  }),

  // v2 check-in: sends only what was answered — a skipped question stays
  // blank on the server instead of becoming a 5 (postCheckin fills defaults).
  postAnsweredCheckin: (data: { date: string; sleepHours?: number; mood?: number; energy?: number; stress?: number }) =>
    apiFetch('/wellness/checkin', {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined && v !== null))),
    }),

  // Payments
  getPaymentsStatus: () => apiFetch('/payments/status'),
  getPaymentsPortal: () => apiFetch('/payments/portal', { method: 'POST' }),

  // Strength profile
  getStrengthProfile: () => apiFetch('/strength/profile'),

  // Welcome message
  getWelcomeMessage: () => apiFetch('/coach/welcome'),
  dismissWelcomeMessage: () => apiFetch('/coach/welcome/dismiss', { method: 'POST' }),

  // Exercise video
  getExerciseVideo: (name: string) =>
    apiFetch(`/coach/exercise-video?name=${encodeURIComponent(name)}`),
};

// ─── Nutrition / Meal Logging API ─────────────────────────────────────────────

export interface SavedFoodItem {
  id: string;
  name: string;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  source?: string;
  useCount?: number;
  /** Stored micronutrients (server returns them; shown on the confirm sheet). */
  nutrients?: Record<string, number>;
}

export interface RecipeItemInput {
  name: string;
  quantity?: string;
  // Whole-recipe macro contribution of this ingredient (NOT per serving) —
  // the backend sums these and divides by servings.
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export interface RecipeSummary {
  id: string;
  name: string;
  servings: number;
  // Per-serving totals, denormalized server-side.
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  items: RecipeItemInput[];
  useCount: number;
  /** Per-serving micronutrients, denormalized server-side. */
  nutrients?: Record<string, number>;
}

export interface ParsedRecipeResult {
  name: string;
  servings: number;
  items: Array<Required<RecipeItemInput>>;
  /** Estimated totals for the whole recipe; divided by servings when saved. */
  nutrients: Record<string, number>;
  confidence: 'high' | 'medium' | 'low';
  notes: string;
}

export interface BarcodeLookupResult {
  code: string;
  name: string;
  brand: string | null;
  imageUrl: string | null;
  per100g: {
    calories: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
    fiberG: number | null;
    sugarG: number | null;
    sodiumMg: number | null;
    saturatedFatG?: number | null;
    cholesterolMg?: number | null;
    ironMg?: number | null;
    calciumMg?: number | null;
    magnesiumMg?: number | null;
    potassiumMg?: number | null;
    zincMg?: number | null;
    vitaminCMg?: number | null;
    vitaminB12Mcg?: number | null;
    folateMcg?: number | null;
  };
  servingSize: string | null;
  servingQuantityG: number | null;
  // 'community' = read from a nutrition label another user photographed after
  // an OpenFoodFacts miss. Same shape, so callers need no branching.
  source: 'openfoodfacts' | 'community';
  verified?: boolean;
}

/** Contract 8 meal-photo item. Unknown `visibility` values are tolerated. */
export interface MealPhotoItem {
  id: string;
  name: string;
  preparation: string | null;
  grams: number | null;
  visibility: 'full' | 'partial' | 'inferred' | string;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  per100g: { calories: number; proteinG: number; carbsG: number; fatG: number } | null;
  source: 'usda' | 'model' | string;
}

export interface MealPhotoAnalysis {
  name?: string;
  calories?: number;
  proteinG?: number;
  carbsG?: number;
  fatG?: number;
  confidence?: 'high' | 'medium' | 'low' | string;
  notes?: string;
  ingredients?: string[];
  nutrients?: Record<string, unknown>;
  items?: MealPhotoItem[];
  framingWarning?: string | null;
  noFoodDetected?: boolean;
  analysisId?: string;
  [k: string]: any;
}

export const nutritionApi = {
  // Look up a UPC/EAN/GTIN barcode in OpenFoodFacts. Throws on 404 (barcode
  // not in DB) — caller should fall through to manual entry / LLM parse.
  lookupBarcode: (code: string): Promise<BarcodeLookupResult> =>
    apiFetch(`/nutrition/barcode/${encodeURIComponent(code)}`),

  // Recover from a barcode miss: the user photographs the nutrition panel and
  // we read it. The result is cached globally, so the next person to scan that
  // product gets it instantly — this is how coverage gets built for Nigerian
  // and Gambian goods OpenFoodFacts doesn't carry.
  // Barcode missed OpenFoodFacts and the community table: a grounded web
  // search (~25-40 s). The result is a candidate the user must confirm.
  webLookupBarcode: (code: string): Promise<BarcodeLookupResult & { sources?: Array<{ title: string | null; uri: string }>; needsConfirmation?: boolean }> =>
    apiFetch(`/nutrition/barcode/${encodeURIComponent(code)}/web`, { timeoutMs: LONG_TIMEOUT_MS }),
  // "Yes, that's my product" — caches the server's web answer for everyone.
  confirmWebBarcode: (code: string): Promise<{ saved: boolean }> =>
    apiFetch(`/nutrition/barcode/${encodeURIComponent(code)}/web/confirm`, { method: 'POST' }),
  scanNutritionLabel: (
    code: string, imageBase64: string, mimeType: string,
  ): Promise<BarcodeLookupResult> =>
    apiFetch(`/nutrition/barcode/${encodeURIComponent(code)}/label`, {
      method: 'POST',
      body: JSON.stringify({ imageBase64, mimeType }),
    }),

  // SavedFood library — every meal logged via POST /nutrition/meals
  // auto-upserts into this library on the backend, so this returns the
  // user's full log history of food names + macros + use counts. Used by
  // the Manual-entry autocomplete and other quick-log surfaces.
  // `q` filters by normalized name match; empty = recent-by-useCount.
  // `recipes` rides along in the same response (additive key) so quick-log
  // surfaces can show one unified library of foods + saved recipes.
  searchFoods: (q: string, limit = 20): Promise<{ foods: SavedFoodItem[]; recipes?: RecipeSummary[] }> =>
    apiFetch(`/nutrition/foods?q=${encodeURIComponent(q)}&limit=${limit}`),
  deleteSavedFood: (id: string) => apiFetch(`/nutrition/foods/${id}`, { method: 'DELETE' }),

  // ── Recipes — MyFitnessPal-style saved dishes ──────────────────────────
  // A recipe = name + servings + ingredient list; backend stores per-serving
  // macros. Logging snapshots servings × per-serving into a normal MealEntry,
  // so editing a recipe never rewrites past logs.
  getRecipes: (q = '', limit = 50): Promise<{ recipes: RecipeSummary[] }> =>
    apiFetch(`/nutrition/recipes?q=${encodeURIComponent(q)}&limit=${limit}`),
  createRecipe: (data: { name: string; servings: number; items: RecipeItemInput[]; nutrients?: Record<string, number> }): Promise<RecipeSummary> =>
    apiFetch('/nutrition/recipes', { method: 'POST', body: JSON.stringify(data) }),
  updateRecipe: (id: string, data: { name: string; servings: number; items: RecipeItemInput[]; nutrients?: Record<string, number> }): Promise<RecipeSummary> =>
    apiFetch(`/nutrition/recipes/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteRecipe: (id: string) =>
    apiFetch(`/nutrition/recipes/${id}`, { method: 'DELETE' }),
  logRecipe: (id: string, data: { date: string; mealType: 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'meal'; servings: number }) =>
    apiFetch(`/nutrition/recipes/${id}/log`, { method: 'POST', body: JSON.stringify(data) }),
  // AI recipe parser — paste/dictate a whole recipe, get structured
  // per-ingredient macros back for review in the builder. Shares the
  // free-tier daily AI quota with parseMeal/analyzePhoto.
  parseRecipe: (description: string, servings?: number): Promise<ParsedRecipeResult> =>
    apiFetch('/nutrition/recipes/parse', {
      method: 'POST',
      body: JSON.stringify({ description, ...(servings ? { servings } : {}) }),
    }),

  // Individual meal entries
  getMeals: (date?: string) =>
    apiFetch(`/nutrition/meals${date ? `?date=${date}` : ''}`),
  logMeal: (data: {
    date: string;
    name: string;
    mealType: 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'meal';
    calories: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
    notes?: string;
    // Rich fields — forward these from the parse response so the Nutrition
    // Profile effects engine has the full nutrient vector to read. All
    // optional; omitting them logs a bare macro entry as before.
    ingredients?: string[];
    tags?: string[];
    nutrients?: Record<string, unknown>;
    source?: 'manual' | 'text' | 'photo' | 'saved_food' | 'recipe' | 'barcode';
    parseConfidence?: 'high' | 'medium' | 'low';
    nutrientMap?: Record<string, number>;
    ingredientNutrients?: Array<{ name: string; nutrients: Record<string, number> }>;
    // Gut-health enrichment (gut-health feature; server defaults all)
    plants?: string[];
    fermentedFoods?: string[];
    ultraProcessed?: boolean;
    // Itemised photo breakdown (contract 8). Persisted via ingredients /
    // ingredientNutrients today; `items` is forward-compatible (stripped by
    // servers that don't store it).
    items?: Array<Record<string, unknown>>;
  }) => apiFetch('/nutrition/meals', { method: 'POST', body: JSON.stringify(data) }).then(withMoment),
  deleteMeal: (id: string) =>
    apiFetch(`/nutrition/meals/${id}`, { method: 'DELETE' }),

  /**
   * Partial update of an existing meal entry. Replaces the
   * delete-then-re-log workaround MealEditSheet used in v1 — keeps the
   * row's id, createdAt, and saved-food backlinks intact.
   */
  updateMeal: (id: string, data: Partial<{
    name: string;
    mealType: 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'meal';
    calories: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
    notes: string | null;
  }>) => apiFetch(`/nutrition/meals/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  }),

  // History / aggregated daily data
  getHistory: (days?: number) =>
    apiFetch(`/nutrition/history${days ? `?days=${days}` : ''}`),

  // AI meal parser — describe a meal, get macros back
  // defer: answer with the estimate at once plus a lookup job to poll (branded items).
  parseMeal: (description: string, opts: { defer?: boolean } = {}) =>
    apiFetch('/nutrition/parse-meal', { method: 'POST', body: JSON.stringify({ description, ...(opts.defer ? { defer: true } : {}) }), timeoutMs: LONG_TIMEOUT_MS }),
  foodLookup: (id: string): Promise<{ id: string; done: boolean; steps: { id: string; verb: 'Reading' | 'Searched' | 'Checked'; text: string }[]; result: any | null }> =>
    apiFetch(`/nutrition/food-lookup/${encodeURIComponent(id)}`),

  // Gemini vision — analyze a photo of a meal, get macros back
  analyzePhoto: (imageBase64: string, mimeType: string) =>
    apiFetch('/nutrition/analyze-photo', { method: 'POST', body: JSON.stringify({ imageBase64, mimeType }), timeoutMs: LONG_TIMEOUT_MS }),
  // Contract 8: 1–3 photos of ONE meal, and/or "add photo" with the items
  // already on the review list (the response then carries only NEW items).
  // images[] only — the photos are the bulk of the upload, so the first one
  // isn't duplicated as the legacy imageBase64 (the backend ships first).
  analyzePhotos: (input: {
    images: Array<{ base64: string; mimeType: string }>;
    existingItems?: MealPhotoItem[];
    regionHint?: string;
  }): Promise<MealPhotoAnalysis> =>
    apiFetch('/nutrition/analyze-photo', {
      method: 'POST',
      body: JSON.stringify({
        images: input.images,
        ...(input.existingItems ? { existingItems: input.existingItems } : {}),
        ...(input.regionHint ? { regionHint: input.regionHint } : {}),
      }),
      timeoutMs: LONG_TIMEOUT_MS,
    }),

  /**
   * Anakin-ranked meal suggestions tailored to today's remaining macros.
   * Powers the SuggestSheet — server-side LLM scoring beats the v1 static
   * template ranker because it can pull goal/budget context the client
   * doesn't have.
   */
  suggestMeals: (input: {
    remaining: { kcal: number; protein: number; carbs: number; fat: number };
    slot?: 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'meal' | null;
  }) => apiFetch('/nutrition/suggest-meals', {
    method: 'POST',
    body: JSON.stringify(input),
    timeoutMs: LONG_TIMEOUT_MS,
  }),

  /** Transcribe a voice recording. Powers the VoiceSheet. */
  transcribeAudio: (audioBase64: string, mimeType: string) =>
    apiFetch('/nutrition/transcribe', {
      method: 'POST',
      body: JSON.stringify({ audioBase64, mimeType }),
      timeoutMs: LONG_TIMEOUT_MS,
    }),

  // AI-generated nutrition profile (aggregates 90 days + LLM insights)
  getProfile: () => apiFetch('/nutrition/profile', { timeoutMs: LONG_TIMEOUT_MS }),

  // ── Gut-health feature (2026-07) ──
  getAssessment: () => apiFetch('/nutrition/assessment'),
  saveAssessment: (assessment: Record<string, unknown>) =>
    apiFetch('/nutrition/assessment', { method: 'POST', body: JSON.stringify(assessment) }),
  generateNutritionPlan: () =>
    apiFetch('/nutrition/plan/generate', { method: 'POST', timeoutMs: LONG_TIMEOUT_MS }),
  getNutritionPlan: () => apiFetch('/nutrition/plan', { silent404: true } as any),
  getMicrosDaily: (date?: string) =>
    apiFetch(`/nutrition/micros/daily${date ? `?date=${date}` : ''}`),
  getGutWeek: (end?: string) =>
    apiFetch(`/nutrition/gut/week${end ? `?end=${end}` : ''}`),
  scanOrder: (imageBase64: string, mimeType: string) =>
    apiFetch('/nutrition/order-scan', { method: 'POST', body: JSON.stringify({ imageBase64, mimeType }), timeoutMs: LONG_TIMEOUT_MS }),
  logOrder: (data: {
    date?: string; mealType?: string; vendor?: string | null;
    items: Array<Record<string, unknown>>;
  }) => apiFetch('/nutrition/order-log', { method: 'POST', body: JSON.stringify(data) }),
};

// ─── Nutrition Profile (effects-first, Strength → Nutrition) ──────────────────
// Read-only companion to the Strength Profile. Consumes the deterministic
// body-system engine; logging still lives in Coach → Nutrition.

export type NpStatus = 'ok' | 'warn' | 'low';

// Which window the profile describes. For 7d/30d every figure is the MEAN DAILY
// intake across the window's LOGGED days — unlogged days are excluded, not
// counted as zero. That's why the client must relabel "kcal logged" as a daily
// rate: the number is a per-day average, not a window total.
export type NpRange = 'today' | '7d' | '30d';

// Fields every ranged endpoint echoes back. `range` is load-bearing: backend
// and mobile ship independently, so a new build against an old server would
// otherwise render today's numbers under a "30 days" pill. Callers compare it
// against what they asked for and refuse the mismatch.
export interface NpWindowMeta {
  range?: NpRange;
  windowDays?: number;
  startDate?: string;
  endDate?: string;
  loggedDays?: number;
  partialDays?: number;
  avgDaily?: boolean;
  daysOverCeiling?: Record<string, number>;
}

export interface NpWindowDay {
  date: string;
  logged: boolean;
  mealCount: number;
  kcal: number;
}

export interface NpSystem {
  id: 'recovery' | 'cognition' | 'energy' | 'sleep' | 'mood';
  name: string;
  status: NpStatus;
  score: number;
  driver: string;
  chips: string[];
}

export interface NpDayProfile extends NpWindowMeta {
  date: string;
  hasData: boolean;
  mealsLogged: number;
  kcalLogged?: number;
  microCoveragePct?: number;
  profileScore?: number;
  profileScoreProvisional?: boolean;
  headline?: string;
  systems?: NpSystem[];
  topMove?: { title: string; mechanism: string; gain: string } | null;
  // `meals` on today only; `days` on 7d/30d — a month of undifferentiated meal
  // rows is neither readable nor a bounded payload.
  meals?: Array<{ id: string; name: string; mealType: string; calories: number }>;
  days?: NpWindowDay[];
  // Scoring averaged intake is NOT the same as averaging per-day scores (1650/0
  // choline → 100% vs 50%). The hero shows the former as "your typical day";
  // these are the latter, matching what the trend chart's bars average to.
  meanDailyProfileScore?: number;
  meanDailyCoveragePct?: number;
  extras?: Array<{ key: string; amount: number }>;
}

export interface NpDriverLine {
  key: string; label: string; unit: string;
  amount: number; target: number; pct: number; status: NpStatus; tracked: boolean;
}

export interface NpEffectDetail extends NpWindowMeta {
  systemId: string; name: string; status: NpStatus; score: number;
  summary: string; drivers: NpDriverLine[]; mechanisms: string[]; watchFor: string | null;
  hasData?: boolean;
  // Ceiling nutrients are exposure, not a mean — an averaged sodium figure that
  // reads "ok" can still hide a 4600 mg day, so the spikes are counted per day.
  ceilingSpikes?: Array<{ key: string; label: string; days: number }>;
}

export interface NpNutrientDetail extends NpWindowMeta {
  key: string; label: string; tag: string | null; unit: string;
  current: string; target: string; pct: number; status: NpStatus; ceiling: boolean;
  chain: Array<{ title: string; body: string }>;
  why: string;
  sources: Array<{ food: string; amount: string }>;
  recommendation: string;
  watchFor: string | null;
}

export interface NpMealBreakdown {
  id: string; name: string; mealType: string; kcal: number; loggedAt: string;
  macros: { proteinG: number; carbsG: number; fatG: number };
  ingredients: Array<{ name: string; resolved: boolean; chips: string[] }>;
}

export interface NpTrend {
  range: string;
  // One entry per calendar day in the window. `logged: false` = nothing logged
  // that day (render a gap, not a 0% bar — they mean different things).
  series: Array<{ date: string; coveragePct: number; profileScore: number; logged: boolean }>;
  consistency: Array<{ key: string; label: string; pctDaysOnTarget: number }>;
  loggedDays: number;
  partialDays?: number;
  daysOverCeiling?: Record<string, number>;
}

export interface NpRecommendation {
  name: string; serving: string; category: string; gain: string; mechanism: string;
  prefill: { name: string; source: string };
}

// `date` always anchors the window's END and is the caller's LOCAL day (see
// localDate.ts) — anchoring on the server's UTC day would hide meals logged
// this evening. `range` defaults to today server-side, so it's only sent when
// it's actually a window; that keeps the today request byte-identical to what
// older builds send.
function npQuery(date?: string, range: NpRange = 'today'): string {
  const parts: string[] = [];
  if (date) parts.push(`date=${date}`);
  if (range !== 'today') parts.push(`range=${range}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

export interface MicroRow {
  key: string; label: string; unit: string; amount: number; target: number; pct: number; ceiling: boolean;
  fromSupplements: number; sources: { name: string; amount: number; supplement: boolean }[];
  ul: number | null; overUl: boolean; ulNote?: string; hasDetail: boolean;
}
export interface MicroDay { date: string; mealsLogged: number; groups: { title: string; rows: MicroRow[] }[]; overUl: MicroRow[]; supplements: string[] }

export const nutritionProfileApi = {
  /** Every micronutrient for the day: % of target, food vs supplements, sources, upper-limit flags. */
  getMicros: (date: string): Promise<MicroDay> => apiFetch(`/nutrition-profile/micros?date=${date}`),
  getDay: (date?: string, range: NpRange = 'today'): Promise<NpDayProfile> =>
    apiFetch(`/nutrition-profile${npQuery(date, range)}`),
  getEffect: (systemId: string, date?: string, range: NpRange = 'today'): Promise<NpEffectDetail> =>
    apiFetch(`/nutrition-profile/effect/${systemId}${npQuery(date, range)}`),
  getNutrient: (key: string, date?: string, range: NpRange = 'today'): Promise<NpNutrientDetail> =>
    apiFetch(`/nutrition-profile/nutrient/${key}${npQuery(date, range)}`),
  getMeal: (mealId: string): Promise<NpMealBreakdown> =>
    apiFetch(`/nutrition-profile/meal/${mealId}`),
  getTrend: (range: '7d' | '30d' = '7d', date?: string): Promise<NpTrend> =>
    apiFetch(`/nutrition-profile/trend?range=${range}${date ? `&date=${date}` : ''}`),
  getRecommendations: (date?: string, range: NpRange = 'today'): Promise<{ date: string; recommendations: NpRecommendation[] } & NpWindowMeta> =>
    apiFetch(`/nutrition-profile/recommendations${npQuery(date, range)}`),
};

// ─── Workouts API ─────────────────────────────────────────────────────────────

export const workoutsApi = {
  getWorkouts: () => apiFetch('/workouts'),
  getWorkoutByDate: (date: string) => apiFetch(`/workouts/${date}`),
  logWorkout: (data: {
    date: string;
    title?: string;
    exercises: Array<{
      name: string;
      sets: number;
      reps: string;
      weightKg?: number | null;
      rpe?: number | null;
      notes?: string | null;
      // True for unloaded movements (abs, push-ups, etc.). Lets progress be
      // tracked by reps rather than load.
      bodyweight?: boolean;
      // Per-set breakdown, used when weights/reps vary across sets within
      // the same exercise (e.g. 135x4 → 100x8 → 100x8). When present, the
      // backend uses this for e1RM / strength-profile signals; the top-level
      // weightKg/reps are kept as a summary of the top set.
      setEntries?: Array<{
        weightKg?: number | null;
        reps: number;
        rpe?: number | null;
      }>;
    }>;
    notes?: string;
    duration?: number;
    // Which planned program day this log fulfils (from /coach/today). Lets the
    // adaptation engine score the session against the plan. Omit for ad-hoc.
    programDayRef?: { phaseIndex: number; dayIndex: number; weekNumber?: number; day?: string | null } | null;
  }) => apiFetch('/workouts', { method: 'POST', body: JSON.stringify(data) }).then(withMoment),
  deleteWorkout: (id: string) => apiFetch(`/workouts/${id}`, { method: 'DELETE' }),
  // "Last time" for a whole session's exercises in one round-trip: recent
  // exposures, the program target, and how the last session scored.
  lastForExercises: (names: string[]): Promise<{ results: ExerciseLast[] }> =>
    apiFetch('/workouts/exercises/last', { method: 'POST', body: JSON.stringify({ names }) }),
  // Workouts pasted from somewhere else (usually the notes app), read into
  // sessions for the log sheet to prefill. Nothing is saved by this call.
  parseNotes: (text: string): Promise<ParsedNotesResponse> =>
    apiFetch('/workouts/parse-notes', { method: 'POST', body: JSON.stringify({ text }), timeoutMs: LONG_TIMEOUT_MS }),
  // Exercise picker (contract 2): the user's own logged names first, then the
  // seed library. Works regardless of flags; callers fall back to a static
  // list when offline.
  exerciseNames: (q: string, limit = 20): Promise<{ names: ExerciseNameOption[] }> =>
    apiFetch(`/workouts/exercise-names?q=${encodeURIComponent(q)}&limit=${limit}`, { timeoutMs: 8000 }),
};

export interface ExerciseNameOption {
  name: string;
  canonical: string;
  source: 'history' | 'library';
  lastDate: string | null;
  count: number;
}

export type SuggestionAction =
  | 'add_load' | 'add_rep' | 'add_set' | 'hold' | 'reset' | 'resume' | 'deload' | 'drop_set' | 'repeat';

/** Next-session suggestion (contract 1). Null when logAdaptation is off or < 2 exposures. */
export interface ExerciseSuggestion {
  weightKg: number | null;
  reps: string;
  sets: number;
  rpe: number | null;
  action: SuggestionAction;
  basis: 'applied_target' | 'program_target' | 'trend';
  note: string;
  proposalId: string | null;
}

export interface ParsedNoteExercise {
  name: string;
  sets: number;
  reps: string;
  /** In `unit`; null when unloaded or not written down. */
  weight: number | null;
  rpe: number | null;
  notes: string | null;
  bodyweight: boolean;
  setEntries: Array<{ weight: number | null; reps: number; rpe: number | null }> | null;
}
export interface ParsedNoteWorkout { date: string | null; title: string | null; exercises: ParsedNoteExercise[] }
export interface ParsedNotesResponse { workouts: ParsedNoteWorkout[]; unparsed: string[]; unit: 'kg' | 'lbs'; today: string }

export interface ExerciseLast {
  name: string;
  key: string | null;
  exposures: Array<{
    date: string;
    sets: Array<{ weightKg: number | null; reps: number; rpe: number | null }>;
    top: { weightKg: number | null; reps: number; rpe: number | null } | null;
    e1rmKg: number;
    confidence: number;
  }>;
  target: { targetWeightKg: number | null; targetRPE: number | null; reps: string; sets: number } | null;
  lastScore: { result: string; note: string; rpeDelta: number | null; loadDeltaKg: number | null } | null;
  unitPref: 'metric' | 'imperial';
  /** Additive (contract 1) — absent on older servers. */
  suggestion?: ExerciseSuggestion | null;
}

// ─── Adaptive progression ─────────────────────────────────────────────────────
// Proposals Axiom makes about a program. Nothing is applied without `decide`.

export const adaptationApi = {
  pending: (): Promise<{ enabled: boolean; proposals: any[] }> => apiFetch('/adaptation/pending'),
  history: (): Promise<{ proposals: any[] }> => apiFetch('/adaptation/history'),
  // Idempotent: existing users get a one-time "we looked back at your
  // history" proposal; everyone else gets a cohort label and nothing pending.
  bootstrap: (): Promise<{ enabled: boolean; cohort: string; proposal?: any }> =>
    apiFetch('/adaptation/bootstrap', { method: 'POST' }),
  // `edits` (the "Adjust" path): load_change edits carry { key, targetWeightKg };
  // next_session edits may also carry reps/sets (contract 5 — targetWeightKg
  // is the edited toWeightKg).
  decide: (
    id: string,
    action: 'apply' | 'decline' | 'snooze',
    opts: { edits?: Array<{ key: string; targetWeightKg: number | null; reps?: string; sets?: number }>; snoozeDays?: number } = {},
  ) => apiFetch(`/adaptation/${id}/decide`, { method: 'POST', body: JSON.stringify({ action, ...opts }) }),
  undo: (id: string) => apiFetch(`/adaptation/${id}/undo`, { method: 'POST' }),
};

// ─── Freestyle training + phase (Oct 2026) ───────────────────────────────────

export type TrainingPhase =
  | 'building_strength' | 'cutting' | 'cut_too_aggressive' | 'building_muscle'
  | 'recomp' | 'plateau' | 'rebuilding_consistency' | 'unknown';

/** Contract 6. */
export interface PhaseResult {
  inferred: TrainingPhase;
  confidence: number;
  evidence: Array<{ label: string; value: string }>;
  since: string | null;
  confirmed: { phase: TrainingPhase; confirmedAt: string; source: 'confirmed' | 'user_set' } | null;
  effective: TrainingPhase;
  maintenanceKcal: number | null;
  maintenanceSource: 'adaptive' | 'formula' | null;
  statedGoalMismatch: string | null;
}

export interface FreestyleLiftTrend {
  key: string;
  name: string;
  trend: 'progressing' | 'plateau' | 'declining' | 'insufficient';
  pctPerWeek: number;
  spark: number[];
  lastTop: { weightKg: number | null; reps: number; rpe: number | null } | null;
  lastDate: string;
}

/** Contract 3. */
export interface FreestyleHome {
  enabled: boolean;
  hasProgram: boolean;
  recentSessions: Array<{ id: string; date: string; title: string | null; exerciseCount: number; setCount: number; topLifts: string[] }>;
  liftTrends: FreestyleLiftTrend[];
  phase: PhaseResult | null;
  pendingProposals: number;
  weeklySessions: number[];
}

export const trainingApi = {
  freestyle: (): Promise<FreestyleHome> => apiFetch('/training/freestyle'),
  phase: (): Promise<PhaseResult> => apiFetch('/training/phase'),
  setPhase: (phase: TrainingPhase | 'auto'): Promise<PhaseResult | { ok: true }> =>
    apiFetch('/training/phase', { method: 'POST', body: JSON.stringify({ phase }) }),
};

// ─── Social API ───────────────────────────────────────────────────────────────

/**
 * Put deduplicated avatars back onto the inline author objects.
 *
 * The feed sends each distinct author once in an `authors` map rather than
 * repeating an ~84 KB avatarBase64 on every post and every comment. Restoring
 * them here means the rest of the app sees exactly the shape it always has,
 * so the saving is purely on the wire and no component had to change.
 *
 * Tolerant by design: an old server that doesn't send `authors` falls straight
 * through, and an author missing from the map keeps whatever it already had.
 */
export function rehydrateAuthors(res: any): any {
  const authors = res?.authors;
  if (!authors || !Array.isArray(res?.items)) return res;

  const fill = (person: any) => {
    if (!person?.id) return;
    if (person.avatarBase64 == null) {
      const known = authors[person.id];
      if (known?.avatarBase64 != null) person.avatarBase64 = known.avatarBase64;
    }
  };

  for (const item of res.items) {
    if (item?.kind !== 'post') continue;
    fill(item.data?.sharer);
    for (const c of item.data?.comments ?? []) fill(c?.author);
  }
  return res;
}

export const socialApi = {
  // Notification badge counts (unread DMs + pending friend requests)
  getNotificationCounts: () => apiFetch('/social/notifications/counts'),

  // Leaderboard
  getLeaderboard: (lift: string) => apiFetch(`/social/leaderboard?lift=${encodeURIComponent(lift)}`),
  getLeaderboardLifts: () => apiFetch('/social/leaderboard/lifts'),
  /** v2 S-09: bench | squat | deadlift | total | sessions, among friends or one group; optionally per kg of bodyweight. */
  getBoard: (lift: string, scope: string, perBw: boolean) =>
    apiFetch(`/social/leaderboard/board?lift=${encodeURIComponent(lift)}&scope=${encodeURIComponent(scope)}${perBw ? '&perBw=1' : ''}`),

  // Friends
  getFriends: () => apiFetch('/social/friends'),
  getFriendRequests: () => apiFetch('/social/friends/requests'),
  sendFriendRequest: (targetUserId: string) =>
    apiFetch('/social/friends/request', { method: 'POST', body: JSON.stringify({ targetUserId }) }),
  acceptFriendRequest: (requesterId: string) =>
    apiFetch('/social/friends/accept', { method: 'POST', body: JSON.stringify({ requesterId }) }),
  declineFriendRequest: (requesterId: string) =>
    apiFetch('/social/friends/decline', { method: 'POST', body: JSON.stringify({ requesterId }) }),
  removeFriend: (userId: string) => apiFetch(`/social/friends/${userId}`, { method: 'DELETE' }),
  blockUser: (targetUserId: string) =>
    apiFetch('/social/friends/block', { method: 'POST', body: JSON.stringify({ targetUserId }) }),
  /** Block from anywhere (profile, comment, DM) — Guideline 1.2. */
  blockUserById: (userId: string) =>
    apiFetch(`/social/users/${encodeURIComponent(userId)}/block`, { method: 'POST' }),
  unblockUser: (userId: string) =>
    apiFetch(`/social/users/${encodeURIComponent(userId)}/block`, { method: 'DELETE' }),

  // User search
  searchUsers: (q: string) => apiFetch(`/social/users/search?q=${encodeURIComponent(q)}`),

  // Conversations
  getConversations: () => apiFetch('/social/conversations'),
  createConversation: (participantId: string) =>
    apiFetch('/social/conversations', { method: 'POST', body: JSON.stringify({ participantId }) }),
  getMessages: (conversationId: string, limit?: number, before?: string) =>
    apiFetch(`/social/conversations/${conversationId}/messages?limit=${limit ?? 50}${before ? `&before=${before}` : ''}`),
  sendMessage: (conversationId: string, body: string) =>
    apiFetch(`/social/conversations/${conversationId}/messages`, { method: 'POST', body: JSON.stringify({ body }) }),
  markRead: (conversationId: string) =>
    apiFetch(`/social/conversations/${conversationId}/read`, { method: 'POST' }),
  pollMessages: (conversationId: string, after?: string) =>
    apiFetch(`/social/conversations/${conversationId}/poll${after ? `?after=${after}` : ''}`),

  // Sharing
  shareItem: (data: { recipientId?: string; itemType: string; itemId?: string; payload: object; caption?: string; visibility?: 'friends' | 'public' }) =>
    apiFetch('/social/share', { method: 'POST', body: JSON.stringify(data) }),
  getSharedFeed: () => apiFetch('/social/shared-feed'),
  // Feed loader. Always sends `slim=1` so the backend strips inline
  // imageBase64 — PostCard knows to lazy-load via /posts/:id/image when it
  // sees `hasImage:true` instead of the raw blob. That alone cut the
  // response from ~11MB to ~4MB.
  //
  // includeResearch defaults to TRUE: research items should be in the feed
  // on every load. The Research button stays as a way to force-refresh
  // articles from PubMed, but is no longer the *only* way to see them.
  //
  // Also sends `authors=1`: the server hoists each distinct author into an
  // `authors` map instead of repeating their ~84 KB avatarBase64 on every post
  // and every comment. Measured on a real 35-item page: 53 blobs but only 3
  // distinct, so 3.45 MB of a 3.69 MB response was duplicate bytes.
  // rehydrateAuthors() puts the avatars back before anything downstream sees
  // the data, so PostCard and friends keep reading `sharer.avatarBase64` and
  // need no changes — the dedup exists only on the wire.
  getFeed: async (opts?: { fresh?: boolean; includeResearch?: boolean; before?: string | null; limit?: number }) => {
    const params = new URLSearchParams();
    params.set('slim', '1');
    params.set('authors', '1');
    if (opts?.fresh) params.set('fresh', '1');
    if (opts?.includeResearch === false) params.set('include_research', '0');
    // v2 Feed paging: the server returns nextCursor; pass it back as `before`.
    if (opts?.before) params.set('before', opts.before);
    if (opts?.limit) params.set('limit', String(opts.limit));
    // 15s cap: the default (cached) feed returns in well under a second; if the
    // server is stuck, fail fast with a clean error instead of hanging the tab.
    const res = await apiFetch(`/social/feed?${params.toString()}`, { timeoutMs: 15000 });
    return rehydrateAuthors(res);
  },
  // Articles-only endpoint. Called when the user explicitly taps "Get fresh
  // research" — slower fetches are acceptable since the user opted in.
  getFeedArticles: (opts?: { fresh?: boolean }) =>
    apiFetch(`/social/feed/articles${opts?.fresh ? '?fresh=1' : ''}`),
  // Polled periodically to populate the Twitter-style "N new posts" pill.
  getNewPostCount: (afterIso: string) =>
    apiFetch(`/social/feed/new-count?after=${encodeURIComponent(afterIso)}`),

  // Saved articles
  saveArticle: (articleId: string) =>
    apiFetch(`/social/articles/${articleId}/save`, { method: 'POST' }),
  unsaveArticle: (articleId: string) =>
    apiFetch(`/social/articles/${articleId}/save`, { method: 'DELETE' }),
  getSavedArticles: () => apiFetch('/social/articles/saved'),
  forwardArticle: (articleId: string, recipientId: string, message?: string) =>
    apiFetch(`/social/articles/${articleId}/forward`, {
      method: 'POST',
      body: JSON.stringify({ recipientId, message }),
    }),

  // Saved posts & workouts (v2 Feed · Saved) and post search
  savePost: (postId: string) => apiFetch(`/social/posts/${postId}/save`, { method: 'POST' }),
  unsavePost: (postId: string) => apiFetch(`/social/posts/${postId}/save`, { method: 'DELETE' }),
  getSaved: (type: 'all' | 'workouts' | 'posts' | 'articles' = 'all') => apiFetch(`/social/saved?type=${type}`),
  searchPosts: (q: string) => apiFetch(`/social/posts/search?q=${encodeURIComponent(q)}`),
  getPost: (postId: string) => apiFetch(`/social/posts/${postId}`),

  // Reactions
  reactToPost: (postId: string) =>
    apiFetch(`/social/posts/${postId}/react`, { method: 'POST' }),

  // Lazy-load full image for a post (feed responses strip imageBase64)
  getPostImage: (postId: string) => apiFetch(`/social/posts/${postId}/image`),

  // Comments
  getComments: (postId: string) => apiFetch(`/social/posts/${postId}/comments`),
  addComment: (postId: string, text: string) =>
    apiFetch(`/social/posts/${postId}/comments`, { method: 'POST', body: JSON.stringify({ text }) }),

  // Forward (send to DM)
  forwardPost: (postId: string, recipientId: string, message?: string) =>
    apiFetch(`/social/posts/${postId}/forward`, { method: 'POST', body: JSON.stringify({ recipientId, message }) }),

  // Forward a workout (planned program day OR a logged session) to a friend's DM
  forwardWorkout: (
    recipientId: string,
    kind: 'planned' | 'logged',
    workout: Record<string, unknown>,
    note?: string,
  ) =>
    apiFetch('/social/workouts/forward', {
      method: 'POST',
      body: JSON.stringify({ recipientId, kind, workout, note }),
    }),

  // Invite
  getInviteLink: () => apiFetch('/social/invite'),

  // Delete own post
  deletePost: (postId: string) =>
    apiFetch(`/social/posts/${postId}`, { method: 'DELETE' }),

  // Content moderation (required by Apple App Store for UGC)
  // reason ∈ sexual | harassment | hate | violence | spam | impersonation |
  // self_harm | misinformation | other (the server 400s anything else).
  reportPost: (itemId: string, reason: string, targetType: 'post' | 'comment' | 'message' | 'user' = 'post', details?: string) =>
    apiFetch('/social/report', { method: 'POST', body: JSON.stringify({ itemId, reason, targetType, ...(details ? { details } : {}) }) }),
};

// ─── Train Together API ───────────────────────────────────────────────────────
// Overlap finder + partner-workout pins. Schedules are only visible when both
// sides opted in (scheduleSharing) and the friendship is accepted.

export const trainTogetherApi = {
  getSharing: () => apiFetch('/train-together/sharing'),
  setSharing: (enabled: boolean) =>
    apiFetch('/train-together/sharing', { method: 'PUT', body: JSON.stringify({ enabled }) }),

  // Accepted friends annotated with selectability (sharing + has a program)
  getFriends: () => apiFetch('/train-together/friends'),

  // The overlap matrix for me + selected friends over the next N weeks
  getOverlap: (friendIds: string[], weeks: number = 2) =>
    apiFetch(`/train-together/overlap?friendIds=${friendIds.map(encodeURIComponent).join(',')}&weeks=${weeks}`),

  // Pins (planned shared workouts)
  createPin: (date: string, memberIds: string[], note?: string) =>
    apiFetch('/train-together/pins', { method: 'POST', body: JSON.stringify({ date, memberIds, note }) }),
  getPins: () => apiFetch('/train-together/pins'),
  getPin: (pinId: string) => apiFetch(`/train-together/pins/${pinId}`),
  respondToPin: (pinId: string, response: 'accepted' | 'declined') =>
    apiFetch(`/train-together/pins/${pinId}/respond`, { method: 'POST', body: JSON.stringify({ response }) }),
  deletePin: (pinId: string) => apiFetch(`/train-together/pins/${pinId}`, { method: 'DELETE' }),

  // "Ask" pill — nudge a friend who hasn't turned on sharing
  nudge: (friendId: string) =>
    apiFetch('/train-together/nudge', { method: 'POST', body: JSON.stringify({ friendId }) }),

  // Shared session ("Build us a shared workout", spec §10)
  buildSharedSession: (pinId: string) =>
    apiFetch(`/train-together/pins/${pinId}/shared-session`, { method: 'POST' }),
  respondSharedSession: (pinId: string, response: 'accepted' | 'declined') =>
    apiFetch(`/train-together/pins/${pinId}/shared-session/respond`, { method: 'POST', body: JSON.stringify({ response }) }),
};

// ─── Institution API ──────────────────────────────────────────────────────────

export const institutionApi = {
  getInstitution: (slug: string) => apiFetch(`/institutions/${slug}`),
  getMembers: (slug: string) => apiFetch(`/institutions/${slug}/members`),
  getAthletes: (slug: string) => apiFetch(`/institutions/${slug}/athletes`),
  getAthleteDetail: (slug: string, userId: string) =>
    apiFetch(`/institutions/${slug}/athletes/${userId}`),
  getCoachInfo: (slug: string) => apiFetch(`/institutions/${slug}/coach-info`),
  invite: (slug: string, data: { email?: string; role?: string; expiresIn?: number }) =>
    apiFetch(`/institutions/${slug}/invite`, { method: 'POST', body: JSON.stringify(data) }),
  validateInvite: (token: string) => apiFetch(`/institutions/invite/${token}`),
  claimInvite: (token: string) =>
    apiFetch(`/institutions/invite/${token}/claim`, { method: 'POST' }),
  messageAthlete: (slug: string, userId: string, body: string) =>
    apiFetch(`/institutions/${slug}/athletes/${userId}/message`, { method: 'POST', body: JSON.stringify({ body }) }),
};



// ─── Payments API ─────────────────────────────────────────────────────────────

export const paymentsApi = {
  // Returns Stripe publishable key — safe to expose to clients
  getConfig: () => apiFetch('/payments/config', {}, false),

  // Subscription state for rail-aware UI (tier + Stripe subStatus)
  getPaymentsStatus: () => apiFetch('/payments/status'),
  // Stripe Customer Portal session — swap card / cancel / invoices
  getPaymentsPortal: () => apiFetch('/payments/portal', { method: 'POST' }),

  // Creates a subscription and returns a PaymentIntent client_secret.
  // Pass promoCode to apply a Stripe Promotion Code discount (validated server-side).
  createSubscriptionIntent: (promoCode?: string) =>
    apiFetch('/payments/create-subscription-intent', {
      method: 'POST',
      body: JSON.stringify({ promoCode: promoCode ?? null }),
    }),
};

// ─── Multipart upload helper ────────────────────────────────────────────────
//
// apiFetch always sends Content-Type: application/json, which breaks
// multipart bodies (RN must set the multipart boundary itself). This is a
// thin sibling that attaches the Bearer token but lets fetch own the
// Content-Type for a FormData body. Used by form-video upload.
export async function apiUpload(path: string, form: FormData, extraHeaders?: Record<string, string>, signal?: AbortSignal): Promise<any> {
  const headers: Record<string, string> = { ...(extraHeaders ?? {}) };
  const token = await getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const url = `${API_BASE}${path}`;
  log.debug(`[API] POST(upload) ${path}`);
  // Form-video analysis can run 60-90s end-to-end (upload + GCS save +
  // Vertex Gemini inference). RN's default fetch timeout on iOS is 60s,
  // which was causing "Network req failed" 499s — extend to 3 min.
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 180_000);
  // A caller-owned signal (e.g. the user skipping mid-upload) cancels too.
  signal?.addEventListener('abort', () => controller.abort());
  try {
    const res = await fetch(url, { method: 'POST', headers, body: form, signal: controller.signal });
    clearTimeout(timeoutId);
    log.debug(`[API] ${path} -> ${res.status}`);
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      let parsed: any = {};
      try { parsed = JSON.parse(errBody); } catch {}
      const message = parsed.error || parsed.message || `API error: ${res.status}`;
      const error = new Error(message);
      (error as any).status = res.status;
      (error as any).body = parsed;
      if (typeof parsed?.code === 'string') (error as any).code = parsed.code;
      if (isOutOfCredits(res.status, parsed)) emitOutOfCredits(parsed);
      throw error;
    }
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  } catch (err: any) {
    clearTimeout(timeoutId);
    if (err?.status) throw err;
    // Distinguish "timed out after 3 min" from a generic network failure so
    // the UI can show a helpful message rather than the lower-level error.
    if (err?.name === 'AbortError') {
      throw new Error('Upload timed out after 3 minutes. Try a shorter clip or a stronger connection.');
    }
    log.error(`[API] Upload network error on ${path}:`, err?.message || err);
    throw new Error(`Network error: ${err?.message || 'Could not upload'}`);
  }
}

// ─── Form-video analysis API ────────────────────────────────────────────────────

export interface FormWeakness { issue: string; severity: 'minor' | 'moderate' | 'major'; cue: string }
export interface FormDrill { name: string; why: string; setsReps?: string }
/**
 * A still cut from the clip at the moment a fault happens, with the relevant
 * region bracketed. `weaknessIndex` points back into `weaknesses` so the image
 * renders beside the fault it illustrates.
 */
export interface FormReferenceFrame {
  weaknessIndex: number;
  timestampSec: number;
  /** Base64 JPEG without the data: prefix. */
  b64: string;
  box2d?: number[];
}

export interface WorkoutVideoAnalysis {
  exercise: string;
  formScore: number;
  repCount: number | null;
  strengths: string[];
  weaknesses: FormWeakness[];
  recommendedDrills: FormDrill[];
  programmingNotes: string[];
  safetyFlags: string[];
  summary: string;
  /** Present only when the user opted into keeping stills; absent on older analyses. */
  referenceFrames?: FormReferenceFrame[];
  /** What the user chose for this specific upload. */
  framesConsent?: boolean;
}
export type FormAnalysisStatus = 'pending' | 'complete' | 'failed';

// Response to POST /form-analysis/video — the upload returns immediately
// with status='pending'. The client then polls GET /:id until the row's
// status transitions to 'complete' (with `analysis` populated) or 'failed'.
export interface FormAnalysisStarted {
  id: string;
  createdAt: string;
  status: 'pending';
  usage?: { feature: string; used: number; limit: number | null; remaining: number | null; resetAt: string };
}

// Response to GET /form-analysis/:id. `analysis` is meaningful only when
// status='complete'; `errorMessage` populated on 'failed'.
export interface FormAnalysisDetail {
  id: string;
  status: FormAnalysisStatus;
  errorMessage: string | null;
  exercise: string;
  formScore: number | null;
  repCount: number | null;
  exerciseHint: string | null;
  createdAt: string;
  analysis: FormAnalysisPayload;
}

/**
 * What `analysis` actually holds over a row's life.
 *
 * Modelled as one shape with two optional halves rather than a union,
 * because that is how consumers already read it — every section in the
 * viewer is optional-chained and renders nothing when its array is absent.
 * A union would force a narrowing rewrite at every call site to express a
 * distinction the UI doesn't care about.
 *
 * An onboarding row is written twice: mode='quick' (headline/cue, no arrays)
 * within ~8s, then mode='full' (the arrays, plus onboardingHeadline/Cue
 * carrying over the line the user actually read) ~20s later. Rows from the
 * main route are only ever mode='full'; rows predating this feature have no
 * `mode` at all and must keep rendering.
 */
export interface FormAnalysisPayload extends Partial<WorkoutVideoAnalysis> {
  exercise: string;
  formScore: number;
  repCount: number | null;
  summary: string;
  mode?: 'quick' | 'full';
  /** Quick pass only: the single biggest fix. */
  headline?: string;
  /** Quick pass only: the cue that fixes it. */
  cue?: string;
  /** Full pass on an onboarding row: what the quick pass told the user. */
  onboardingHeadline?: string;
  onboardingCue?: string;
}

/**
 * The onboarding hook's payload. A `mode` discriminator rides inside
 * `analysis` because the row upgrades in place: the quick pass writes
 * mode='quick', then the background full pass rewrites the same row as
 * mode='full'. Anything reading an analysis must tolerate both shapes.
 */
export interface QuickVideoAnalysis {
  mode: 'quick';
  framesConsent?: boolean;
  referenceFrames?: FormReferenceFrame[];
  timestampSec?: number | null;
  focusTarget?: string | null;
  exercise: string;
  formScore: number;
  repCount: number | null;
  headline: string;
  cue: string;
  summary: string;
}

export interface FormAnalysisListItem {
  id: string;
  status: FormAnalysisStatus;
  exercise: string;
  formScore: number | null;
  repCount: number | null;
  createdAt: string;
}

export const formAnalysisApi = {
  /**
   * Kick off async form-video analysis. Uploads the clip, returns 202 with
   * the row id while the heavy Gemini analysis runs in the background.
   * `uri` is the local file URI from expo-image-picker (RN streams the
   * file off disk — no base64).
   */
  start: (
    uri: string,
    mimeType: string,
    exerciseHint?: string,
    saveFrames?: boolean,
  ): Promise<FormAnalysisStarted> => {
    const form = new FormData();
    const ext = (mimeType.split('/')[1] || 'mp4').replace('quicktime', 'mov');
    form.append('video', { uri, name: `form.${ext}`, type: mimeType } as any);
    if (exerciseHint?.trim()) form.append('exerciseHint', exerciseHint.trim());
    // Reference stills are opt-in per upload: the server keeps none unless this
    // is an explicit '1'. Sent every time rather than remembered server-side so
    // the choice travels with the analysis it produced.
    form.append('saveFrames', saveFrames ? '1' : '0');
    // Opt into the async/poll flow — the backend defaults to the legacy
    // synchronous 200 for clients that don't send this header.
    return apiUpload('/form-analysis/video', form, { 'X-Form-Analysis-Async': '1' });
  },

  /**
   * The first-run onboarding pass. Same upload contract as `start`, but hits
   * the route that skips the daily quota and runs the ~6s quick model, so a
   * brand-new user sees feedback before they lose interest — and can retry a
   * bad clip without burning their one free credit.
   *
   * 409 means they've already run an analysis; callers should fall back to
   * `start`. Reference stills are never requested here (no consent UI in the
   * onboarding flow), so no saveFrames field is sent.
   */
  startOnboarding: (
    uri: string,
    mimeType: string,
    saveFrames: boolean,
    exerciseHint?: string,
  ): Promise<FormAnalysisStarted> => {
    const form = new FormData();
    const ext = (mimeType.split('/')[1] || 'mp4').replace('quicktime', 'mov');
    form.append('video', { uri, name: `form.${ext}`, type: mimeType } as any);
    if (exerciseHint?.trim()) form.append('exerciseHint', exerciseHint.trim());
    // Sent explicitly every time rather than remembered server-side, so the
    // choice travels with the upload it authorised.
    form.append('saveFrames', saveFrames ? '1' : '0');
    return apiUpload('/form-analysis/onboarding', form, { 'X-Form-Analysis-Async': '1' });
  },

  list: (): Promise<{ analyses: FormAnalysisListItem[] }> => apiFetch('/form-analysis'),

  get: (id: string): Promise<FormAnalysisDetail> => apiFetch(`/form-analysis/${id}`),

  /** Delete one analysis and any reference stills stored with it. */
  remove: (id: string): Promise<{ success: true }> =>
    apiFetch(`/form-analysis/${id}`, { method: 'DELETE' }),

  /**
   * Poll GET /:id every `intervalMs` until status is terminal (complete or
   * failed) or the request runs past `timeoutMs`. Default 4s poll, 5min
   * timeout. `onTick` (optional) gets every intermediate status so the
   * caller can update progress UI as the upload moves through stages.
   * Resolves with the terminal detail; rejects on timeout/network error.
   */
  pollUntilDone: async (
    id: string,
    opts: { intervalMs?: number; timeoutMs?: number; onTick?: (s: FormAnalysisDetail) => void } = {},
  ): Promise<FormAnalysisDetail> => {
    const interval = opts.intervalMs ?? 4000;
    const timeout = opts.timeoutMs ?? 300_000; // 5 min hard ceiling
    const start = Date.now();
    while (true) {
      const detail = await apiFetch(`/form-analysis/${id}`) as FormAnalysisDetail;
      opts.onTick?.(detail);
      if (detail.status === 'complete' || detail.status === 'failed') return detail;
      if (Date.now() - start > timeout) {
        throw new Error('Analysis is taking longer than expected. Pull-to-refresh in a minute.');
      }
      await new Promise((r) => setTimeout(r, interval));
    }
  },
};

// Onboarding v3 ("Halo") — backend/src/routes/onboardingV3.ts.
/** A micronutrient that matters most for their goal, with why and what to eat for it. */
export interface OnboardingFocusNutrient { key: string; label: string; unit: string; target: number; why: string; foods: string[] }
export const onboardingV3Api = {
  targets: (intake: Record<string, unknown>): Promise<{ macros: { calories: number; proteinG: number; carbsG: number; fatG: number; fiberG: number | null }; micros: { key: string; label: string; unit: string; target: number }[]; focus?: OnboardingFocusNutrient[] }> =>
    apiFetch('/onboarding/v3/targets', { method: 'POST', body: JSON.stringify({ intake }) }),
  complete: (body: { intake: Record<string, unknown>; trainMode: 'plan' | 'freestyle'; dietMode: 'plan' | 'log'; lastLift?: { name: string; weightKg: number; reps: number } | null; homeBase?: HomeBase }): Promise<{
    kind: string; trainMode: 'plan' | 'freestyle'; dietMode: 'plan' | 'log'; programReady: boolean; programError: 'upgrade' | 'failed' | null;
    phases: { name: string; weeks: number; focus: string }[]; totalWeeks: number; reasons: string[];
    targets: { macros: { calories: number; proteinG: number; carbsG: number; fatG: number; fiberG: number | null }; micros: { key: string; label: string; unit: string; target: number }[]; focus?: OnboardingFocusNutrient[] };
    targetsSaved: boolean;
  }> => apiFetch('/onboarding/v3/complete', { method: 'POST', body: JSON.stringify(body), timeoutMs: LONG_TIMEOUT_MS }),
};
