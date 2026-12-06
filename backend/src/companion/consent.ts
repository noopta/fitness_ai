// Consent for the companion engine's own data categories, next to the four
// "what Anakin may use" switches (agent/consent.ts: logs, health, research,
// nutrition), which keep working as they do.
//
// Collecting location, calendar and background health data is off until the
// user turns it on. Food suggestions are on by default and can be turned off
// (some people should not be prompted about eating). Revoking a category
// deletes what was collected under it and cancels what was scheduled from it.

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
  await prisma.userConsent.upsert({ where: { userId_category: { userId, category } }, create: { userId, category, granted }, update: { granted } });
  const purged = granted ? null : await purgeConsentCategory(userId, category);
  return { consent: await readCompanionConsent(userId), purged };
}

export interface PurgeResult { category: ConsentCategory; places: number; calendarWindows: number; events: number; jobs: number; consumables: number; facts: number }

/** Delete the raw rows of a category, end the facts derived from it, and cancel jobs scheduled from it. */
export async function purgeConsentCategory(userId: string, category: ConsentCategory, now = new Date()): Promise<PurgeResult> {
  const out: PurgeResult = { category, places: 0, calendarWindows: 0, events: 0, jobs: 0, consumables: 0, facts: 0 };
  if (category === 'location_geofence') {
    // Saved places stay (the user typed them in); what goes is the tracking: geofences off, last crossings and crossing events gone.
    out.places = (await prisma.userPlace.updateMany({ where: { userId }, data: { geofenceEnabled: false, lastTransition: null, lastTransitionAt: null } })).count;
    out.events = (await prisma.domainEvent.deleteMany({ where: { userId, type: 'place_transition' } })).count;
  }
  if (category === 'calendar_read') {
    out.calendarWindows = (await prisma.userCalendarWindow.deleteMany({ where: { userId } })).count;
    out.events = (await prisma.domainEvent.deleteMany({ where: { userId, type: 'calendar_sync' } })).count;
  }
  if (category === 'wearables_background') {
    out.events = (await prisma.domainEvent.deleteMany({ where: { userId, type: { in: ['workout_ended', 'wearable_sync'] } } })).count;
  }
  out.consumables = (await prisma.userConsumable.deleteMany({ where: { userId, consentCategory: category } })).count;
  out.facts = (await prisma.agentMemoryFact.updateMany({ where: { userId, source: `consent:${category}`, validUntil: null }, data: { validUntil: now } })).count;
  out.jobs = await cancelJobs({ userId, consentCategory: category });
  return out;
}
