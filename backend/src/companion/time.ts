// One clock and one timezone rule for the companion engine.
//
// Before Dec 2026 the chat context fell back to America/New_York when a user
// had no stored timezone while the proactive sweep and gate fell back to UTC,
// and the gate counted "today" by slicing a UTC timestamp. Everything that
// asks "what time is it for this user" now goes through here.

import { todayForTz } from '../services/localDate.js';

/** The zone used when a user has none stored. Same as services/localDate.ts. */
export const DEFAULT_TZ = 'America/New_York';

/** Injectable time source: the wall clock in production, a frozen one in tests and replay. */
export interface Clock { now(): Date }
export const systemClock: Clock = { now: () => new Date() };
export const fixedClock = (at: string | Date): Clock & { set(at: string | Date): void; advance(ms: number): void } => {
  let t = new Date(at).getTime();
  return { now: () => new Date(t), set: (a) => { t = new Date(a).getTime(); }, advance: (ms) => { t += ms; } };
};

/** A usable IANA zone: the stored one when the runtime knows it, else the default. */
export function resolveTz(tz: string | null | undefined): string {
  if (tz) {
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { /* fall through */ }
  }
  return DEFAULT_TZ;
}

/** Local hour and minute in the user's zone. */
export function localClock(tz: string | null | undefined, now = new Date()): { hour: number; minute: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: resolveTz(tz), hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
  return { hour: Number(p.hour) % 24, minute: Number(p.minute) };
}

/** YYYY-MM-DD of an instant in the user's zone. */
export function localDate(tz: string | null | undefined, at: Date | string = new Date()): string {
  return todayForTz(resolveTz(tz), typeof at === 'string' ? new Date(at) : at);
}

/** "Sat 6 Dec, 5:05 pm" in the user's zone: what the picture and the shadow log show. */
export function localLabel(tz: string | null | undefined, at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: resolveTz(tz), weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(at).replace(/ /g, ' ');
}

/** 0 = Sunday … 6 = Saturday in the user's zone. */
export function localWeekday(tz: string | null | undefined, at: Date = new Date()): number {
  const d = new Intl.DateTimeFormat('en-US', { timeZone: resolveTz(tz), weekday: 'short' }).format(at);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(d);
}

/** The UTC instant at which the user's local day `date` (YYYY-MM-DD) starts. */
export function localDayStartUtc(tz: string | null | undefined, date: string): Date {
  const zone = resolveTz(tz);
  // Start from UTC midnight and correct by the zone's offset at that instant (twice, for DST edges).
  let guess = Date.parse(`${date}T00:00:00Z`);
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
    const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second));
    guess -= asUtc - Date.parse(`${date}T00:00:00Z`);
  }
  return new Date(guess);
}
