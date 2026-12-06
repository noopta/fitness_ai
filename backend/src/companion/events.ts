// The signal layer. An event says "something changed for this user": a meal
// or workout was logged, a wearable synced, the phone crossed a saved place,
// a calendar sync landed, a local time boundary passed, a clocked fact came
// due. Events are generic: they decide when the engine thinks, never what it
// says.
//
// Each event is stored (DomainEvent) and folded into one pending
// `proactive_eval` job per user, pushed out by the debounce window, so four
// items logged in two minutes wake the engine once. A place "entered" that is
// followed by "exited" inside the window was a drive-by and is dropped.
//
// Emission is best-effort and never throws into the caller: losing an event
// costs one missed wake-up, never data. It is not in the same transaction as
// the write that caused it (the write paths use several database clients).

import { prisma } from '../db.js';
import { enqueueJob, cancelJobs, pendingJob } from './jobs.js';
import { engineAnywhere, engineConfig, engineModeFor } from './flags.js';
import { systemClock, type Clock } from './time.js';
import { EVENT_AGENT_CONSENT, EVENT_CONSENT, readCompanionConsent } from './consent.js';
import { readConsent } from '../agent/consent.js';

export type EventType = 'meal_logged' | 'workout_logged' | 'workout_ended' | 'wearable_sync' | 'place_transition' | 'calendar_sync' | 'time_boundary' | 'clocked_due';

export interface Trigger { eventId: string; type: EventType; occurredAt: string; payload: Record<string, unknown> }

/** How old an event may be when the engine gets to it. Past this the moment has gone. */
export const STALE_AFTER_MIN: Record<EventType, number> = {
  place_transition: 30,
  workout_ended: 45,
  workout_logged: 60,
  meal_logged: 90,
  wearable_sync: 120,
  calendar_sync: 360,
  time_boundary: 60,
  clocked_due: 24 * 60,
};

export const evalKey = (userId: string) => `eval:${userId}`;

export interface EmitInput { userId: string; type: EventType; payload?: Record<string, unknown>; occurredAt?: Date; dedupeKey?: string | null; /** Skip the debounce (clocked wake-ups, time boundaries with their own jitter). */ delayMs?: number }

/** Pure: fold a new trigger into a pending wake-up's trigger list, dropping drive-bys. */
export function mergeTriggers(existing: Trigger[], incoming: Trigger): Trigger[] {
  if (incoming.type === 'place_transition' && incoming.payload.transition === 'exited') {
    const i = existing.findIndex((t) => t.type === 'place_transition' && t.payload.transition === 'entered' && t.payload.placeId === incoming.payload.placeId);
    // Entered then left inside the window: neither is worth a wake-up.
    if (i >= 0) return existing.filter((_, k) => k !== i);
  }
  if (existing.some((t) => t.eventId === incoming.eventId)) return existing;
  return [...existing, incoming].slice(-12);
}

/**
 * Record an event and make sure a wake-up is pending. Returns the event id, or
 * null when the engine is off for this user or the event was a duplicate.
 */
export async function emitEvent(i: EmitInput, clock: Clock = systemClock): Promise<string | null> {
  if (!engineAnywhere()) return null;
  const u = await prisma.user.findUnique({ where: { id: i.userId }, select: { id: true, email: true, prefsJson: true } });
  if (!u || engineModeFor(u) === 'off') return null;
  // Location and calendar events need their switch; wearable events need the existing health switch.
  const need = EVENT_CONSENT[i.type];
  if (need && !(await readCompanionConsent(i.userId))[need]) return null;
  const agentNeed = EVENT_AGENT_CONSENT[i.type];
  if (agentNeed && !(await readConsent(i.userId))[agentNeed]) return null;
  const now = clock.now();
  const occurredAt = i.occurredAt ?? now;
  let ev;
  try {
    ev = await prisma.domainEvent.create({ data: { userId: i.userId, type: i.type, payloadJson: JSON.stringify(i.payload ?? {}), occurredAt, receivedAt: now, dedupeKey: i.dedupeKey ?? null } });
  } catch (err: any) {
    // Unique dedupeKey: the phone or a webhook sent the same event twice.
    if (err?.code === 'P2002') return null;
    throw err;
  }
  const trigger: Trigger = { eventId: ev.id, type: i.type, occurredAt: occurredAt.toISOString(), payload: i.payload ?? {} };
  const cfg = engineConfig();
  const key = evalKey(i.userId);
  const runAt = new Date(now.getTime() + (i.delayMs ?? cfg.debounceMs));
  const pending = await pendingJob(key);
  if (pending) {
    const before: Trigger[] = Array.isArray(safe(pending.payloadJson).triggers) ? (safe(pending.payloadJson).triggers as Trigger[]) : [];
    const after = mergeTriggers(before, trigger);
    // The only trigger was an arrival and they have already left: nothing to wake for.
    if (!after.length) { await cancelJobs({ dedupeKey: key }); return ev.id; }
    await enqueueJob({ userId: i.userId, type: 'proactive_eval', dedupeKey: key, onConflict: 'debounce', maxDelayMs: cfg.maxDebounceMs, runAt, payload: { triggers: after }, merge: (_a, b) => b });
    return ev.id;
  }
  await enqueueJob({ userId: i.userId, type: 'proactive_eval', dedupeKey: key, onConflict: 'debounce', maxDelayMs: cfg.maxDebounceMs, runAt, payload: { triggers: [trigger] } });
  return ev.id;
}

const safe = (s: string): Record<string, unknown> => { try { return JSON.parse(s) ?? {}; } catch { return {}; } };

/** Fire-and-forget for request paths: the write that caused the event never waits on it or fails because of it. */
export function emitEventLater(i: EmitInput): void {
  if (!engineAnywhere()) return;
  setImmediate(() => { emitEvent(i).catch((err) => console.error(`[companion] emit ${i.type} failed:`, err?.message ?? err)); });
}

/** Pure: the triggers still inside their window at `now`. */
export function freshTriggers(triggers: Trigger[], now: Date): Trigger[] {
  return triggers.filter((t) => now.getTime() - Date.parse(t.occurredAt) <= (STALE_AFTER_MIN[t.type] ?? 60) * 60_000);
}

/** Events older than two weeks are of no use to anyone. */
export async function pruneEvents(now: Date, keepDays = 14): Promise<number> {
  const r = await prisma.domainEvent.deleteMany({ where: { receivedAt: { lt: new Date(now.getTime() - keepDays * 86_400_000) } } });
  return r.count;
}
