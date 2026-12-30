// Which Axiom workouts to save into Apple Health, and which of ours to take
// back out. Pure: the phone supplies what the server has and what Health has.
//
//  - One Health workout per log, matched by the log's id, so running this
//    again (or after a reinstall) never saves a session twice.
//  - A session another app or the Watch already recorded isn't saved again: the
//    measured one wins, and if it syncs in later ours is removed.
//  - Only workouts this account saved from this phone are ever removed.

export interface ExportWorkout { id: string; start: string; end: string; kcal: number | null; activity: string }
/** A workout already in Apple Health. `logId` is set on the ones Axiom saved. */
export interface HealthWorkout { uuid: string; start: string; end: string; strength: boolean; logId: string | null }
/** What this account saved from this phone: log id → what it looked like. */
export type WrittenMap = Record<string, { uuid: string; key: string; end: string }>;

/** Changes when the saved workout would look different (the log was edited). */
export const exportKey = (w: ExportWorkout) => `${w.start}|${w.end}|${w.kcal ?? ''}|${w.activity}`;

const ms = (s: string) => new Date(s).getTime();
const dayOf = (s: string) => { const d = new Date(s); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };

/** Already recorded by something else: it overlaps, or both are strength on the same day (people log after they leave the gym). */
export function recordedElsewhere(w: ExportWorkout, others: HealthWorkout[]): boolean {
  return others.some((o) => (ms(o.start) < ms(w.end) && ms(o.end) > ms(w.start)) || (w.activity === 'strength' && o.strength && dayOf(o.start) === dayOf(w.end)));
}

/** `since` is the start of the window `workouts` covers: nothing older is touched. */
export function planHealthExport(input: { workouts: ExportWorkout[]; health: HealthWorkout[]; written: WrittenMap; since: string }): { save: ExportWorkout[]; remove: { logId: string; uuid: string }[] } {
  const others = input.health.filter((h) => !h.logId);
  const mine = new Map(input.health.filter((h) => h.logId).map((h) => [h.logId as string, h]));
  const wanted = new Map(input.workouts.filter((w) => !recordedElsewhere(w, others)).map((w) => [w.id, w]));
  const save: ExportWorkout[] = [];
  const remove: { logId: string; uuid: string }[] = [];
  for (const w of wanted.values()) {
    const there = mine.get(w.id);
    const wrote = input.written[w.id];
    if (!there) { if (!wrote) save.push(w); continue; } // written but gone: they deleted it in Health, so leave it out
    if (wrote && wrote.key !== exportKey(w)) { remove.push({ logId: w.id, uuid: there.uuid }); save.push(w); }
  }
  for (const [logId, wrote] of Object.entries(input.written)) {
    if (wanted.has(logId) || ms(wrote.end) < ms(input.since)) continue;
    const there = mine.get(logId);
    if (there) remove.push({ logId, uuid: there.uuid });
  }
  return { save, remove };
}

/** "4.2.0" ≥ "4.2": the build's own version, which over-the-air updates don't change. */
export function versionAtLeast(version: string | null | undefined, min: string): boolean {
  if (!version || !/^\d+(\.\d+)*$/.test(version)) return false;
  const a = version.split('.').map(Number), b = min.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d > 0;
  }
  return true;
}
