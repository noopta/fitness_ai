// The deterministic pre-filter: everything that can be decided without a
// model, decided first. Most wake-ups end here, at no cost. Pure, so each
// rule has a test.

import { inQuietHours, type ProactivePrefs } from '../proactive/prefs.js';
import { freshTriggers, type Trigger } from './events.js';
import type { EngineConfig, EngineMode } from './flags.js';

export type Degrade = 'full' | 'focused' | 'economy' | 'safety_only';

export interface PrefilterInput {
  mode: EngineMode;
  tier: string;
  prefs: ProactivePrefs;
  localHour: number;
  now: Date;
  triggers: Trigger[];
  /** Model runs already made for this user on their local day. */
  wakesToday: number;
  /** A chat turn is running for this user right now. */
  chatRunning: boolean;
  /** Their last message in chat, if any. */
  lastUserMessageAt: Date | null;
  /** Spend so far this calendar month, in millionths of a US dollar. */
  monthCostMicroUsd: number;
  config: Pick<EngineConfig, 'dailyWakeCap' | 'chatQuietMs' | 'monthlyCostCeilingCents'>;
  /** The job has already been deferred once for chat activity. */
  deferred?: boolean;
}

export type PrefilterResult =
  | { action: 'run'; triggers: Trigger[]; degrade: Degrade }
  | { action: 'drop'; reason: string }
  | { action: 'defer'; reason: string; byMs: number };

const isPro = (tier: string) => tier === 'pro' || tier === 'enterprise';

/** Low-urgency signals dropped first when a user's month is getting expensive. */
const LOW_URGENCY = new Set(['wearable_sync', 'calendar_sync', 'time_boundary']);

/** Pure: where the month's spend puts this user on the degradation ladder. */
export function degradeFor(monthCostMicroUsd: number, ceilingCents: number): Degrade {
  if (!ceilingCents) return 'full';
  const used = monthCostMicroUsd / (ceilingCents * 10_000);
  if (used >= 1) return 'safety_only';
  if (used >= 0.9) return 'economy';
  if (used >= 0.7) return 'focused';
  return 'full';
}

export function prefilter(i: PrefilterInput): PrefilterResult {
  if (i.mode === 'off') return { action: 'drop', reason: 'engine_off' };
  // The chat is where a reach-out lands and is answered; free accounts have no agent chat.
  if (!isPro(i.tier)) return { action: 'drop', reason: 'free_tier' };
  if (!i.prefs.allCheckins) return { action: 'drop', reason: 'only_replies' };

  const fresh = freshTriggers(i.triggers, i.now);
  if (!fresh.length) return { action: 'drop', reason: 'stale' };

  if (inQuietHours(i.prefs, i.localHour)) return { action: 'drop', reason: 'quiet_hours' };

  // Interactive chat always comes first: never think over the user's shoulder.
  const recentChat = i.lastUserMessageAt && i.now.getTime() - i.lastUserMessageAt.getTime() < i.config.chatQuietMs;
  if (i.chatRunning || recentChat) {
    return i.deferred ? { action: 'drop', reason: 'user_active' } : { action: 'defer', reason: 'user_active', byMs: Math.max(i.config.chatQuietMs, 5 * 60_000) };
  }

  const degrade = degradeFor(i.monthCostMicroUsd, i.config.monthlyCostCeilingCents);
  // Safety checks are deterministic and run elsewhere (proactive/sweep.ts runSafetyChecks); past the ceiling the model does not run.
  if (degrade === 'safety_only') return { action: 'drop', reason: 'cost_ceiling' };
  const kept = degrade === 'full' ? fresh : fresh.filter((t) => !LOW_URGENCY.has(t.type));
  if (!kept.length) return { action: 'drop', reason: 'cost_focused' };

  if (i.wakesToday >= i.config.dailyWakeCap) return { action: 'drop', reason: 'daily_wake_cap' };

  return { action: 'run', triggers: kept, degrade };
}
