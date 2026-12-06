// Who the companion engine runs for, and how.
//
//   off     the morning read (proactive/sweep.ts) runs as before; no events are recorded
//   shadow  the morning read still runs; the engine also wakes on events, decides, and
//           records what it would have sent (ProactiveShadowRun). Nothing is delivered
//           and nothing counts against the user's caps.
//   live    the engine delivers; the morning read skips this user.
//
//   COMPANION_ENGINE=off|shadow|live      everyone (default off)
//   COMPANION_SHADOW_USERS=a@b.com,uid    allowlist for shadow
//   COMPANION_LIVE_USERS=a@b.com,uid      allowlist for live (wins over shadow)
//
// A user sent back to shadow by the rollback rule carries
// prefsJson.companion.mode = 'shadow', which only ever lowers the mode.

export type EngineMode = 'off' | 'shadow' | 'live';

const list = (raw: string | undefined) => new Set((raw ?? '').split(',').map((v) => v.trim().toLowerCase()).filter(Boolean));
const inList = (set: Set<string>, userId: string, email?: string | null) => set.has(userId.toLowerCase()) || (!!email && set.has(email.toLowerCase()));

/** The mode the environment asks for (read on every call so tests and scripts can flip it). */
export function envModeFor(userId: string, email?: string | null, env: NodeJS.ProcessEnv = process.env): EngineMode {
  if (inList(list(env.COMPANION_LIVE_USERS), userId, email)) return 'live';
  if (inList(list(env.COMPANION_SHADOW_USERS), userId, email)) return 'shadow';
  const g = (env.COMPANION_ENGINE ?? 'off').trim().toLowerCase();
  return g === 'live' || g === 'shadow' ? g : 'off';
}

/** The per-user override stored in prefsJson (set by the rollback rule or by hand). */
export function overrideFrom(prefsJson: string | null | undefined): EngineMode | null {
  try {
    const m = prefsJson ? JSON.parse(prefsJson)?.companion?.mode : null;
    return m === 'off' || m === 'shadow' ? m : null;
  } catch { return null; }
}

const RANK: Record<EngineMode, number> = { off: 0, shadow: 1, live: 2 };

/** Pure: the lower of what the environment asks for and the user's override. */
export function resolveMode(envMode: EngineMode, override: EngineMode | null): EngineMode {
  if (!override) return envMode;
  return RANK[override] < RANK[envMode] ? override : envMode;
}

export function engineModeFor(u: { id: string; email?: string | null; prefsJson?: string | null }, env: NodeJS.ProcessEnv = process.env): EngineMode {
  return resolveMode(envModeFor(u.id, u.email, env), overrideFrom(u.prefsJson));
}

/** True when any user could be on the engine: lets hot paths skip the lookup entirely. */
export function engineAnywhere(env: NodeJS.ProcessEnv = process.env): boolean {
  const g = (env.COMPANION_ENGINE ?? 'off').trim().toLowerCase();
  return g === 'live' || g === 'shadow' || !!env.COMPANION_LIVE_USERS?.trim() || !!env.COMPANION_SHADOW_USERS?.trim();
}

const num = (raw: string | undefined, d: number, min: number, max: number) => { const n = Number(raw); return Number.isFinite(n) && n >= min && n <= max ? n : d; };

/** Tunables, read on every call. */
export function engineConfig(env: NodeJS.ProcessEnv = process.env) {
  return {
    /** Events inside this window after the first one fold into one wake-up. */
    debounceMs: num(env.COMPANION_DEBOUNCE_SECONDS, 180, 0, 3600) * 1000,
    /** A wake-up is never pushed back further than this from its first event. */
    maxDebounceMs: num(env.COMPANION_MAX_DEBOUNCE_SECONDS, 600, 0, 7200) * 1000,
    /** Model runs per user per local day. */
    dailyWakeCap: num(env.COMPANION_DAILY_WAKE_CAP, 5, 0, 50),
    /** Model runs in flight at once, across users (the process has a 1.5 GB cap). */
    maxConcurrentRuns: num(env.COMPANION_MAX_CONCURRENT_RUNS, 2, 1, 8),
    /** Per-user monthly spend ceiling in US cents; 0 = no ceiling until shadow data sets one. */
    monthlyCostCeilingCents: num(env.COMPANION_MONTHLY_COST_CENTS, 0, 0, 100_000),
    /** Local hours at which a time-boundary wake-up is raised. */
    boundaryHours: (env.COMPANION_BOUNDARY_HOURS ?? '7,17').split(',').map((h) => Number(h.trim())).filter((h) => Number.isInteger(h) && h >= 0 && h <= 23),
    /** Spread of the boundary wake-ups, so a shared hour is not one burst. */
    boundaryJitterMs: num(env.COMPANION_BOUNDARY_JITTER_SECONDS, 300, 0, 3600) * 1000,
    model: env.COMPANION_MODEL || env.AGENT_MODEL || 'claude-sonnet-5',
    economyModel: env.COMPANION_ECONOMY_MODEL || 'claude-haiku-5-5',
    maxIterations: num(env.COMPANION_MAX_ITERATIONS, 5, 1, 8),
    maxToolCalls: num(env.COMPANION_MAX_TOOL_CALLS, 8, 1, 24),
    runTimeoutMs: num(env.COMPANION_RUN_TIMEOUT_SECONDS, 110, 10, 600) * 1000,
    /** A chat turn this recent defers the wake-up. */
    chatQuietMs: num(env.COMPANION_CHAT_QUIET_SECONDS, 300, 0, 3600) * 1000,
  };
}
export type EngineConfig = ReturnType<typeof engineConfig>;
