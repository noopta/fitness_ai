// Durable timers. A ScheduledJob row survives a restart, runs once, and is
// coalesced by dedupeKey, so "wake this user in three minutes" or "ask about
// the creatine on the 10th" does not live in a setTimeout.
//
// One poller per process claims due rows with a lock (a crashed run's lock
// lapses and the job is picked up again), runs each type's handler, and never
// has more than `concurrency` handlers in flight.

import { prisma } from '../db.js';
import { systemClock, type Clock } from './time.js';
import { engineConfig } from './flags.js';

export interface JobRow { id: string; userId: string | null; type: string; runAt: Date; payloadJson: string; dedupeKey: string | null; status: string; attempts: number; createdAt: Date }
export type JobHandler = (job: JobRow, clock: Clock) => Promise<string | void>;

const handlers = new Map<string, JobHandler>();
export function registerJobHandler(type: string, fn: JobHandler): void { handlers.set(type, fn); }
export function _resetJobHandlersForTests(): void { handlers.clear(); }

export const MAX_ATTEMPTS = 3;
/** How long a claimed job stays locked before another poller may take it over. */
export const LOCK_MS = 5 * 60_000;
const RETRY_BACKOFF_MS = [60_000, 5 * 60_000];

export interface EnqueueInput {
  userId?: string | null;
  type: string;
  runAt: Date;
  payload?: Record<string, unknown>;
  /** One pending job per key. */
  dedupeKey?: string | null;
  /**
   * What a second enqueue with the same key does:
   *  replace   move runAt and replace the payload (clocked wake-ups that were re-estimated)
   *  debounce  push runAt out (never past `notAfter`) and merge payloads with `merge`
   *  keep      leave the pending job as it is
   */
  onConflict?: 'replace' | 'debounce' | 'keep';
  merge?: (existing: Record<string, unknown>, incoming: Record<string, unknown>) => Record<string, unknown>;
  /** debounce only: the latest the job may be pushed to, counted from its creation. */
  maxDelayMs?: number;
  consentCategory?: string | null;
}

const parse = (s: string | null | undefined): Record<string, unknown> => { try { const v = s ? JSON.parse(s) : {}; return v && typeof v === 'object' ? v : {}; } catch { return {}; } };

/** Add a job, or fold into the pending one with the same key. Returns the job id. */
export async function enqueueJob(i: EnqueueInput): Promise<string> {
  const payload = i.payload ?? {};
  if (i.dedupeKey) {
    const existing = await prisma.scheduledJob.findFirst({ where: { dedupeKey: i.dedupeKey, status: 'pending' }, orderBy: { createdAt: 'asc' } });
    if (existing) {
      const mode = i.onConflict ?? 'replace';
      if (mode === 'keep') return existing.id;
      if (mode === 'replace') {
        await prisma.scheduledJob.update({ where: { id: existing.id }, data: { runAt: i.runAt, payloadJson: JSON.stringify(payload) } });
        return existing.id;
      }
      const merged = i.merge ? i.merge(parse(existing.payloadJson), payload) : { ...parse(existing.payloadJson), ...payload };
      const cap = i.maxDelayMs != null ? existing.createdAt.getTime() + i.maxDelayMs : Infinity;
      const runAt = new Date(Math.min(Math.max(existing.runAt.getTime(), i.runAt.getTime()), cap));
      await prisma.scheduledJob.update({ where: { id: existing.id }, data: { runAt, payloadJson: JSON.stringify(merged) } });
      return existing.id;
    }
  }
  const row = await prisma.scheduledJob.create({ data: { userId: i.userId ?? null, type: i.type, runAt: i.runAt, payloadJson: JSON.stringify(payload), dedupeKey: i.dedupeKey ?? null, consentCategory: i.consentCategory ?? null } });
  return row.id;
}

/** Cancel pending jobs by key, by user and type, or by consent category. Returns how many. */
export async function cancelJobs(where: { dedupeKey?: string; userId?: string; type?: string; consentCategory?: string }): Promise<number> {
  if (!where.dedupeKey && !where.userId) return 0;
  const r = await prisma.scheduledJob.updateMany({ where: { status: 'pending', ...where }, data: { status: 'cancelled' } });
  return r.count;
}

export async function pendingJob(dedupeKey: string): Promise<JobRow | null> {
  return prisma.scheduledJob.findFirst({ where: { dedupeKey, status: 'pending' } }) as Promise<JobRow | null>;
}

/** Rewrite a pending job's payload (drive-by cancellation edits the trigger list). */
export async function updatePendingPayload(id: string, payload: Record<string, unknown>): Promise<void> {
  await prisma.scheduledJob.updateMany({ where: { id, status: 'pending' }, data: { payloadJson: JSON.stringify(payload) } });
}

/** Claim up to `limit` due jobs. A claim is an atomic status flip, so two pollers never run the same job. */
export async function claimDueJobs(now: Date, limit: number, types?: string[]): Promise<JobRow[]> {
  if (limit <= 0) return [];
  const due = await prisma.scheduledJob.findMany({
    where: {
      ...(types ? { type: { in: types } } : {}),
      OR: [
        { status: 'pending', runAt: { lte: now } },
        // A run whose lock lapsed: the process died mid-handler.
        { status: 'running', lockedUntil: { lt: now } },
      ],
    },
    orderBy: { runAt: 'asc' },
    take: limit * 2,
  });
  const claimed: JobRow[] = [];
  for (const j of due) {
    if (claimed.length >= limit) break;
    // Its lock lapsed MAX_ATTEMPTS times: the handler never returns. Stop retrying it.
    if (j.status === 'running' && j.attempts >= MAX_ATTEMPTS) {
      await prisma.scheduledJob.updateMany({ where: { id: j.id, status: 'running', lockedUntil: { lt: now } }, data: { status: 'failed', lastError: 'abandoned: the run never finished' } });
      continue;
    }
    const r = await prisma.scheduledJob.updateMany({
      where: { id: j.id, status: j.status, ...(j.status === 'running' ? { lockedUntil: { lt: now } } : {}) },
      data: { status: 'running', lockedUntil: new Date(now.getTime() + LOCK_MS), attempts: { increment: 1 } },
    });
    if (r.count === 1) claimed.push({ ...j, status: 'running', attempts: j.attempts + 1 } as JobRow);
  }
  return claimed;
}

async function finish(job: JobRow, now: Date, err: unknown, note?: string | void): Promise<void> {
  if (!err) {
    await prisma.scheduledJob.updateMany({ where: { id: job.id, status: 'running' }, data: { status: 'done', lockedUntil: null, lastError: note ? String(note).slice(0, 300) : null } });
    return;
  }
  const msg = String((err as any)?.message ?? err).slice(0, 300);
  if (job.attempts >= MAX_ATTEMPTS) {
    await prisma.scheduledJob.updateMany({ where: { id: job.id }, data: { status: 'failed', lockedUntil: null, lastError: msg } });
    console.error(`[jobs] ${job.type} ${job.id.slice(0, 8)} failed for good: ${msg}`);
    return;
  }
  const backoff = RETRY_BACKOFF_MS[Math.min(job.attempts - 1, RETRY_BACKOFF_MS.length - 1)];
  await prisma.scheduledJob.updateMany({ where: { id: job.id }, data: { status: 'pending', lockedUntil: null, lastError: msg, runAt: new Date(now.getTime() + backoff) } });
}

/** Run one claimed job to completion. Never throws. */
export async function runJob(job: JobRow, clock: Clock = systemClock): Promise<void> {
  const h = handlers.get(job.type);
  if (!h) { await finish(job, clock.now(), new Error(`no handler for ${job.type}`)); return; }
  try { const note = await h(job, clock); await finish(job, clock.now(), null, note); }
  catch (err) { await finish(job, clock.now(), err); }
}

// ── The poller ──────────────────────────────────────────────────────────────

export interface Poller {
  /** Claim and start whatever is due, up to the free slots. Resolves once the jobs are started (not finished). */
  tick(): Promise<number>;
  /** Resolves when nothing is in flight. */
  idle(): Promise<void>;
  inFlight(): number;
  /** The most jobs ever in flight at once (tests assert the cap held). */
  peak(): number;
  stop(): void;
}

export function createPoller(opts: { clock?: Clock; concurrency?: number; intervalMs?: number; types?: string[] } = {}): Poller {
  const clock = opts.clock ?? systemClock;
  const cap = () => opts.concurrency ?? engineConfig().maxConcurrentRuns;
  const running = new Set<Promise<void>>();
  let peak = 0;
  let ticking = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  const tick = async (): Promise<number> => {
    if (ticking) return 0;
    ticking = true;
    try {
      const free = cap() - running.size;
      if (free <= 0) return 0;
      const jobs = await claimDueJobs(clock.now(), free, opts.types);
      for (const j of jobs) {
        const p: Promise<void> = runJob(j, clock).finally(() => { running.delete(p); });
        running.add(p);
        peak = Math.max(peak, running.size);
      }
      return jobs.length;
    } catch (err: any) {
      console.error('[jobs] tick failed:', err?.message ?? err);
      return 0;
    } finally { ticking = false; }
  };

  if (opts.intervalMs) {
    timer = setInterval(() => { void tick(); }, opts.intervalMs);
    timer.unref?.();
  }
  return {
    tick,
    idle: async () => { while (running.size) await Promise.allSettled([...running]); },
    inFlight: () => running.size,
    peak: () => peak,
    stop: () => { if (timer) clearInterval(timer); timer = null; },
  };
}

/** Old finished rows go after two weeks (called from the hourly housekeeping). */
export async function pruneJobs(now: Date, keepDays = 14): Promise<number> {
  const before = new Date(now.getTime() - keepDays * 86_400_000);
  const r = await prisma.scheduledJob.deleteMany({ where: { status: { in: ['done', 'cancelled', 'failed'] }, updatedAt: { lt: before } } });
  return r.count;
}
