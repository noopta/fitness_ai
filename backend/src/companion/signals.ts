// What the phone tells the server, and the rules for believing it. Kept apart
// from the routes so every rule has a test without HTTP.
//
// Place crossings: the phone watches the user's saved places and reports
// "entered" or "exited" with the place's id. No coordinates are sent and none
// are stored: the only location the server holds is the saved places the user
// typed in, and the last crossing of each.
//
// Calendar: the phone reads the calendar on the device and sends busy and
// free windows with a coarse label. Titles, attendees and notes never leave
// the phone.

import { prisma } from '../db.js';
import { emitEvent, STALE_AFTER_MIN } from './events.js';
import { readCompanionConsent } from './consent.js';
import { systemClock, type Clock } from './time.js';

export const PLACE_LABELS = ['home', 'work', 'gym', 'grocery', 'other'] as const;
export const MAX_PLACES = 12;
export const CALENDAR_LABELS = ['work', 'travel', 'social', 'appointment', 'workout', 'other'] as const;
export const MAX_WINDOWS = 120;
export const CALENDAR_HORIZON_DAYS = 7;

export interface PlaceSignal { placeId: string; transition: 'entered' | 'exited'; occurredAt: string; eventId?: string | null }
export type SignalResult = { accepted: true; eventId: string | null } | { accepted: false; reason: string };

/** Pure: is a reported time usable? Not from the future, not older than the signal's window. */
export function signalTimeOk(occurredAt: Date, now: Date, maxAgeMin: number): 'ok' | 'future' | 'stale' {
  const age = now.getTime() - occurredAt.getTime();
  if (age < -5 * 60_000) return 'future';
  if (age > maxAgeMin * 60_000) return 'stale';
  return 'ok';
}

/** A geofence crossing from the phone. Late, unconsented or unknown crossings are dropped without a wake-up. */
export async function acceptPlaceSignal(userId: string, s: PlaceSignal, clock: Clock = systemClock): Promise<SignalResult> {
  const now = clock.now();
  const at = new Date(s.occurredAt);
  if (Number.isNaN(at.getTime())) return { accepted: false, reason: 'bad_time' };
  if (!(await readCompanionConsent(userId)).location_geofence) return { accepted: false, reason: 'no_consent' };
  const place = await prisma.userPlace.findFirst({ where: { id: s.placeId, userId } });
  if (!place || !place.geofenceEnabled) return { accepted: false, reason: 'unknown_place' };
  const t = signalTimeOk(at, now, STALE_AFTER_MIN.place_transition);
  if (t === 'future') return { accepted: false, reason: 'future' };
  // A late crossing still tells us where they were last, as long as it is newer than what we have; it just does not wake anything.
  if (!place.lastTransitionAt || place.lastTransitionAt < at) await prisma.userPlace.update({ where: { id: place.id }, data: { lastTransition: s.transition, lastTransitionAt: at } });
  if (t === 'stale') return { accepted: false, reason: 'stale' };
  const eventId = await emitEvent({
    userId, type: 'place_transition', occurredAt: at,
    payload: { placeId: place.id, placeLabel: place.label, transition: s.transition },
    dedupeKey: s.eventId ? `pl:${userId}:${String(s.eventId).slice(0, 80)}` : `pl:${place.id}:${s.transition}:${Math.floor(at.getTime() / 60_000)}`,
  }, clock);
  return { accepted: true, eventId };
}

export interface WindowIn { start: string; end: string; status: 'busy' | 'free'; label?: string | null }

/** Pure: keep the windows that are well-formed and inside the horizon; drop the rest. */
export function cleanWindows(windows: WindowIn[], now: Date): { startUtc: Date; endUtc: Date; status: string; coarseLabel: string | null }[] {
  const horizon = now.getTime() + CALENDAR_HORIZON_DAYS * 86_400_000;
  const out: { startUtc: Date; endUtc: Date; status: string; coarseLabel: string | null }[] = [];
  for (const w of windows.slice(0, MAX_WINDOWS * 2)) {
    const a = Date.parse(w?.start), b = Date.parse(w?.end);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a || b - a > 24 * 3_600_000) continue;
    if (b <= now.getTime() || a > horizon) continue;
    if (w.status !== 'busy' && w.status !== 'free') continue;
    const label = (CALENDAR_LABELS as readonly string[]).includes(String(w.label)) ? String(w.label) : null;
    out.push({ startUtc: new Date(a), endUtc: new Date(b), status: w.status, coarseLabel: label });
    if (out.length >= MAX_WINDOWS) break;
  }
  return out.sort((x, y) => x.startUtc.getTime() - y.startUtc.getTime());
}

/** Replace the user's calendar windows with what the phone just read. */
export async function acceptCalendarSync(userId: string, windows: WindowIn[], clock: Clock = systemClock): Promise<{ accepted: boolean; reason?: string; stored: number }> {
  if (!(await readCompanionConsent(userId)).calendar_read) return { accepted: false, reason: 'no_consent', stored: 0 };
  const now = clock.now();
  const rows = cleanWindows(windows, now);
  await prisma.$transaction([
    prisma.userCalendarWindow.deleteMany({ where: { userId } }),
    ...rows.map((r) => prisma.userCalendarWindow.create({ data: { userId, ...r, source: 'phone', syncedAt: now } })),
  ]);
  // At most one calendar wake-up an hour: a sync is context, rarely a reason to speak.
  await emitEvent({ userId, type: 'calendar_sync', payload: { windows: rows.length }, dedupeKey: `cal:${userId}:${Math.floor(now.getTime() / 3_600_000)}` }, clock);
  return { accepted: true, stored: rows.length };
}
