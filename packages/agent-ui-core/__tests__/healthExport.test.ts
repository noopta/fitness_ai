import { describe, it, expect } from 'vitest';
import { planHealthExport, exportKey, versionAtLeast, type ExportWorkout, type HealthWorkout } from '../src/healthExport';

const w = (id: string, start: string, end: string, more: Partial<ExportWorkout> = {}): ExportWorkout => ({ id, start, end, kcal: 300, activity: 'strength', ...more });
const lift = w('log1', '2026-12-30T17:00:00', '2026-12-30T18:00:00');
const since = '2026-12-20T00:00:00';
const ours = (x: ExportWorkout, uuid = 'u1'): HealthWorkout => ({ uuid, start: x.start, end: x.end, strength: true, logId: x.id });
const other = (start: string, end: string, strength: boolean): HealthWorkout => ({ uuid: 'w', start, end, strength, logId: null });
const wrote = (x: ExportWorkout, uuid = 'u1') => ({ [x.id]: { uuid, key: exportKey(x), end: x.end } });

describe('planHealthExport', () => {
  it('saves a new workout once', () => {
    expect(planHealthExport({ workouts: [lift], health: [], written: {}, since })).toEqual({ save: [lift], remove: [] });
    expect(planHealthExport({ workouts: [lift], health: [ours(lift)], written: wrote(lift), since })).toEqual({ save: [], remove: [] });
  });
  it('does not save again after a reinstall, when the phone forgot but Health has it', () => {
    expect(planHealthExport({ workouts: [lift], health: [ours(lift)], written: {}, since })).toEqual({ save: [], remove: [] });
  });
  it('leaves out one they deleted in Health', () => {
    expect(planHealthExport({ workouts: [lift], health: [], written: wrote(lift), since })).toEqual({ save: [], remove: [] });
  });
  it('leaves out a session the watch recorded, even when it was logged hours later', () => {
    expect(planHealthExport({ workouts: [lift], health: [other('2026-12-30T17:05:00', '2026-12-30T17:55:00', false)], written: {}, since }).save).toEqual([]);
    expect(planHealthExport({ workouts: [lift], health: [other('2026-12-30T07:00:00', '2026-12-30T08:00:00', true)], written: {}, since }).save).toEqual([]);
  });
  it('a morning walk or yesterday\'s lift does not stop today\'s', () => {
    const health = [other('2026-12-30T07:00:00', '2026-12-30T08:00:00', false), other('2026-12-29T17:00:00', '2026-12-29T18:00:00', true)];
    expect(planHealthExport({ workouts: [lift], health, written: {}, since }).save).toEqual([lift]);
  });
  it('removes ours when the watch\'s copy syncs in later', () => {
    const health = [ours(lift), other('2026-12-30T17:00:00', '2026-12-30T17:50:00', true)];
    expect(planHealthExport({ workouts: [lift], health, written: wrote(lift), since })).toEqual({ save: [], remove: [{ logId: 'log1', uuid: 'u1' }] });
  });
  it('replaces an edited workout and removes a deleted one', () => {
    const edited = { ...lift, kcal: 420 };
    expect(planHealthExport({ workouts: [edited], health: [ours(lift)], written: wrote(lift), since })).toEqual({ save: [edited], remove: [{ logId: 'log1', uuid: 'u1' }] });
    expect(planHealthExport({ workouts: [], health: [ours(lift)], written: wrote(lift), since }).remove).toEqual([{ logId: 'log1', uuid: 'u1' }]);
  });
  it('never touches another account\'s workouts, or ones older than the window', () => {
    expect(planHealthExport({ workouts: [], health: [ours(lift)], written: {}, since }).remove).toEqual([]);
    expect(planHealthExport({ workouts: [], health: [ours(lift)], written: wrote(lift), since: '2026-12-31T00:00:00' }).remove).toEqual([]);
  });
});

describe('versionAtLeast', () => {
  it('compares builds', () => {
    expect(versionAtLeast('4.2.0', '4.2.0')).toBe(true);
    expect(versionAtLeast('4.10', '4.2.0')).toBe(true);
    expect(versionAtLeast('4.1.0', '4.2.0')).toBe(false);
    expect(versionAtLeast(null, '4.2.0')).toBe(false);
  });
});
