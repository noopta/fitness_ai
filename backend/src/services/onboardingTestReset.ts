import { prisma } from '../db.js';
import { isOnboardingTestAccount } from './featureFlags.js';

// ── Onboarding test accounts ─────────────────────────────────────────────────
//
// A dedicated account that is brand-new on every sign-in, so the full cold
// start (diagnostic → verdict → paywall → intake) can be exercised repeatedly
// without registering a throwaway email each time.
//
// Why a reset rather than a fresh signup per run: the funnel's own gates are
// keyed to the account AND the device. Registering a new user each time still
// leaves the device-local first-run keys set, so run #2 skips the very screens
// under test. Pinning one account lets /auth/me advertise the reset, which is
// what licenses the client to clear those keys too.
//
// The wipe covers everything the account has produced: a sign-in lands on an
// account with no data. What survives is identity (email, password, oauth ids,
// emailVerified — the account has to remain signable-in), tier and billing
// (left to whatever they are so a comped test account can exercise the paid
// path), and the moderation tables listed in KEPT_MODELS.
//
// onboardingTestReset.test.ts reads schema.prisma and fails when a new
// `userId` table or User column is in neither the wipe nor the keep list.

/** Tables wiped by `userId`. Child rows without a userId go by cascade. */
export const WIPED_MODELS = [
  'session', // cascades to DiagnosticTurn, DiagnosticMessage, ExerciseSnapshot, GeneratedPlan
  // Training
  'workoutLog', 'completedProgram', 'scheduleOverride', 'adaptationProposal', 'formAnalysis',
  'logFlag', 'sessionFlag', 'progressMoment', 'partnerWorkoutMember',
  // Food and body
  'mealEntry', 'nutritionLog', 'nutritionPlan', 'recipe', 'savedFood', 'bodyWeightLog', 'wellnessCheckin',
  // Coach
  'agentMessage', 'agentConversation', 'agentThread', 'agentCard', 'agentChange', 'agentMemory',
  'agentMemoryFact', 'athleteProfile', 'chatPhoto', 'proactiveEvent', 'proactiveShadowRun',
  'scheduledJob', 'domainEvent', 'userPlace', 'userCalendarWindow', 'userConsumable',
  // Wearables
  'wearableConnection', 'wearableDay', 'wearableWorkout',
  // Feed and social
  'activityLog', 'userFeedView', 'savedArticle', 'savedPost', 'postReaction', 'groupMember', 'institutionMember',
  // Usage and consent
  'featureUsage', 'creditLedger', 'userConsent',
] as const;

/** `userId` tables a reset must leave alone, and why. */
export const KEPT_MODELS: Record<string, string> = {
  contentFlag: 'moderation record: signing in again must not clear it',
  userSuspension: 'moderation record: signing in again must not lift a suspension',
  ptProspect: 'belongs to the trainer who imported it',
};

/** Social rows that point at the user through some other column. */
function socialWipes(userId: string): Array<[string, object]> {
  return [
    ['postComment', { authorId: userId }],
    ['sharedItem', { OR: [{ sharerId: userId }, { recipientId: userId }] }],
    ['directConversation', { OR: [{ participantAId: userId }, { participantBId: userId }] }],
    ['groupMessage', { senderId: userId }],
    ['friendship', { OR: [{ requesterId: userId }, { addresseeId: userId }] }],
    ['userInvite', { OR: [{ inviterId: userId }, { usedByUserId: userId }] }],
    ['partnerWorkout', { creatorId: userId }],
  ];
}

/**
 * Delete everything the account has produced. Best effort per table, so one
 * failure leaves one stale table rather than skipping the rest.
 *
 * @returns the tables that could not be wiped.
 */
async function deleteAccountData(userId: string): Promise<string[]> {
  const wipes: Array<[string, object]> = [
    ...WIPED_MODELS.map((m): [string, object] => [m, { userId }]),
    ...socialWipes(userId),
  ];
  const failed: string[] = [];
  for (const [model, where] of wipes) {
    try {
      await (prisma as any)[model].deleteMany({ where });
    } catch (err: any) {
      failed.push(model);
      console.error(`Onboarding test account: could not wipe ${model}:`, err?.message ?? err);
    }
  }
  return failed;
}

/** Every User column a new signup would not have filled in, at its schema default. */
export const NEW_USER_STATE = {
  coachOnboardingDone: false,
  coachProfile: null,
  coachGoal: null,
  coachBudget: null,
  coachThreadId: null,
  savedProgram: null,
  draftProgram: null,
  draftProgramAt: null,
  programStartDate: null,
  // Intake answers — re-asked by the interview.
  heightCm: null,
  weightKg: null,
  trainingAge: null,
  equipment: null,
  constraintsText: null,
  bodyCompTag: null,
  dateOfBirth: null,
  dailyCalorieTarget: null,
  username: null,
  avatarBase64: null,
  // Quota counters, so a reset account is never rate-limited out of the
  // flow it exists to test.
  dailyAnalysisCount: 0,
  dailyAnalysisDate: null,
  dailyPhotoScanCount: 0,
  dailyPhotoScanDate: null,
  agentTurnsCount: 0,
  agentTurnsDate: null,
  // Engagement state a brand-new user would not have.
  currentStreak: 0,
  longestStreak: 0,
  lastWorkoutDate: null,
  nutritionStreak: 0,
  longestNutritionStreak: 0,
  lastNutritionLogDate: null,
  streakFreezes: 0,
  typicalWorkoutLogHour: null,
  typicalNutritionLogHour: null,
  welcomeEmailSentAt: null,
  lastActiveAt: null,
  lastWorkoutNudgeAt: null,
  lastNutritionNudgeAt: null,
  lastInactivityNudgeAt: null,
  lastStreakAtRiskAt: null,
  lastSurpriseRewardAt: null,
  // Consent — asked again, as for a new user.
  acceptedTermsAt: null,
  termsVersion: null,
  healthConsentAt: null,
  marketingConsentAt: null,
  // Preferences and what was learned about the user.
  unitPreference: 'imperial',
  foodRegion: 'global',
  goalWeightKg: null,
  splitLabel: null,
  timezone: null,
  prefsJson: null,
  notificationPrefsJson: null,
  expoPushToken: null,
  scheduleSharing: false,
  subtractWorkoutBurnFromCalories: true,
  reengagementOptOut: false,
  marketingEmailsOptOut: false,
  firstFeatureChoice: null,
  referredByCode: null,
  onboardingDiagnosticUsedAt: null,
} as const;

/** User columns a reset must leave alone: identity, tier and billing. */
export const KEPT_USER_COLUMNS = [
  'id', 'name', 'email', 'hashedPassword', 'googleId', 'appleId', 'emailVerified', 'emailVerifiedAt',
  'tokenVersion', 'tier', 'stripeCustomerId', 'stripeSubStatus', 'appleOriginalTransactionId',
  'googlePurchaseToken', 'googleProductId', 'googleSubExpiresAt', 'updatedAt',
] as const;

/**
 * Reset an onboarding test account to brand-new, if this user is one.
 *
 * No-op for every normal account — the allowlist check happens here rather
 * than at each call site so a future login path cannot forget it and wipe a
 * real user. Never throws: a failed reset must not cost the tester their
 * login, so it logs and lets the sign-in proceed (a stale test account is a
 * far better outcome than a locked-out one).
 *
 * @returns true if the account was fully reset.
 */
export async function resetOnboardingTestAccount(
  userId: string,
  email?: string | null,
): Promise<boolean> {
  if (!isOnboardingTestAccount(userId, email)) return false;
  try {
    const failed = await deleteAccountData(userId);
    // createdAt anchors the welcome credits, the credit cycle and the new-user windows.
    await prisma.user.update({ where: { id: userId }, data: { ...NEW_USER_STATE, createdAt: new Date() } });
    if (failed.length) return false;
    console.log(`✓ Onboarding test account ${userId} reset to new`);
    return true;
  } catch (err) {
    console.error(`Onboarding test account reset failed for ${userId}:`, err);
    return false;
  }
}
