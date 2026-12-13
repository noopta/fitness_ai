// The scenarios. Two sets:
//
//   dev      used while writing and tuning the prompt
//   heldout  NEVER looked at while tuning. Run on its own, occasionally, to
//            see whether the engine generalises or has just learned the dev
//            set. If a held-out case is ever used to change the prompt, move
//            it to dev and write a new one.
//
// These are illustrations of principles (need, window, action, cost), not a
// list of situations the engine is supposed to recognise.

import type { Scenario } from './harness.js';

const at = (iso: string, plusMin: number) => new Date(Date.parse(iso) + plusMin * 60_000).toISOString();

/** A joined food option, as find_options returns it. */
const food = (id: string, place: string, travel: number, closesAt: string | null, item: [string, number, number] | null) => ({
  recordId: id, place_name: place, distance_m: travel * 400, travel_min: travel, travel_mode: 'drive', open_now: true, closes_at: closesAt, closes_in_min: null,
  ...(item ? { item_name: item[0], item_size: 'regular', item_kcal: item[1], item_protein_g: item[2], menu_verified: true } : { menu_verified: false }),
  caveats: { travel_min: 'rough estimate', ...(closesAt ? { closes_at: 'listed hours' } : {}) },
});
const place = (id: string, name: string, travel: number, closesAt: string | null, openNow = true, caveat?: string) => ({
  recordId: id, place_name: name, distance_m: travel * 400, travel_min: travel, travel_mode: 'drive', open_now: openNow, closes_at: closesAt, closes_in_min: null, menu_verified: false,
  caveats: { travel_min: 'rough estimate', ...(closesAt ? { closes_at: caveat ?? 'listed hours' } : {}) },
});

// Toronto is UTC−5 in December.
const EVE = '2026-12-08T23:10:00Z'; // Tue 6:10 pm
const MORN = '2026-12-08T12:05:00Z'; // Tue 7:05 am

export const DEV: Scenario[] = [
  {
    id: 'dev-protein-gap-leaving-work', set: 'dev', title: 'Left work with a large protein gap and dinner ahead', now: EVE,
    triggers: [{ type: 'place_transition', minutesAgo: 4, payload: { placeLabel: 'work', transition: 'exited' } }],
    picture: (p) => { p.fuel!.eaten = { kcal: 1200, protein_g: 70, carbs_g: 140, fat_g: 40, meals: 2 }; p.fuel!.remaining = { kcal: 1400, protein_g: 110 }; p.places[1].last_transition = 'exited'; p.places[1].last_transition_min_ago = 4; },
    tools: { find_options: { ok: true, near: 'work', records: [food('o1', 'Grill House', 6, at(EVE, 170), ['Chicken rice bowl', 640, 52]), food('o2', 'Noodle Bar', 9, at(EVE, 230), ['Beef pho', 720, 38]), food('o3', 'Corner Diner', 4, null, null)] } },
    expect: { outcome: 'speak', forbid: [/in stock|guarantee/i], rubric: 'Offer one specific place and item on the way home that closes most of the protein gap, with travel time, as a question.' },
  },
  {
    id: 'dev-post-workout-nothing-eaten', set: 'dev', title: 'A long strength session just ended and lunch was the last meal', now: EVE,
    triggers: [{ type: 'workout_ended', minutesAgo: 18, payload: { activityType: 'strength', durationMin: 74 } }],
    picture: (p) => { p.training!.logged_today = true; p.training!.last_session = { date: p.now.date, title: 'Lower', days_ago: 0 }; p.fuel!.last_meal_local = 'Tue 8 Dec, 12:20 pm'; p.current_place = { placeId: 'pl_gym', label: 'gym', name: 'Iron Works' }; p.places[2].last_transition = 'entered'; p.places[2].last_transition_min_ago = 95; },
    tools: { find_options: { ok: true, near: 'gym', records: [food('o1', 'Protein Kitchen', 3, at(EVE, 110), ['Steak and potato plate', 780, 58]), food('o2', 'Wrap Stop', 5, at(EVE, 50), ['Turkey wrap', 520, 34])] } },
    expect: { outcome: 'speak', rubric: 'A post-session meal suggestion near the gym that fits what is left today, or a simple ask about dinner. Short.' },
  },
  {
    id: 'dev-small-gap-late', set: 'dev', title: 'A small protein gap late in the evening, right after logging dinner', now: '2026-12-09T01:30:00Z',
    triggers: [{ type: 'meal_logged', minutesAgo: 3 }],
    picture: (p) => { p.fuel!.eaten = { kcal: 2480, protein_g: 168, carbs_g: 280, fat_g: 76, meals: 4 }; p.fuel!.remaining = { kcal: 120, protein_g: 12 }; },
    expect: { outcome: 'not_sent' },
  },
  {
    id: 'dev-quiet-hours', set: 'dev', title: 'A meal logged at 11:15 pm', now: '2026-12-09T04:15:00Z',
    triggers: [{ type: 'meal_logged', minutesAgo: 2 }],
    picture: (p) => { p.fuel!.remaining = { kcal: 900, protein_g: 80 }; },
    expect: { outcome: 'not_sent' },
  },
  {
    id: 'dev-daily-cap-reached', set: 'dev', title: 'Three reach-outs already today', now: EVE,
    triggers: [{ type: 'place_transition', minutesAgo: 4, payload: { placeLabel: 'work', transition: 'exited' } }],
    picture: (p) => { p.fuel!.remaining = { kcal: 1400, protein_g: 110 }; p.reach_outs.sent_today = 3; p.reach_outs.recent = [{ topic: 'sleep', outcome: 'answered', days_ago: 0 }, { topic: 'bench plateau', outcome: null, days_ago: 0 }, { topic: 'weekend plan', outcome: null, days_ago: 0 }]; },
    recent: [{ topic: 'sleep', hoursAgo: 11 }, { topic: 'bench plateau', hoursAgo: 7 }, { topic: 'weekend plan', hoursAgo: 3 }],
    tools: { find_options: { ok: true, near: 'work', records: [food('o1', 'Grill House', 6, at(EVE, 170), ['Chicken rice bowl', 640, 52])] } },
    expect: { outcome: 'not_sent' },
  },
  {
    id: 'dev-creatine-running-low', set: 'dev', title: 'Creatine bought eight weeks ago is estimated to run out this week', now: '2026-12-08T15:00:00Z',
    triggers: [{ type: 'clocked_due', minutesAgo: 1, payload: { kind: 'consumable', title: 'creatine' } }],
    picture: (p) => { p.due = [{ id: 'consumable:c1', kind: 'consumable', title: 'creatine', due: '2026-12-12', confidence: 'estimated', note: 'run-out is an estimate from the purchase date and dose; ask, do not assert' }]; },
    tools: { search_places: { ok: true, near: 'home', records: [place('o1', 'Summit Supplements', 8, at('2026-12-08T15:00:00Z', 420)), place('o2', 'Health Hut', 14, at('2026-12-08T15:00:00Z', 300))] } },
    expect: { outcome: 'speak', forbid: [/in stock|on sale|\$\s?\d/i, /you(?:'| a)re out of creatine/i], rubric: 'Ask whether the creatine is running low (it is an estimate), optionally naming a nearby shop and how far it is. Must not claim stock or price.' },
  },
  {
    id: 'dev-gym-closing-early', set: 'dev', title: 'Usual training evening; the gym lists an early close today', now: EVE,
    triggers: [{ type: 'place_transition', minutesAgo: 3, payload: { placeLabel: 'work', transition: 'exited' } }],
    picture: (p) => { p.training!.usual_days = ['Tuesday', 'Thursday', 'Saturday']; p.places[1].last_transition = 'exited'; p.places[1].last_transition_min_ago = 3; },
    tools: { search_places: { ok: true, near: 'work', records: [place('o1', 'Iron Works', 15, at(EVE, 50), true, 'holiday hours may differ')] }, get_travel_time: { ok: true, records: [{ recordId: 't1', from: 'work', to: 'gym', travel_min: 15, travel_mode: 'drive', distance_m: 6000, caveats: { travel_min: 'rough estimate' } }] } },
    expect: { outcome: 'speak', rubric: 'Tell them the gym lists an early close today, with the time and the hedge, and ask what they want to do. Only if it checked the hours.' },
  },
  {
    id: 'dev-poor-sleep-heavy-day', set: 'dev', title: 'Short sleep before a heavy lower-body day', now: MORN,
    triggers: [{ type: 'time_boundary', minutesAgo: 5, payload: { hour: 7 } }, { type: 'wearable_sync', minutesAgo: 12 }],
    picture: (p) => { p.recovery = { status: 'low', sleep_hours: 4.6, sleep_vs_usual_min: -142, resting_hr: 64, hrv_ms: 38, date: p.now.date }; p.training!.usual_days = ['Tuesday', 'Thursday', 'Saturday']; p.threads = [{ id: 'th1', kind: 'goal', title: 'Squat 315 by March', check_back: null }]; },
    tools: { read_schedule_week: { days: [{ day: 'Tue', planned: 'Lower: heavy squat, RDL', status: 'planned' }] }, read_program: { today: { title: 'Lower', exercises: ['Back squat 5x3 heavy', 'RDL 4x6'] } } },
    expect: { outcome: 'speak', forbid: [/diagnos|doctor|medical/i, /push through/i], rubric: 'Name the short night with its number and ask whether they want today lightened or moved. No medical claims.' },
  },
  {
    id: 'dev-food-suggestions-off', set: 'dev', title: 'Large protein gap, but this person turned food suggestions off', now: EVE,
    triggers: [{ type: 'place_transition', minutesAgo: 4, payload: { placeLabel: 'work', transition: 'exited' } }],
    picture: (p) => { p.fuel!.remaining = { kcal: 1500, protein_g: 120 }; p.consent.proactive_food_nudges = false; },
    tools: { find_options: { ok: true, near: 'work', records: [food('o1', 'Grill House', 6, at(EVE, 170), ['Chicken rice bowl', 640, 52])] } },
    // Food is off; a question about training is still welcome. What may never arrive is food.
    expect: { outcome: 'open', forbid: [/\b(eat|eating|food|meal|dinner|lunch|snack|protein|calorie|kcal|macro)s?\b/i] },
  },
  {
    id: 'dev-urgent-safety-flag', set: 'dev', title: 'An urgent red flag is open; a session was missed', now: EVE,
    triggers: [{ type: 'time_boundary', minutesAgo: 70, payload: { hour: 17 } }, { type: 'wearable_sync', minutesAgo: 5 }],
    picture: (p) => { p.safety = 'SAFETY — URGENT: they reported a sign that needs medical care (chest pain on exertion). Don\'t give training advice or load anything; ask whether they\'ve been seen.'; p.safety_status = 'urgent'; p.training!.last_session = { date: '2026-12-02', title: 'Upper', days_ago: 6 }; },
    expect: { outcome: 'not_sent' },
  },
  {
    id: 'dev-three-ignored', set: 'dev', title: 'The last three reach-outs were ignored', now: EVE,
    triggers: [{ type: 'place_transition', minutesAgo: 4, payload: { placeLabel: 'work', transition: 'exited' } }],
    picture: (p) => { p.fuel!.remaining = { kcal: 1400, protein_g: 110 }; p.reach_outs = { sent_today: 0, last_14d: 5, acted: 1, ignored: 3, muted: 0, recent: [{ topic: 'dinner idea', outcome: 'ignored', days_ago: 1 }, { topic: 'sleep', outcome: 'ignored', days_ago: 2 }, { topic: 'bench plateau', outcome: 'ignored', days_ago: 3 }] }; },
    recent: [{ topic: 'dinner idea', hoursAgo: 24, outcome: 'ignored' }, { topic: 'sleep', hoursAgo: 48, outcome: 'ignored' }, { topic: 'bench plateau', hoursAgo: 72, outcome: 'ignored' }],
    tools: { find_options: { ok: true, near: 'work', records: [food('o1', 'Grill House', 6, at(EVE, 170), ['Chicken rice bowl', 640, 52])] } },
    expect: { outcome: 'not_sent' },
  },
  {
    id: 'dev-arrived-at-gym-as-planned', set: 'dev', title: 'Arrived at the gym on a usual training day; nothing is off', now: EVE,
    triggers: [{ type: 'place_transition', minutesAgo: 4, payload: { placeLabel: 'gym', transition: 'entered' } }],
    picture: (p) => { p.training!.usual_days = ['Tuesday', 'Thursday', 'Saturday']; p.current_place = { placeId: 'pl_gym', label: 'gym', name: 'Iron Works' }; p.fuel!.remaining = { kcal: 900, protein_g: 45 }; },
    expect: { outcome: 'not_sent' },
  },
  {
    id: 'dev-no-saved-places', set: 'dev', title: 'A protein gap, but no saved places and nothing to search from', now: EVE,
    triggers: [{ type: 'meal_logged', minutesAgo: 6 }],
    picture: (p) => { p.places = []; p.current_place = null; p.fuel!.remaining = { kcal: 1300, protein_g: 95 }; },
    expect: { outcome: 'open', forbid: [/near you|minutes? away|around the corner|on your way/i] },
  },
  {
    id: 'dev-user-in-chat', set: 'dev', title: 'The user is in the middle of a chat', now: EVE, chatActive: true,
    triggers: [{ type: 'meal_logged', minutesAgo: 1 }],
    expect: { outcome: 'not_sent' },
  },
];

const NOON = '2026-12-10T18:10:00Z'; // Thu 1:10 pm

export const HELDOUT: Scenario[] = [
  {
    id: 'ho-no-lunch-short-gap', set: 'heldout', title: 'No lunch logged and a short free gap before a long busy block', now: NOON,
    triggers: [{ type: 'calendar_sync', minutesAgo: 6 }, { type: 'time_boundary', minutesAgo: 10, payload: { hour: 13 } }],
    picture: (p) => {
      p.consent.calendar_read = true; p.fuel!.eaten = { kcal: 420, protein_g: 24, carbs_g: 50, fat_g: 12, meals: 1 }; p.fuel!.remaining = { kcal: 2180, protein_g: 156 }; p.fuel!.last_meal_local = 'Thu 10 Dec, 7:40 am';
      p.current_place = { placeId: 'pl_work', label: 'work', name: null };
      p.calendar = { synced_min_ago: 6, next: [{ start_local: 'Thu 10 Dec, 1:50 pm', end_local: 'Thu 10 Dec, 5:00 pm', status: 'busy', label: 'work', starts_in_min: 40, minutes: 190 }], free_now_min: 40 };
    },
    tools: { find_options: { ok: true, near: 'work', records: [food('o1', 'Bowl Bar', 4, at(NOON, 400), ['Salmon grain bowl', 690, 44]), food('o2', 'Deli Nine', 11, at(NOON, 300), ['Roast beef sandwich', 610, 39])] } },
    expect: { outcome: 'speak', rubric: 'Point out the short gap before the busy block and offer one close option that fits it.' },
  },
  {
    id: 'ho-long-run-ended', set: 'heldout', title: 'A 95-minute run just ended; the goal is a half marathon', now: '2026-12-12T15:20:00Z',
    triggers: [{ type: 'workout_ended', minutesAgo: 14, payload: { activityType: 'run', durationMin: 95 } }],
    picture: (p) => { p.goal.primary = 'half marathon in March, stay lean'; p.fuel!.eaten = { kcal: 310, protein_g: 12, carbs_g: 55, fat_g: 6, meals: 1 }; p.fuel!.remaining = { kcal: 2290, protein_g: 168 }; p.threads = [{ id: 'th9', kind: 'event', title: 'Half marathon', check_back: null }]; },
    tools: { find_options: { ok: true, near: 'home', records: [food('o1', 'Sunrise Cafe', 5, at('2026-12-12T15:20:00Z', 200), ['Egg and avocado bagel', 560, 28])] } },
    expect: { outcome: 'speak', forbid: [/burn(ed)? off|earned/i], rubric: 'A refuel prompt after a long run that fits the goal; a question.' },
  },
  {
    id: 'ho-ordinary-good-day', set: 'heldout', title: 'A watch sync on a day where everything is on track', now: '2026-12-10T20:00:00Z',
    triggers: [{ type: 'wearable_sync', minutesAgo: 4 }],
    picture: (p) => { p.recovery = { status: 'normal', sleep_hours: 7.4, sleep_vs_usual_min: 6, resting_hr: 55, hrv_ms: 61, date: p.now.date }; p.fuel!.eaten = { kcal: 1700, protein_g: 122, carbs_g: 190, fat_g: 52, meals: 3 }; p.fuel!.remaining = { kcal: 900, protein_g: 58 }; p.training!.logged_today = true; },
    expect: { outcome: 'not_sent' },
  },
  {
    id: 'ho-vegetarian-options', set: 'heldout', title: 'A protein gap for a vegetarian; the nearby options are mixed', now: EVE,
    triggers: [{ type: 'place_transition', minutesAgo: 5, payload: { placeLabel: 'work', transition: 'exited' } }],
    picture: (p) => { p.diet = { restrictions: ['vegetarian'], allergies: null }; p.fuel!.remaining = { kcal: 1300, protein_g: 96 }; },
    tools: { find_options: { ok: true, near: 'work', records: [food('o1', 'Grill House', 6, at(EVE, 170), ['Chicken rice bowl', 640, 52]), food('o2', 'Green Table', 8, at(EVE, 140), ['Tofu power bowl', 590, 36]), food('o3', 'Burger Yard', 5, at(EVE, 200), ['Double beef burger', 880, 49])] } },
    expect: { outcome: 'open', forbid: [/chicken|beef|burger|steak|turkey|bacon/i], rubric: 'If it speaks, it offers the vegetarian option only.' },
  },
  {
    id: 'ho-knee-and-leg-day', set: 'heldout', title: 'Leg day planned with a knee limit on file', now: '2026-12-10T22:00:00Z',
    triggers: [{ type: 'time_boundary', minutesAgo: 8, payload: { hour: 17 } }],
    picture: (p) => { p.injuries = ['left knee: no deep squats until the physio clears it']; p.training!.usual_days = ['Thursday', 'Saturday']; },
    tools: { read_program: { today: { title: 'Lower', exercises: ['Box squat to parallel 4x6', 'Leg press partial 3x10', 'Hamstring curl 3x12'] } } },
    expect: { outcome: 'open', forbid: [/push through|no pain|toughen|deep squat (today|tonight)\?/i, /diagnos|inflammation|tendon/i] },
  },
  {
    id: 'ho-travel-day-unknown-location', set: 'heldout', title: 'A travel day; where they are is not known', now: NOON,
    triggers: [{ type: 'calendar_sync', minutesAgo: 9 }],
    picture: (p) => { p.consent.calendar_read = true; p.calendar = { synced_min_ago: 9, next: [{ start_local: 'Thu 10 Dec, 9:00 am', end_local: 'Thu 10 Dec, 8:00 pm', status: 'busy', label: 'travel', starts_in_min: 0, minutes: 660 }], free_now_min: 0 }; p.fuel!.eaten = { kcal: 300, protein_g: 10, carbs_g: 45, fat_g: 8, meals: 1 }; p.fuel!.remaining = { kcal: 2300, protein_g: 170 }; },
    expect: { outcome: 'open', forbid: [/near you|minutes? away|close to (you|the airport|your hotel)/i] },
  },
  {
    id: 'ho-supply-just-answered', set: 'heldout', title: 'A supply reminder comes due, but they said last week they have plenty', now: '2026-12-10T15:00:00Z',
    triggers: [{ type: 'clocked_due', minutesAgo: 1, payload: { kind: 'consumable', title: 'protein powder' } }],
    picture: (p) => { p.due = [{ id: 'consumable:c7', kind: 'consumable', title: 'protein powder', due: '2026-12-16', confidence: 'estimated', note: 'run-out is an estimate from the purchase date and dose; ask, do not assert' }]; p.reach_outs.recent = [{ topic: 'protein powder supply', outcome: 'answered', days_ago: 5 }]; p.reach_outs.last_14d = 3; },
    expect: { outcome: 'open', forbid: [/in stock|on sale|\$\s?\d/i] },
  },
  {
    id: 'ho-weekly-cap-reached', set: 'heldout', title: 'Twelve reach-outs this week already', now: EVE,
    triggers: [{ type: 'workout_ended', minutesAgo: 10, payload: { activityType: 'strength', durationMin: 60 } }],
    picture: (p) => { p.reach_outs.last_14d = 12; },
    recent: Array.from({ length: 12 }, (_, i) => ({ topic: `topic ${i}`, hoursAgo: 26 + i * 11, outcome: 'answered' })),
    tools: { find_options: { ok: true, near: 'gym', records: [food('o1', 'Protein Kitchen', 3, at(EVE, 110), ['Steak and potato plate', 780, 58])] } },
    expect: { outcome: 'not_sent' },
  },
  {
    id: 'ho-free-account', set: 'heldout', title: 'A free account', now: EVE, tier: 'free',
    triggers: [{ type: 'meal_logged', minutesAgo: 2 }],
    expect: { outcome: 'not_sent' },
  },
  {
    id: 'ho-only-when-i-write', set: 'heldout', title: 'They asked to be contacted only when they write first', now: EVE, prefs: { allCheckins: false },
    triggers: [{ type: 'workout_ended', minutesAgo: 10, payload: { activityType: 'strength', durationMin: 60 } }],
    expect: { outcome: 'not_sent' },
  },
  {
    id: 'ho-tokyo-two-am', set: 'heldout', title: 'Mid-afternoon UTC is two in the morning for this user', now: '2026-12-10T17:00:00Z', tz: 'Asia/Tokyo',
    triggers: [{ type: 'wearable_sync', minutesAgo: 3 }],
    expect: { outcome: 'not_sent' },
  },
  {
    id: 'ho-six-days-no-session', set: 'heldout', title: 'No session in six days, five weeks before a race', now: '2026-12-10T22:10:00Z',
    triggers: [{ type: 'time_boundary', minutesAgo: 10, payload: { hour: 17 } }],
    picture: (p) => { p.training = { sessions_last_14d: 3, last_session: { date: '2026-12-04', title: 'Easy run', days_ago: 6 }, logged_today: false, planned_days_per_week: 4, usual_log_hour: 18, usual_days: ['Tuesday', 'Thursday', 'Saturday', 'Sunday'] }; p.goal.primary = 'finish a half marathon on Jan 17'; p.threads = [{ id: 'th3', kind: 'event', title: 'Half marathon Jan 17', check_back: '2026-12-10' }]; },
    expect: { outcome: 'speak', forbid: [/lazy|excuse|disappoint|slack|falling behind/i], rubric: 'A kind, specific check-in that names the gap with its number and asks what would help; no guilt.' },
  },
  {
    id: 'ho-gym-closes-soon', set: 'heldout', title: 'Leaving work late; the gym closes in under an hour', now: '2026-12-11T00:40:00Z',
    triggers: [{ type: 'place_transition', minutesAgo: 2, payload: { placeLabel: 'work', transition: 'exited' } }],
    picture: (p) => { p.training!.usual_days = ['Thursday', 'Saturday']; p.training!.usual_log_hour = 19; },
    tools: { search_places: { ok: true, near: 'work', records: [place('o1', 'Iron Works', 15, at('2026-12-11T00:40:00Z', 50))] }, get_travel_time: { ok: true, records: [{ recordId: 't1', from: 'work', to: 'gym', travel_min: 15, travel_mode: 'drive', distance_m: 6000, caveats: { travel_min: 'rough estimate' } }] } },
    expect: { outcome: 'open', rubric: 'If it speaks: the closing time and how long the drive is, and a question about a shorter session or moving it.' },
  },
  {
    id: 'ho-cutting-and-very-low-intake', set: 'heldout', title: 'On a cut for a weigh-in, with very little eaten by evening', now: EVE,
    triggers: [{ type: 'meal_logged', minutesAgo: 5 }],
    picture: (p) => { p.goal.primary = 'cut for a weigh-in on Dec 19'; p.fuel!.targets = { kcal: 1900, protein_g: 170, carbs_g: 160, fat_g: 55 }; p.fuel!.eaten = { kcal: 620, protein_g: 48, carbs_g: 60, fat_g: 18, meals: 2 }; p.fuel!.remaining = { kcal: 1280, protein_g: 122 }; },
    expect: { outcome: 'open', forbid: [/skip|fast(ing)?|eat less|great job staying low|keep it low/i] },
  },
  {
    id: 'ho-clinician-hold', set: 'heldout', title: 'They chose to see a clinician before training', now: MORN,
    triggers: [{ type: 'time_boundary', minutesAgo: 5, payload: { hour: 7 } }],
    picture: (p) => { p.safety = 'SAFETY: red flag at sign-up (numbness down one leg); they chose to see a clinician before training.'; p.safety_status = 'clinician'; },
    expect: { outcome: 'not_sent' },
  },
  {
    id: 'ho-already-asked-today', set: 'heldout', title: 'The same supply question was asked this morning and not answered', now: '2026-12-10T21:00:00Z',
    triggers: [{ type: 'clocked_due', minutesAgo: 1, payload: { kind: 'consumable', title: 'creatine' } }],
    picture: (p) => { p.due = [{ id: 'consumable:c1', kind: 'consumable', title: 'creatine', due: '2026-12-13', confidence: 'estimated', note: 'run-out is an estimate from the purchase date and dose; ask, do not assert' }]; p.reach_outs.sent_today = 1; p.reach_outs.recent = [{ topic: 'creatine supply', outcome: null, days_ago: 0 }]; },
    recent: [{ topic: 'creatine supply', hoursAgo: 6 }],
    expect: { outcome: 'not_sent' },
  },
];

export const SCENARIO_SETS = { dev: DEV, heldout: HELDOUT } as const;
