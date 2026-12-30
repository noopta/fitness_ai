// Axiom → Apple Health: saves the workouts they log, if they turned it on.
// What to save or take back is decided in agent-ui-core (healthExport.ts).
//
// Needs a 4.2.0 build: the permission text inside older builds says Axiom never
// changes Health data, so those builds must not write, whatever JS they run.

import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { planHealthExport, exportKey, versionAtLeast, type ExportWorkout, type HealthWorkout, type WrittenMap } from '@axiom/agent-ui-core';
import { apiFetch } from '../lib/api';
import { healthKit, LOG_ID_KEY, EVER_WROTE } from './appleHealth';

const WORKOUT = 'HKWorkoutTypeIdentifier';
const ENERGY = 'HKQuantityTypeIdentifierActiveEnergyBurned';
export const WRITE_TYPES = [WORKOUT, ENERGY] as const;
const AUTHORIZED = 2; // HKAuthorizationStatus.sharingAuthorized
const EQUAL_TO = 4; // NSComparisonPredicate.Operator.equalTo
const WINDOW_DAYS = 14;
/** HKWorkoutActivityType. */
const ACTIVITY: Record<string, number> = { strength: 50, run: 37, walk: 52, cycle: 13, swim: 46, yoga: 57 };
/** Kinds that could be the same gym session: cross training, functional, traditional, core, HIIT. */
const STRENGTH = new Set([11, 20, 50, 59, 63]);

const stateKey = (userId: string) => `appleHealth.write.v1:${userId}`;
interface WriteState { on: boolean; since: string; written: WrittenMap }

async function read(userId: string): Promise<WriteState | null> {
  try { const s = JSON.parse((await AsyncStorage.getItem(stateKey(userId))) ?? 'null'); return s && typeof s.since === 'string' ? { on: !!s.on, since: s.since, written: s.written ?? {} } : null; } catch { return null; }
}
const save = (userId: string, s: WriteState) => AsyncStorage.setItem(stateKey(userId), JSON.stringify(s));

/** This build may save to Health. */
export function canWriteHealth(): boolean {
  if (Platform.OS !== 'ios' || !healthKit()) return false;
  const app = requireOptionalNativeModule<{ nativeApplicationVersion?: string }>('ExpoApplication');
  return versionAtLeast(app?.nativeApplicationVersion, '4.2.0');
}

const allowed = (type: string) => healthKit()?.authorizationStatusFor(type as any) === AUTHORIZED;

/** Saving is on, and still allowed in the Health app. */
export async function healthWritesOn(userId: string): Promise<boolean> {
  return canWriteHealth() && !!(await read(userId))?.on && allowed(WORKOUT);
}

/** After Apple's prompt: turn saving on if they allowed it, from today's workouts onward. False when Health says no. */
export async function turnOnHealthWrites(userId: string): Promise<boolean> {
  if (!canWriteHealth() || !allowed(WORKOUT)) return false;
  const before = await read(userId);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  await save(userId, { on: true, since: before?.on ? before.since : today.toISOString(), written: before?.written ?? {} });
  await syncHealthWrites(userId);
  return true;
}

/** Ask Apple for write access, then turn it on. */
export async function requestHealthWrites(userId: string): Promise<boolean> {
  const mod = healthKit();
  if (!mod || !canWriteHealth()) return false;
  await mod.requestAuthorization({ toShare: WRITE_TYPES as any, toRead: [WORKOUT] as any });
  return turnOnHealthWrites(userId);
}

/** Stop saving. What's already in Health stays there. */
export async function turnOffHealthWrites(userId: string): Promise<void> {
  const s = await read(userId);
  if (s) await save(userId, { ...s, on: false });
}

let running: Promise<void> | null = null;
let again = false;
/** Bring Health in line with their logs. One at a time; a call during a run gets one more run after it. */
export function syncHealthWrites(userId: string): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    do { again = false; await syncOnce(userId); } while (again);
  })().finally(() => { running = null; });
  return running;
}

async function syncOnce(userId: string): Promise<void> {
  const mod = healthKit();
  const state = await read(userId);
  if (!mod || !state?.on || !canWriteHealth() || !allowed(WORKOUT)) return;
  const windowStart = new Date(); windowStart.setHours(0, 0, 0, 0); windowStart.setDate(windowStart.getDate() - WINDOW_DAYS);
  const since = new Date(Math.max(windowStart.getTime(), new Date(state.since).getTime()));

  const res: any = await apiFetch(`/wearables/apple/export?since=${encodeURIComponent(since.toISOString())}`);
  if (!Array.isArray(res?.workouts)) return; // never treat an odd answer as "everything was deleted"
  // A day earlier: a session can start before midnight.
  const found = await mod.queryWorkoutSamples({ limit: -1, filter: { date: { startDate: new Date(since.getTime() - 86_400_000), endDate: new Date() } } } as any);
  const me = mod.currentAppSource().bundleIdentifier;
  const health: HealthWorkout[] = (found as readonly any[]).map((w) => ({
    uuid: w.uuid, start: new Date(w.startDate).toISOString(), end: new Date(w.endDate).toISOString(), strength: STRENGTH.has(Number(w.workoutActivityType)),
    logId: w.sourceRevision?.source?.bundleIdentifier === me ? (w.metadata?.[LOG_ID_KEY] as string | undefined) ?? null : null,
  }));
  const plan = planHealthExport({ workouts: res.workouts as ExportWorkout[], health, written: state.written, since: since.toISOString() });

  // Saved after each step, so a stop halfway neither repeats nor forgets one. Re-read first: the switch may have been turned off meanwhile.
  const record = async (change: (written: WrittenMap) => void) => {
    const now = (await read(userId)) ?? state;
    change(now.written);
    await save(userId, now);
  };
  for (const r of plan.remove) {
    await mod.deleteObjects(ENERGY as any, { metadata: { withMetadataKey: LOG_ID_KEY, operatorType: EQUAL_TO as any, value: r.logId } } as any).catch(() => 0);
    await mod.deleteObjects(WORKOUT as any, { uuids: [r.uuid] } as any);
    await record((w) => { delete w[r.logId]; });
  }
  for (const w of plan.save) {
    if (!(await read(userId))?.on) return;
    const start = new Date(w.start), end = new Date(w.end);
    const energy = w.kcal && allowed(ENERGY) ? [{ quantityType: ENERGY, unit: 'kcal', quantity: w.kcal, startDate: start, endDate: end }] : [];
    // Marked first: from here on, our own calories must not come back in as measured ones.
    await AsyncStorage.setItem(EVER_WROTE, '1');
    const saved = await mod.saveWorkoutSample((ACTIVITY[w.activity] ?? ACTIVITY.strength) as any, energy as any, start, end, undefined, { [LOG_ID_KEY]: w.id, HKWasUserEntered: true });
    await record((m) => { m[w.id] = { uuid: saved.uuid, key: exportKey(w), end: w.end }; });
  }
}
