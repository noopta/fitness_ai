// The final gate: code, not the model, decides whether a proposal is sent.
// Pure, so every rule has a test. In order:
//
//   1. The user came back (a chat turn is running, or they wrote since the
//      run started): drop it. Chat always wins; nothing is posted over it.
//   2. The message must render: every number, time and name traced to a
//      receipt, one record per option, no raw digits, no source sites.
//   3. Asking, not asserting, when the basis is an inference or an estimate.
//   4. Safety holds, the food opt-out, and no body-shape or medical wording.
//   5. The window is still open (the run took time; the place may be closing).
//   6. The shared rules every reach-out obeys (proactive/gate.ts): quiet
//      hours, mutes, back-off, cooldown, and the daily and weekly caps, which
//      count the morning read's reach-outs and this engine's together.
//   7. The lock-screen line, if any, passes the same lock-screen rule as the
//      morning read's; failing it drops the push, not the message.
//
// The model cannot mark a message as safety. Safety reach-outs are produced
// by fixed checks (proactive/sweep.ts runSafetyChecks) and skip the cap there.

import { gateCandidate, type RecentEvent } from '../proactive/gate.js';
import { normTopic, type ProactivePrefs } from '../proactive/prefs.js';
import { findRecord, type FactLedger } from './ledger.js';
import type { PictureData } from './picture.js';
import { receiptsUsed, renderTemplate } from './slots.js';
import { localDate } from './time.js';
import { parseProposal, type NudgeProposal } from './tools.js';

export interface FinalGateInput {
  proposal: NudgeProposal;
  ledger: FactLedger;
  picture: PictureData;
  prefs: ProactivePrefs;
  tier: string;
  /** ProactiveEvent rows of the last 14 days, both engines. */
  recent: RecentEvent[];
  sessions: number;
  mealDays: number;
  thread?: { ignoredCount: number; mutedUntil: string | null; status: string } | null;
  now: Date;
  localHour: number;
  runStartedAt: Date;
  chatRunning: boolean;
  userWroteSinceStart: boolean;
  hasPushToken: boolean;
}

export type FinalGateResult =
  | { allow: true; text: string; pushText: string | null; pushReason: string; receipts: { verb: string; text: string }[] }
  | { allow: false; reason: string; closeThread?: boolean; text?: string };

/** The only thing a companion push ever says. Anyone who can see the phone can read it. */
export const PUSH_LINE = 'Your coach has a quick question for you.';

const FOOD = /\b(eat|eating|ate|meal|meals|snack|food|protein|calorie|calories|kcal|macro|macros|carb|carbs|fat|order|restaurant|lunch|dinner|breakfast|hungry|shake)\b/i;
const BODY_OR_MEDICAL = /\b(skinny|fat loss fast|overweight|obese|belly|love handles|diagnos\w*|prescri\w*|medication|dose of|cure|treat(s|ment)?|detox|cheat (meal|day)|burn off|earn(ed)? (it|your)|guilt\w*|you should be ashamed)\b/i;
const HYPE = /!|🔥|💪|\bcrush(ed|ing)?\b|\bbeast\b|\bno excuses\b/i;

const LABELS: Record<string, string> = {
  living_picture: 'today so far', find_options: 'places near you', search_places: 'places near you', get_travel_time: 'travel time', get_calendar_windows: 'your calendar',
  read_today: 'today', read_nutrition_today: "today's food log", read_nutrition_history: 'food logs', read_recent_workouts: 'recent sessions', read_program: 'your program', read_schedule_week: "this week's schedule",
  read_recovery: 'recovery', read_watch_trends: 'watch trends', read_wellness: 'check-ins', read_memory: 'what you told me', read_micro_status: 'micronutrients', read_body_weight_trend: 'weight trend',
};

/** Pure: what was checked, for the receipts under the turn. */
export function receiptLines(p: NudgeProposal, ledger: FactLedger): { verb: string; text: string }[] {
  const seen = new Set<string>();
  const out: { verb: string; text: string }[] = [];
  for (const id of receiptsUsed(p.message)) {
    const e = ledger.get(id);
    if (!e) continue;
    const text = LABELS[e.toolName] ?? e.toolName.replace(/^read_/, '').replace(/_/g, ' ');
    if (!seen.has(text)) { seen.add(text); out.push({ verb: 'Checked', text }); }
  }
  return out;
}

/** The format-only part of the gate, used to give the model one chance to correct a proposal that cannot be rendered. */
export function formatProblem(proposalInput: Record<string, unknown>, ledger: FactLedger, ctx: { unit: 'metric' | 'imperial'; tz: string }): string | null {
  const p = parseProposal(proposalInput);
  if (!p.ok) return p.reason;
  const r = renderTemplate(p.proposal.message, ledger, ctx);
  if (!r.ok) return r.reason;
  // Shape, not policy: the message is an Ask card, so its last sentence is the question.
  return /\?\s*$/.test(r.text) ? null : 'not_a_question: the message must END with the question (put any offer or detail before it)';
}

export function finalGate(i: FinalGateInput): FinalGateResult {
  const p = i.proposal;
  if (i.chatRunning || i.userWroteSinceStart) return { allow: false, reason: 'aborted_user_active' };

  const r = renderTemplate(p.message, i.ledger, { unit: i.picture.user.unit, tz: i.picture.now.tz });
  if (!r.ok) return { allow: false, reason: `slot:${r.reason}` };
  const text = r.text;
  const deny = (reason: string, extra: Partial<{ closeThread: boolean }> = {}): FinalGateResult => ({ allow: false, reason, text, ...extra });

  if (!/\?\s*$/.test(text)) return deny('not_a_question');
  if (HYPE.test(text)) return deny('tone');
  if (BODY_OR_MEDICAL.test(text)) return deny('body_or_medical_wording');

  // An urgent or see-a-clinician flag holds everything this engine would say; the safety follow-up owns that conversation.
  if (i.picture.safety_status === 'urgent' || i.picture.safety_status === 'clinician') return deny('safety_hold');
  const aboutFood = p.area === 'fuel' || FOOD.test(text);
  if (aboutFood && !i.picture.consent.proactive_food_nudges) return deny('food_nudges_off');
  if (aboutFood && !i.picture.consent.nutrition) return deny('nutrition_consent_off');
  if ((p.area === 'recovery') && !i.picture.consent.health) return deny('health_consent_off');

  // Window: the run itself took time, and an option may be closing.
  if (i.now.getTime() - i.runStartedAt.getTime() > p.validForMin * 60_000) return deny('window_closed');
  for (const s of Object.values(p.message.slots ?? {})) {
    if (!s.recordId) continue;
    const rec = findRecord(i.ledger.get(s.receiptId)?.result, s.recordId) as any;
    if (!rec) continue;
    if (rec.open_now === false) return deny('window_closed');
    if (typeof rec.closes_at === 'string') {
      const arrive = i.now.getTime() + (Number(rec.travel_min) || 0) * 60_000;
      if (Date.parse(rec.closes_at) <= arrive) return deny('window_closed');
    }
    if (rec.menu_verified === false && /^item_/.test(s.field)) return deny('slot:unverified_menu');
  }

  // Once a day per topic, whatever happened to the first one.
  const today = localDate(i.picture.now.tz, i.now);
  const topic = normTopic(p.topic);
  if (i.recent.some((e) => e.channel === 'chat' && normTopic(e.topic) === topic && localDate(i.picture.now.tz, e.createdAt) === today)) return deny('recently_raised');

  const g = gateCandidate({
    kind: p.kind, topic: p.topic, threadId: p.threadId, thread: i.thread ?? null, prefs: i.prefs, tier: i.tier,
    localHour: i.localHour, localDate: today, tz: i.picture.now.tz, recent: i.recent, sessions: i.sessions, mealDays: i.mealDays,
    area: p.area === 'fuel' ? 'fuel' : 'training',
  }, i.now);
  if (!g.allow) return deny(g.reason, g.closeThread ? { closeThread: true } : {});

  let pushText: string | null = null;
  let pushReason = 'no push line';
  if (p.pushLine) {
    if (!i.prefs.pushTimeSensitive) pushReason = 'push is off in their settings';
    else if (!i.hasPushToken) pushReason = 'no push token';
    else if (p.validForMin > 180) pushReason = 'not time-sensitive';
    // The model only asks for a push. What the lock screen shows is fixed text: nothing it knows can end up there.
    else { pushText = PUSH_LINE; pushReason = 'time-sensitive'; }
  }
  return { allow: true, text, pushText, pushReason, receipts: receiptLines(p, i.ledger) };
}
