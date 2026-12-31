// Server-owned feature flags.
//
// Kept out of the route modules so that anything needing to answer "is this
// on for this user" — the route that enforces it and the /auth/me payload
// that tells the client — reads the same predicate rather than importing a
// router for a boolean.

/** Global switch. Off unless explicitly '1'. */
const ONBOARDING_HOOK_ENABLED = process.env.ONBOARDING_FORM_HOOK_ENABLED === '1';

/**
 * Per-user allowlist, so the hook can be exercised on real devices without
 * turning it on for real signups.
 *
 * This exists because the two states we actually need are not "on" and "off"
 * — they are "off for the public" and "on for whoever is testing it".
 * Without it, the only way to see the flow is to enable it for every new
 * user, which is exactly what the outstanding DPIA conditions say must not
 * happen yet. Comma-separated user ids and/or emails.
 */
const ONBOARDING_HOOK_ALLOWLIST = new Set(
  (process.env.ONBOARDING_FORM_HOOK_USERS ?? '')
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean),
);

/**
 * Whether the onboarding form hook is available to this user: the global
 * switch, or an explicit allowlist entry by id or email.
 *
 * Both the enforcement point (the upload route) and the advertisement point
 * (/auth/me) call this, so the client can never be told the feature is on
 * while the route would refuse it — the bug that would otherwise have users
 * film a set for nothing.
 */
export function onboardingHookAvailableFor(userId: string, email?: string | null): boolean {
  if (ONBOARDING_HOOK_ENABLED) return true;
  if (ONBOARDING_HOOK_ALLOWLIST.has(userId.toLowerCase())) return true;
  return !!email && ONBOARDING_HOOK_ALLOWLIST.has(email.toLowerCase());
}

/** Global switch for the diagnostic-first onboarding funnel. Off unless '1'. */
const DIAGNOSTIC_FIRST_ENABLED = process.env.DIAGNOSTIC_FIRST_ONBOARDING_ENABLED === '1';

/** Per-user allowlist, same shape and reasoning as the onboarding hook's. */
const DIAGNOSTIC_FIRST_ALLOWLIST = new Set(
  (process.env.DIAGNOSTIC_FIRST_ONBOARDING_USERS ?? '')
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean),
);

/**
 * Whether the diagnostic-first onboarding funnel is on for this user.
 *
 * When on, a new user's cold start is the lift diagnostic instead of the
 * coach intake, and the free tier gets the diagnosis but not the
 * prescription — the plan endpoints strip the fix for free users and the
 * paywall sells it back. Both the /auth/me advertisement and the plan
 * routes' enforcement read this same predicate, so the client is never told
 * the funnel is on while the server would serve the old shape (or vice
 * versa — a free user shown a locked card the server would have filled in).
 */
export function diagnosticFirstAvailableFor(userId: string, email?: string | null): boolean {
  if (DIAGNOSTIC_FIRST_ENABLED) return true;
  if (DIAGNOSTIC_FIRST_ALLOWLIST.has(userId.toLowerCase())) return true;
  return !!email && DIAGNOSTIC_FIRST_ALLOWLIST.has(email.toLowerCase());
}

/** Global switch for the conversational lift diagnostic. Off unless '1'. */
const LIFT_CONVERSATION_ENABLED = process.env.LIFT_DIAGNOSTIC_CONVERSATION_ENABLED === '1';

/** Per-user allowlist (ids and/or emails), same shape as the flags above. */
const LIFT_CONVERSATION_ALLOWLIST = new Set(
  (process.env.LIFT_DIAGNOSTIC_CONVERSATION_USERS ?? '')
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean),
);

/**
 * Whether the conversational lift diagnostic (single Anakin thread, handoff
 * "Axiom form diagnostic flow") replaces the 4-screen wizard for this user.
 * Off = today's wizard everywhere. /auth/me advertises it and the
 * /lift-diagnostics routes enforce it, from this one predicate.
 */
export function liftConversationAvailableFor(userId: string, email?: string | null): boolean {
  if (LIFT_CONVERSATION_ENABLED) return true;
  if (LIFT_CONVERSATION_ALLOWLIST.has(userId.toLowerCase())) return true;
  return !!email && LIFT_CONVERSATION_ALLOWLIST.has(email.toLowerCase());
}

/**
 * Onboarding test accounts: sign-in resets the account to brand-new.
 *
 * Allowlist ONLY — there is deliberately no global switch to pair with the
 * flags above. Every other flag here fails toward "show an extra screen"; this
 * one fails toward "destroy this user's profile, program and history on their
 * next login". A global on-switch for that is a foot-gun with no legitimate
 * use, so the env var takes ids/emails and nothing else.
 *
 * Comma-separated user ids and/or emails, same shape as the allowlists above.
 */
const ONBOARDING_TEST_ACCOUNTS = new Set(
  (process.env.ONBOARDING_TEST_ACCOUNTS ?? '')
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean),
);

/**
 * Whether this account is a disposable onboarding-test account. The login
 * routes call it to decide whether to wipe the account back to new, and
 * /auth/me advertises it so the client can clear its own device-local
 * first-run keys — without that second half the server reset is invisible,
 * because the gates that actually skip onboarding live in AsyncStorage.
 */
export function isOnboardingTestAccount(userId: string, email?: string | null): boolean {
  if (ONBOARDING_TEST_ACCOUNTS.has(userId.toLowerCase())) return true;
  return !!email && ONBOARDING_TEST_ACCOUNTS.has(email.toLowerCase());
}

/** Global switch for the agent-first v2 mobile shell. Off unless '1'. */
const UI_V2_ENABLED = process.env.UI_V2_ENABLED === '1';

/** Per-user allowlist (ids and/or emails) for dogfooding the v2 shell. */
const UI_V2_ALLOWLIST = new Set(
  (process.env.UI_V2_USERS ?? '')
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean),
);

/**
 * Whether this user gets the agent-first v2 mobile shell. The client routes
 * into app/(v2)/ when true and into the existing tabs when false; the backend
 * stream contract is additive so nothing here gates an endpoint — the flag
 * only decides which UI a signed-in user lands in.
 */
export function uiV2AvailableFor(userId: string, email?: string | null): boolean {
  if (UI_V2_ENABLED) return true;
  if (UI_V2_ALLOWLIST.has(userId.toLowerCase())) return true;
  return !!email && UI_V2_ALLOWLIST.has(email.toLowerCase());
}

/** Global switch for the personal-training (human trainer) dashboard. Off unless '1'. */
const PERSONAL_TRAINING_ENABLED = process.env.PERSONAL_TRAINING_ENABLED === '1';

/** Per-user allowlist (ids and/or emails) of trainers piloting the dashboard. */
const PERSONAL_TRAINING_ALLOWLIST = new Set(
  (process.env.PERSONAL_TRAINING_USERS ?? '')
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean),
);

/**
 * Whether this user may act as a personal trainer: set up a practice, invite
 * clients and read their training data through /api/personal-training. This
 * gates the trainer side only — a client accepting an invite is not flagged,
 * because the invite itself can only have come from a trainer who is.
 */
export function personalTrainingAvailableFor(userId: string, email?: string | null): boolean {
  if (PERSONAL_TRAINING_ENABLED) return true;
  if (PERSONAL_TRAINING_ALLOWLIST.has(userId.toLowerCase())) return true;
  return !!email && PERSONAL_TRAINING_ALLOWLIST.has(email.toLowerCase());
}

/**
 * Classic paywall (founder, 4 Oct 2026): new users go straight into the app
 * — no diagnostic cold start, no free intake — and the coach tab is Pro-only,
 * the gate it had before April. The diagnostic-first funnel stays in the code
 * behind its own flag. Off unless '1'.
 */
const DIRECT_ENTRY_PAYWALL = process.env.DIRECT_ENTRY_PAYWALL_ENABLED === '1';
export function directEntryPaywallEnabled(): boolean {
  return DIRECT_ENTRY_PAYWALL;
}

/**
 * Freestyle release (Oct 2026, from user feedback). Four independent kill
 * switches, each: global '1' or a per-user allowlist (ids and/or emails) so
 * the release can go to the founders + the requesting user first.
 *  - FREESTYLE: log-as-you-go home for users without a program, history-aware
 *    log sheet, "go freestyle" from a program.
 *  - LOG_ADAPTATION: adaptation rules driven by log trends, with or without a
 *    program (getting easier, plateau, decline, fatigue, time off, volume).
 *  - PHASE_INFERENCE: infer the training phase (strength / cut / bulk / recomp
 *    …) from training + bodyweight + intake; rules read the confirmed phase.
 *  - MEAL_PHOTO_V2: itemized meal-photo analysis (per-item grams, DB-computed
 *    calories, multi-photo, framing warning).
 */
function flagFor(globalVar: string, usersVar: string): (userId: string, email?: string | null) => boolean {
  const on = process.env[globalVar] === '1';
  const allow = new Set(
    (process.env[usersVar] ?? '')
      .split(',')
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean),
  );
  return (userId, email) => {
    if (on) return true;
    if (allow.has(userId.toLowerCase())) return true;
    return !!email && allow.has(email.toLowerCase());
  };
}

export const freestyleAvailableFor = flagFor('FREESTYLE_ENABLED', 'FREESTYLE_USERS');
export const logAdaptationAvailableFor = flagFor('LOG_ADAPTATION_ENABLED', 'LOG_ADAPTATION_USERS');
export const phaseInferenceAvailableFor = flagFor('PHASE_INFERENCE_ENABLED', 'PHASE_INFERENCE_USERS');
export const mealPhotoV2AvailableFor = flagFor('MEAL_PHOTO_V2_ENABLED', 'MEAL_PHOTO_V2_USERS');

/** Web (Google Search–grounded) lookup for barcodes OpenFoodFacts and the
 *  community table don't have. WEB_FOOD_SEARCH_ENABLED=1 or _USERS allowlist. */
export const webFoodSearchAvailableFor = flagFor('WEB_FOOD_SEARCH_ENABLED', 'WEB_FOOD_SEARCH_USERS');

const list = (v: string | undefined) => new Set((v ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
const inList = (set: Set<string>, userId: string, email?: string | null) => set.has(userId.toLowerCase()) || (!!email && set.has(email.toLowerCase()));

/** Wearables (Apple Health, Google Health / Fitbit). Off unless WEARABLES_ENABLED=1 or the user is in WEARABLES_USERS. */
const WEARABLES_ENABLED = process.env.WEARABLES_ENABLED === '1';
const WEARABLES_ALLOWLIST = list(process.env.WEARABLES_USERS);
export function wearablesAvailableFor(userId: string, email?: string | null): boolean {
  return WEARABLES_ENABLED || inList(WEARABLES_ALLOWLIST, userId, email);
}

/** Who may generate simulated watch data — never public. */
const WEARABLES_SIMULATOR_ALLOWLIST = list(process.env.WEARABLES_SIMULATOR_USERS);
export function wearablesSimulatorFor(userId: string, email?: string | null): boolean {
  return inList(WEARABLES_SIMULATOR_ALLOWLIST, userId, email);
}

/**
 * Log review + While you were away (design PDF, Oct 2026). Off unless
 * LOG_REVIEW_ENABLED=1 / AWAY_DIGEST_ENABLED=1, or the user is in the _USERS
 * allowlist (ids and/or emails). Log review off = no checks run, no digest
 * cards, and the agent keeps its old logging rules; away off = the old
 * "While you were away · N" divider.
 */
export const logReviewAvailableFor = flagFor('LOG_REVIEW_ENABLED', 'LOG_REVIEW_USERS');
export const awayDigestAvailableFor = flagFor('AWAY_DIGEST_ENABLED', 'AWAY_DIGEST_USERS');

/**
 * Exercise swaps that keep the job (Oct 2026): ranked options from the
 * exercise catalog, type-your-own, "just today" vs "every week", and the
 * agent's find_exercise_swaps. Off = the old alternatives list and the chat
 * hand-off. SWAP_V2_ENABLED=1 or the SWAP_V2_USERS allowlist (ids/emails).
 */
export const swapV2AvailableFor = flagFor('SWAP_V2_ENABLED', 'SWAP_V2_USERS');

/**
 * Barcode scan → Portion sheet (handoff, Nov 2026): ruler, live totals, day impact,
 * micros, Your foods, Undo. Off = the old servings/grams sheet.
 * BARCODE_PORTION_ENABLED=1 or the BARCODE_PORTION_USERS allowlist (ids/emails).
 */
export const barcodePortionAvailableFor = flagFor('BARCODE_PORTION_ENABLED', 'BARCODE_PORTION_USERS');

/**
 * Research-based rehab programs (Oct 2026): for an athlete cleared by their
 * surgeon or physio, Anakin researches current protocols and builds the rehab
 * program (propose_rehab_program) instead of deferring all of it to the PT.
 * REHAB_PROGRAMS_ENABLED=1 or the REHAB_PROGRAMS_USERS allowlist (ids/emails).
 */
export const rehabProgramsAvailableFor = flagFor('REHAB_PROGRAMS_ENABLED', 'REHAB_PROGRAMS_USERS');
/** Open-form generative UI: the agent's render_ui tool (A2UI surfaces). GENUI_ENABLED=1 or GENUI_USERS allowlist. */
export const genuiAvailableFor = flagFor('GENUI_ENABLED', 'GENUI_USERS');

// ── Proactive coach (design "Proactive Coach Flows v3", Oct 2026) ───────────
// Off unless '1'. PROACTIVE_V2_USERS allowlists ids/emails for the silent
// test. PROACTIVE_V2_DRY_RUN=1 runs the reasoner and records what it would
// have sent (ProactiveEvent channel 'dryrun') without posting or pushing.
const PROACTIVE_V2_ENABLED = process.env.PROACTIVE_V2_ENABLED === '1';
const PROACTIVE_V2_ALLOWLIST = new Set((process.env.PROACTIVE_V2_USERS ?? '').split(',').map((v) => v.trim().toLowerCase()).filter(Boolean));
export function proactiveAvailableFor(userId: string, email?: string | null): boolean {
  if (PROACTIVE_V2_ENABLED) return true;
  if (PROACTIVE_V2_ALLOWLIST.has(userId.toLowerCase())) return true;
  return !!email && PROACTIVE_V2_ALLOWLIST.has(email.toLowerCase());
}
export function proactiveDryRun(): boolean { return process.env.PROACTIVE_V2_DRY_RUN === '1'; }
/** Photos in chat (flow E). On with the agent unless explicitly '0'. */
export function chatPhotosEnabled(): boolean { return process.env.CHAT_PHOTOS_ENABLED !== '0'; }

/**
 * Onboarding v3 ("Halo", Dec 2026): the guided first run — intake, last
 * workout, plan-or-freestyle for training and food, first meal with its
 * micronutrients, plan reveal. Global '1' or a per-user allowlist.
 */
export const onboardingV3AvailableFor = flagFor('ONBOARDING_V3_ENABLED', 'ONBOARDING_V3_USERS');

/**
 * Hold position under pushback (research radar R1216-1, Dec 2026). A
 * Nutrients audit found chatbots dropping correct nutrition advice when the
 * user insisted (alkaline water, food combining, type 1 diabetes). When on,
 * Anakin's prompt gets a rule to keep an evidence-based position under
 * pushback, defer on harmless preferences and refer medical questions out
 * once instead of debating them. Measured by scripts/pushbackEval.ts before
 * and after. ANAKIN_HOLD_POSITION_ENABLED=1 or the _USERS allowlist.
 */
export const holdPositionAvailableFor = flagFor('ANAKIN_HOLD_POSITION_ENABLED', 'ANAKIN_HOLD_POSITION_USERS');
