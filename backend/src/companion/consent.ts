// Consent for the companion engine's own data categories, next to the four
// "what Anakin may use" switches (agent/consent.ts: logs, health, research,
// nutrition), which keep working as they do.
//
// Collecting location and calendar data is off until the user turns it on,
// and so is waking the app in the background for watch data (that switch,
// wearables_background, is acted on by the phone; wearable data that does
// reach the server falls under the existing "health" switch). Food suggestions are on by default and can be turned off
// (some people should not be prompted about eating). Revoking a category
// deletes what was collected under it, cancels what was scheduled from it,
// and blanks the copies held in queued wake-ups and recorded runs.

import { prisma } from '../db.js';
import { cancelJobs } from './jobs.js';

export const CONSENT_CATEGORIES = ['location_geofence', 'calendar_read', 'wearables_background', 'sensitive_medical_cycle', 'proactive_food_nudges'] as const;
export type ConsentCategory = (typeof CONSENT_CATEGORIES)[number];
export type CompanionConsent = Record<ConsentCategory, boolean>;

export const CONSENT_DEFAULT: CompanionConsent = {
  location_geofence: false,
  calendar_read: false,
  wearables_background: false,
  sensitive_medical_cycle: false,
  proactive_food_nudges: true,
};

/** The switch an event type needs before it may be recorded or used. Types not listed need none of these. */
export const EVENT_CONSENT: Record<string, ConsentCategory> = { place_transition: 'location_geofence', calendar_sync: 'calendar_read' };

/** The coach's own switch (agent/consent.ts) an event type needs: watch data follows health, logged sessions follow logs, logged meals follow nutrition. */
export const EVENT_AGENT_CONSENT: Record<string, 'logs' | 'health' | 'nutrition'> = { workout_ended: 'health', wearable_sync: 'health', workout_logged: 'logs', meal_logged: 'nutrition' };

/** The triggers a user's switches allow right now. */
export async function consentedTriggers<T extends { type: string }>(userId: string, triggers: T[]): Promise<T[]> {
  if (!triggers.some((t) => EVENT_CONSENT[t.type] || EVENT_AGENT_CONSENT[t.type])) return triggers;
  const c = await readCompanionConsent(userId);
  const a = triggers.some((t) => EVENT_AGENT_CONSENT[t.type]) ? await (await import('../agent/consent.js')).readConsent(userId) : null;
  return triggers.filter((t) => (!EVENT_AGENT_CONSENT[t.type] || a![EVENT_AGENT_CONSENT[t.type]]) && (!EVENT_CONSENT[t.type] || c[EVENT_CONSENT[t.type]]));
}

/**
 * Changes whenever any of the user's companion switches is flipped (a repeat
 * of the stored value writes nothing). A run compares it before and after, so
 * a switch turned off and on again mid-run is noticed although every boolean
 * reads the same.
 */
export async function consentStamp(userId: string): Promise<string> {
  const rows = await prisma.userConsent.findMany({ where: { userId }, select: { category: true, granted: true, updatedAt: true }, orderBy: { category: 'asc' } });
  return rows.map((r) => `${r.category}:${r.granted ? 1 : 0}:${r.updatedAt.getTime()}`).join('|');
}

export const isConsentCategory = (v: unknown): v is ConsentCategory => typeof v === 'string' && (CONSENT_CATEGORIES as readonly string[]).includes(v);

/** Pure: stored rows over the defaults. */
export function consentFromRows(rows: { category: string; granted: boolean }[]): CompanionConsent {
  const out = { ...CONSENT_DEFAULT };
  for (const r of rows) if (isConsentCategory(r.category)) out[r.category] = r.granted;
  return out;
}

export async function readCompanionConsent(userId: string): Promise<CompanionConsent> {
  return consentFromRows(await prisma.userConsent.findMany({ where: { userId }, select: { category: true, granted: true } }));
}

/** Set one category. Turning one off purges what it collected. */
export async function setCompanionConsent(userId: string, category: ConsentCategory, granted: boolean): Promise<{ consent: CompanionConsent; purged: PurgeResult | null }> {
  const before = await prisma.userConsent.findUnique({ where: { userId_category: { userId, category } }, select: { granted: true, updatedAt: true } });
  // A repeat of the stored value (a retry, a second device) writes nothing: updatedAt must keep meaning "when it was switched".
  if (granted) {
    if (!before || !before.granted) await prisma.userConsent.upsert({ where: { userId_category: { userId, category } }, create: { userId, category, granted }, update: { granted } });
    return { consent: await readCompanionConsent(userId), purged: null };
  }
  // Turning off. Recorded runs are blanked from the moment the switch went on; a switch that was never on collected nothing.
  // Order matters: purge while the stored row still says when the switch went on, so a purge that fails (the request
  // errors, the process restarts) leaves the switch on and a retry starts over with the same bound. Then switch off,
  // then purge once more for anything that arrived in between.
  const since = before?.granted ? before.updatedAt : null;
  let purged: PurgeResult | null = null;
  if (before?.granted) {
    const first = await purgeConsentCategory(userId, category, new Date(), since);
    await prisma.userConsent.update({ where: { userId_category: { userId, category } }, data: { granted: false } });
    const second = await purgeConsentCategory(userId, category, new Date(), since);
    purged = { ...first, events: first.events + second.events, jobs: first.jobs + second.jobs, calendarWindows: first.calendarWindows + second.calendarWindows, consumables: first.consumables + second.consumables, facts: first.facts + second.facts, runsBlanked: Math.max(first.runsBlanked, second.runsBlanked) };
  } else {
    if (!before) await prisma.userConsent.create({ data: { userId, category, granted: false } });
    // Already off (a retry, a second device): sweep the raw rows and queued jobs again. Recorded runs were blanked before
    // the switch was written; the minutes around that write are blanked again in case the sweep after it did not finish.
    purged = await purgeConsentCategory(userId, category, new Date(), before ? new Date(before.updatedAt.getTime() - 10 * 60_000) : null, before ? new Date(before.updatedAt.getTime() + 60_000) : undefined);
  }
  return { consent: await readCompanionConsent(userId), purged };
}

export interface PurgeResult { category: ConsentCategory; places: number; calendarWindows: number; events: number; jobs: number; consumables: number; facts: number; runsBlanked: number }

const parse = (s: string): any => { try { return JSON.parse(s) ?? {}; } catch { return {}; } };

/**
 * The copies of a category's data outside its own tables: triggers waiting in
 * a queued wake-up, payloads of finished wake-ups, and the picture, tool tape
 * and message text of recorded runs. The decision and outcome of each run are
 * kept (they hold none of it).
 */
async function purgeDerivedCopies(userId: string, types: string[], since: Date | null, until?: Date): Promise<{ jobs: number; runs: number }> {
  let jobs = 0;
  // Running jobs too: their payload outlives the run (kept when done, re-queued on error).
  for (const j of await prisma.scheduledJob.findMany({ where: { userId, type: 'proactive_eval', status: { in: ['pending', 'running'] } }, select: { id: true, payloadJson: true, status: true } })) {
    const payload = parse(j.payloadJson);
    const before: any[] = Array.isArray(payload.triggers) ? payload.triggers : [];
    const after = before.filter((t) => !types.includes(t?.type));
    if (after.length === before.length) continue;
    jobs++;
    if (after.length || j.status === 'running') await prisma.scheduledJob.updateMany({ where: { id: j.id }, data: { payloadJson: JSON.stringify({ ...payload, triggers: after }) } });
    else await prisma.scheduledJob.updateMany({ where: { id: j.id, status: 'pending' }, data: { status: 'cancelled' } });
  }
  await prisma.scheduledJob.updateMany({ where: { userId, type: 'proactive_eval', status: { notIn: ['pending', 'running'] } }, data: { payloadJson: '{}' } });
  if (!since) return { jobs, runs: 0 };
  const runs = (await prisma.proactiveShadowRun.updateMany({ where: { userId, createdAt: { gte: since, ...(until ? { lte: until } : {}) } }, data: { triggerJson: '{}', pictureText: '', pictureHash: '', snapshotJson: '{}', toolTapeJson: '[]', modelOutputJson: '{}', renderedText: null, pushText: null, reviewNote: null } })).count;
  return { jobs, runs };
}

/** Delete the raw rows of a category, end the facts derived from it, and cancel jobs scheduled from it. */
export async function purgeConsentCategory(userId: string, category: ConsentCategory, now = new Date(), grantedSince: Date | null = new Date(0), until?: Date): Promise<PurgeResult> {
  const out: PurgeResult = { category, places: 0, calendarWindows: 0, events: 0, jobs: 0, consumables: 0, facts: 0, runsBlanked: 0 };
  if (category === 'location_geofence') {
    // Saved places stay (the user typed them in); what goes is the tracking: geofences off, last crossings and crossing events gone.
    out.places = (await prisma.userPlace.updateMany({ where: { userId }, data: { geofenceEnabled: false, lastTransition: null, lastTransitionAt: null } })).count;
    out.events = (await prisma.domainEvent.deleteMany({ where: { userId, type: 'place_transition' } })).count;
  }
  if (category === 'calendar_read') {
    out.calendarWindows = (await prisma.userCalendarWindow.deleteMany({ where: { userId } })).count;
    out.events = (await prisma.domainEvent.deleteMany({ where: { userId, type: 'calendar_sync' } })).count;
  }
  out.consumables = (await prisma.userConsumable.deleteMany({ where: { userId, consentCategory: category } })).count;
  out.facts = (await prisma.agentMemoryFact.updateMany({ where: { userId, source: `consent:${category}`, validUntil: null }, data: { validUntil: now } })).count;
  out.jobs = await cancelJobs({ userId, consentCategory: category });
  const types = Object.entries(EVENT_CONSENT).filter(([, c]) => c === category).map(([t]) => t);
  if (types.length) { const d = await purgeDerivedCopies(userId, types, grantedSince, until); out.jobs += d.jobs; out.runsBlanked = d.runs; }
  return out;
}
