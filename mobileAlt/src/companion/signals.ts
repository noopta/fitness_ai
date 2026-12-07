// Phone-side signals for the companion engine: saved-place crossings, calendar
// windows, and a background wake when a watch workout ends.
//
// Wired in on the companion build branch: the app entry defines the geofence
// task, the v2 layout starts the signals for accounts the engine is on for
// (useCompanionSignals), and the Preferences page holds the switches
// (CompanionRows).
//   - It needs native modules (expo-location, expo-task-manager,
//     expo-calendar) that binaries built before this branch do not contain.
//     Each is loaded with require inside try/catch and everything checks for
//     it first, so on an older binary this file does nothing. That is why
//     the packages are listed as jsGuarded in native-deps.json and the
//     runtime version did not have to change.
//   - It has never run on a device. See docs/COMPANION_DEVICE_CHECKLIST.md
//     for what has to be checked on real iOS and Android phones first.
//
// What leaves the phone:
//   - a crossing: the saved place's id, "entered" or "exited", and when.
//     Never coordinates. The phone does the geofencing itself.
//   - calendar: busy windows with a coarse label. Never a title, a person or
//     a note.

import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiFetch } from '../lib/api';

export const GEOFENCE_TASK = 'axiom-companion-geofence';
const QUEUE_KEY = 'companion:signalQueue';
const CAL_SYNC_KEY = 'companion:calendarSyncedAt';
/** The server drops a crossing older than this; no point sending it. */
const MAX_SIGNAL_AGE_MS = 30 * 60_000;
const CAL_SYNC_EVERY_MS = 60 * 60_000;
/** iOS allows 20 monitored regions per app. */
const MAX_REGIONS = 12;

export interface SavedPlace { id: string; label: string; name: string | null; lat: number; lng: number; radiusM: number; geofenceEnabled: boolean }
export interface CompanionState { consent: Record<string, boolean>; places: SavedPlace[] }
interface QueuedSignal { placeId: string; transition: 'entered' | 'exited'; occurredAt: string; eventId: string }

// The package names are written out: Metro only bundles a require whose argument is a literal.
// A binary without the native half throws on load (or exposes nothing), which reads as "not available".
const Location = (): any => { try { const m = require('expo-location'); return typeof m?.startGeofencingAsync === 'function' ? m : null; } catch { return null; } };
const TaskManager = (): any => { try { const m = require('expo-task-manager'); return typeof m?.defineTask === 'function' ? m : null; } catch { return null; } };
const Calendar = (): any => { try { const m = require('expo-calendar'); return typeof m?.getEventsAsync === 'function' ? m : null; } catch { return null; } };

/** The native modules, or null where this binary does not contain them. For screens that ask for permission. */
export const nativeModules = { location: Location, taskManager: TaskManager, calendar: Calendar };

/** True when this build contains what geofencing needs. */
export function signalsAvailable(): boolean { return !!Location() && !!TaskManager(); }

export const companionApi = {
  state: (): Promise<CompanionState> => apiFetch('/companion/state'),
  setConsent: (category: string, granted: boolean) => apiFetch('/companion/consent', { method: 'PUT', body: JSON.stringify({ category, granted }) }),
  savePlace: (p: { label: string; name?: string | null; lat: number; lng: number; radiusM?: number; geofenceEnabled?: boolean }) => apiFetch('/companion/places', { method: 'POST', body: JSON.stringify(p) }),
  updatePlace: (id: string, p: Partial<{ label: string; name: string | null; radiusM: number; geofenceEnabled: boolean }>) => apiFetch(`/companion/places/${id}`, { method: 'PATCH', body: JSON.stringify(p) }),
  removePlace: (id: string) => apiFetch(`/companion/places/${id}`, { method: 'DELETE' }),
};

// ── Crossings ────────────────────────────────────────────────────────────────

async function readQueue(): Promise<QueuedSignal[]> {
  try { const raw = await AsyncStorage.getItem(QUEUE_KEY); const q = raw ? JSON.parse(raw) : []; return Array.isArray(q) ? q : []; } catch { return []; }
}
async function writeQueue(q: QueuedSignal[]): Promise<void> { await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-20))).catch(() => {}); }

/** Pure: the queued crossings still worth sending. */
export function freshSignals(q: QueuedSignal[], now: number): QueuedSignal[] {
  return q.filter((s) => now - Date.parse(s.occurredAt) <= MAX_SIGNAL_AGE_MS);
}

/** Send what is queued; keep what failed for the next try, drop what went stale. */
export async function flushSignals(): Promise<void> {
  const q = freshSignals(await readQueue(), Date.now());
  const left: QueuedSignal[] = [];
  for (const s of q) {
    try { await apiFetch('/signals/place', { method: 'POST', body: JSON.stringify(s), timeoutMs: 10_000 }); }
    catch { left.push(s); }
  }
  await writeQueue(left);
}

/** Called by the OS (possibly with the app not running) when a region is crossed. */
export async function onGeofenceEvent(body: { data?: { eventType?: number; region?: { identifier?: string } }; error?: unknown }): Promise<void> {
  const L = Location();
  const id = body?.data?.region?.identifier;
  if (!L || body?.error || !id) return;
  const entered = body.data!.eventType === L.GeofencingEventType?.Enter;
  const exited = body.data!.eventType === L.GeofencingEventType?.Exit;
  if (!entered && !exited) return;
  const occurredAt = new Date().toISOString();
  const signal: QueuedSignal = { placeId: id, transition: entered ? 'entered' : 'exited', occurredAt, eventId: `${id}:${entered ? 'in' : 'out'}:${Math.floor(Date.now() / 60_000)}` };
  await writeQueue([...(await readQueue()), signal]);
  await flushSignals();
}

/** Register the background task. Must run at module scope of the app entry once this is wired in. */
export function defineGeofenceTask(): void {
  try {
    const TM = TaskManager();
    if (!TM || TM.isTaskDefined?.(GEOFENCE_TASK)) return;
    TM.defineTask(GEOFENCE_TASK, (body: any) => onGeofenceEvent(body));
  } catch { /* an older binary: no task manager */ }
}

/** Pure: the regions to watch for these places. */
export function regionsFor(places: SavedPlace[]): { identifier: string; latitude: number; longitude: number; radius: number; notifyOnEnter: boolean; notifyOnExit: boolean }[] {
  return places.filter((p) => p.geofenceEnabled).slice(0, MAX_REGIONS).map((p) => ({ identifier: p.id, latitude: p.lat, longitude: p.lng, radius: Math.max(100, p.radiusM), notifyOnEnter: true, notifyOnExit: true }));
}

/**
 * Bring the phone's geofences in line with the server's saved places and the
 * user's switch. Safe to call on every foreground.
 *
 * Never prompts. Asking for location is a screen's job, at a moment that
 * explains why. If "Always" was granted and later reduced to "While Using",
 * monitoring stops quietly and the server is told the switch is off; the
 * engine carries on with saved places and habits, and nobody is nagged.
 */
export async function syncGeofences(known?: CompanionState): Promise<'watching' | 'off' | 'no_permission' | 'unavailable'> {
  const L = Location();
  if (!L || !TaskManager()) return 'unavailable';
  let state: CompanionState;
  try { state = known ?? (await companionApi.state()); } catch { return 'unavailable'; }
  const stop = async () => { try { if (await L.hasStartedGeofencingAsync(GEOFENCE_TASK)) await L.stopGeofencingAsync(GEOFENCE_TASK); } catch { /* nothing to stop */ } };
  const regions = regionsFor(state.places);
  if (!state.consent.location_geofence || !regions.length) { await stop(); return 'off'; }
  const bg = await L.getBackgroundPermissionsAsync().catch(() => null);
  if (!bg?.granted) {
    await stop();
    await companionApi.setConsent('location_geofence', false).catch(() => {});
    return 'no_permission';
  }
  defineGeofenceTask();
  await L.startGeofencingAsync(GEOFENCE_TASK, regions);
  return 'watching';
}

// ── Calendar ─────────────────────────────────────────────────────────────────

export type CoarseLabel = 'work' | 'travel' | 'social' | 'appointment' | 'workout' | 'other';
export interface CalendarWindow { start: string; end: string; status: 'busy' | 'free'; label: CoarseLabel }

/** Pure: a coarse label from a title. Runs on the phone; the title itself is never sent. */
export function coarseLabel(title: string | null | undefined): CoarseLabel {
  const t = (title ?? '').toLowerCase();
  if (/\b(flight|airport|train|drive to|travel|hotel|check-?in)\b/.test(t)) return 'travel';
  if (/\b(gym|workout|training|run|yoga|pilates|lift|class|practice|game|match)\b/.test(t)) return 'workout';
  if (/\b(doctor|dentist|physio|appointment|clinic|haircut|vet)\b/.test(t)) return 'appointment';
  if (/\b(dinner|lunch|drinks|party|birthday|wedding|date|brunch|coffee with)\b/.test(t)) return 'social';
  if (/\b(meeting|standup|stand-up|sync|review|interview|call|1:1|workshop|shift|work)\b/.test(t)) return 'work';
  return 'other';
}

/** Pure: events → busy windows. All-day and "free" events are not busy time. */
export function windowsFrom(events: { title?: string | null; startDate: string | Date; endDate: string | Date; allDay?: boolean; availability?: string }[]): CalendarWindow[] {
  const out: CalendarWindow[] = [];
  for (const e of events) {
    if (e.allDay || e.availability === 'free') continue;
    const a = new Date(e.startDate).getTime(), b = new Date(e.endDate).getTime();
    if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a || b - a > 24 * 3_600_000) continue;
    out.push({ start: new Date(a).toISOString(), end: new Date(b).toISOString(), status: 'busy', label: coarseLabel(e.title) });
  }
  return out.sort((x, y) => x.start.localeCompare(y.start)).slice(0, 100);
}

/** Read the next two days from the device calendar and send the windows. At most once an hour unless forced. */
export async function syncCalendar(force = false, known?: CompanionState): Promise<'synced' | 'skipped' | 'off' | 'no_permission' | 'unavailable'> {
  const C = Calendar();
  if (!C) return 'unavailable';
  const last = Number(await AsyncStorage.getItem(CAL_SYNC_KEY).catch(() => null)) || 0;
  if (!force && Date.now() - last < CAL_SYNC_EVERY_MS) return 'skipped';
  let state: CompanionState;
  try { state = known ?? (await companionApi.state()); } catch { return 'unavailable'; }
  if (!state.consent.calendar_read) return 'off';
  const perm = await C.getCalendarPermissionsAsync().catch(() => null);
  if (!perm?.granted) { await companionApi.setConsent('calendar_read', false).catch(() => {}); return 'no_permission'; }
  const calendars = await C.getCalendarsAsync(C.EntityTypes?.EVENT);
  const now = new Date();
  const events = await C.getEventsAsync(calendars.map((c: any) => c.id), now, new Date(now.getTime() + 48 * 3_600_000));
  await apiFetch('/signals/calendar-sync', { method: 'POST', body: JSON.stringify({ windows: windowsFrom(events) }), timeoutMs: 15_000 });
  await AsyncStorage.setItem(CAL_SYNC_KEY, String(Date.now())).catch(() => {});
  return 'synced';
}

// ── Apple Health in the background ───────────────────────────────────────────

/**
 * Ask HealthKit to wake the app when a workout is saved, and sync when it
 * does, so "the watch workout just ended" reaches the server within minutes
 * instead of at the next time the app is opened. iOS decides when the wake
 * actually happens; it can be late or skipped on low battery.
 */
let workoutSub: { remove?: () => void } | (() => void) | null = null;

async function healthKitOff(): Promise<void> {
  const { healthKit } = require('../health/appleHealth');
  if (workoutSub) { try { typeof workoutSub === 'function' ? workoutSub() : workoutSub.remove?.(); } catch { /* already gone */ } workoutSub = null; }
  await healthKit()?.disableAllBackgroundDelivery?.();
}

export async function enableWorkoutBackgroundDelivery(known?: CompanionState): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  try {
    // Off unless the user turned the switch on; turning it off stops the background wake-ups.
    if (!(known ?? (await companionApi.state())).consent.wearables_background) {
      try { await healthKitOff(); } catch { /* nothing was on */ }
      return false;
    }
    const { healthKit, syncAppleHealth } = require('../health/appleHealth');
    const HK = healthKit();
    if (!HK?.enableBackgroundDelivery || !HK?.subscribeToChanges) return false;
    await HK.enableBackgroundDelivery('HKWorkoutTypeIdentifier', 1 /* immediate */);
    // Called on every foreground: subscribe once.
    if (!workoutSub) workoutSub = HK.subscribeToChanges('HKWorkoutTypeIdentifier', () => { void syncAppleHealth(2).catch(() => {}); }) ?? (() => {});
    return true;
  } catch { return false; }
}

// ── One entry point ──────────────────────────────────────────────────────────

/** Start everything the user has switched on, and keep it in step on each foreground. Returns an unsubscribe. */
export function startCompanionSignals(): () => void {
  // Each foreground re-reads the switches, so one turned off in settings takes effect on the next open.
  // One read of the switches per foreground, shared by all three. If the server says no (the engine was turned off
  // for this account), nothing else is tried until the next foreground.
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const state = await companionApi.state();
      await flushSignals().catch(() => {});
      await syncGeofences(state).catch(() => {});
      await syncCalendar(false, state).catch(() => {});
      await enableWorkoutBackgroundDelivery(state);
    } catch { /* off for this account, or offline */ }
    running = false;
  };
  void run();
  const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void run(); });
  return () => sub.remove();
}
