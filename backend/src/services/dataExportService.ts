// GDPR Art. 15/20 + CCPA/CPRA data export.
//
// The published privacy policy states, under "Your Privacy Rights and Choices":
//
//   "Portability: Request an export of your data in a machine-readable format."
//   "Access: Request a copy of the personal data we hold about you."
//
// Until now there was nothing behind either sentence — no endpoint, no script,
// no runbook. A promise in a privacy policy with no mechanism is the gap
// regulators actually penalise, and it's the one a user notices the day they
// ask. This closes it with a self-serve export.
//
// Design notes:
//   - Everything the user authored or that describes them is included.
//   - Credentials are NOT: hashedPassword, OAuth subject ids and provider
//     tokens are our authentication material, not the user's personal data, and
//     exporting a bcrypt hash into a file that lands in a Downloads folder
//     would create a risk that didn't exist before.
//   - Other users' content is NOT: a DM thread contains the other participant's
//     messages, and exporting those would hand one user another's data. Only
//     the requester's own messages are included, with the counterparty
//     identified by display name so the thread still makes sense.
//   - Missing relations degrade to an empty array rather than failing the whole
//     export, so a model added on an unmigrated branch can't break the route.

import { prisma } from '../db.js';

/** Fields safe to return about the account holder. */
const USER_EXPORT_SELECT = {
  id: true,
  name: true,
  email: true,
  username: true,
  createdAt: true,
  dateOfBirth: true,
  heightCm: true,
  weightKg: true,
  unitPreference: true,
  bodyCompTag: true,
  trainingAge: true,
  equipment: true,
  constraintsText: true,
  tier: true,
  dailyCalorieTarget: true,
  emailVerified: true,
  emailVerifiedAt: true,
  coachProfile: true,
  referredByCode: true,
  scheduleSharing: true,
  foodRegion: true,
  goalWeightKg: true,
  timezone: true,
  subtractWorkoutBurnFromCalories: true,
  notificationPrefsJson: true,
  prefsJson: true,
  reengagementOptOut: true,
  marketingEmailsOptOut: true,
} as const;

/**
 * Run a query, returning [] if the relation doesn't exist in this deployment.
 * Keeps one unmigrated model from failing an export the user is entitled to.
 */
async function safeMany<T>(label: string, fn: () => Promise<T[]>): Promise<T[]> {
  try {
    return await fn();
  } catch (err: any) {
    console.warn(`[data-export] skipped ${label}: ${err?.message ?? err}`);
    return [];
  }
}

export interface UserDataExport {
  exportedAt: string;
  format: string;
  notice: string;
  account: Record<string, unknown> | null;
  training: Record<string, unknown[]>;
  nutrition: Record<string, unknown[]>;
  social: Record<string, unknown[]>;
  coaching: Record<string, unknown[]>;
  /** Companion engine: saved places, calendar windows, supplies, consent switches, events and recorded runs. */
  companion: Record<string, unknown[]>;
  /** Records a personal trainer's practice holds about this user as their client. */
  heldByTrainers: Record<string, unknown[]>;
}

/**
 * A Train Together pin as exported for one member: their own fit cards only.
 * sharedFitJson is `{ [userId]: cards[] }` across every member, and the other
 * members' programmed work is theirs, not this user's (Oct 2026 audit).
 * Exported for tests.
 */
export function scopePartnerWorkoutForExport<T extends { sharedFitJson?: string | null; members?: unknown }>(pin: T, userId: string): T {
  const { members: _m, ...rest } = pin as any;
  let mine: unknown = null;
  if (typeof pin.sharedFitJson === 'string' && pin.sharedFitJson) {
    try {
      const all = JSON.parse(pin.sharedFitJson);
      if (all && typeof all === 'object' && !Array.isArray(all) && userId in all) mine = { [userId]: all[userId] };
    } catch { /* unparseable → nothing of theirs to export */ }
  }
  return { ...rest, sharedFitJson: mine ? JSON.stringify(mine) : null } as T;
}

/**
 * Assemble everything held about one user into a single JSON document.
 */
export async function buildUserDataExport(userId: string): Promise<UserDataExport> {
  const p = prisma as any;

  const account = await prisma.user.findUnique({
    where: { id: userId },
    select: USER_EXPORT_SELECT,
  });

  const [
    sessions, snapshots, plans, workoutLogs, bodyWeightLogs, completedPrograms, formAnalyses,
    mealEntries, nutritionLogs, nutritionPlans, savedFoods, recipes,
    posts, comments, reactions, friendships, sentMessages,
    diagnosticMessages, agentConversations, agentMessages, wellnessCheckins, activityLogs,
    scheduleOverrides, adaptationProposals, diagnosticTurns, agentMemory, agentMemoryFacts, athleteProfiles, agentCards, agentChanges,
    groupMemberships, groupMessages, partnerWorkoutsRaw, savedArticles, featureUsage, creditLedger, institutionMemberships,
    ptClientProfiles, ptIntakes, ptGoals, ptMeasurements, ptContraindications, ptNutritionTargets,
    ptPrograms, ptCheckIns, ptReports, ptBookings, ptClientPlans, ptNotes, ptProgressPhotos, ptProspects,
    companionPlaces, companionCalendar, companionSupplies, companionConsents, companionEvents, companionRuns,
  ] = await Promise.all([
    safeMany('session', () => p.session.findMany({ where: { userId } })),
    safeMany('exerciseSnapshot', () => p.exerciseSnapshot.findMany({ where: { session: { userId } } })),
    safeMany('generatedPlan', () => p.generatedPlan.findMany({ where: { session: { userId } } })),
    safeMany('workoutLog', () => p.workoutLog.findMany({ where: { userId } })),
    safeMany('bodyWeightLog', () => p.bodyWeightLog.findMany({ where: { userId } })),
    safeMany('completedProgram', () => p.completedProgram.findMany({ where: { userId } })),
    safeMany('formAnalysis', () => p.formAnalysis.findMany({ where: { userId } })),

    safeMany('mealEntry', () => p.mealEntry.findMany({ where: { userId } })),
    safeMany('nutritionLog', () => p.nutritionLog.findMany({ where: { userId } })),
    safeMany('nutritionPlan', () => p.nutritionPlan.findMany({ where: { userId } })),
    safeMany('savedFood', () => p.savedFood.findMany({ where: { userId } })),
    safeMany('recipe', () => p.recipe.findMany({ where: { userId } })),

    safeMany('sharedItem', () => p.sharedItem.findMany({ where: { sharerId: userId } })),
    safeMany('postComment', () => p.postComment.findMany({ where: { authorId: userId } })),
    safeMany('postReaction', () => p.postReaction.findMany({ where: { userId } })),
    safeMany('friendship', () => p.friendship.findMany({
      where: { OR: [{ requesterId: userId }, { addresseeId: userId }] },
    })),
    // Only this user's own messages — see the note at the top of the file.
    safeMany('message', () => p.message.findMany({
      where: { senderId: userId },
      select: { id: true, conversationId: true, body: true, createdAt: true },
    })),

    safeMany('diagnosticMessage', () => p.diagnosticMessage.findMany({ where: { session: { userId } } })),
    safeMany('agentConversation', () => p.agentConversation.findMany({ where: { userId } })),
    safeMany('agentMessage', () => p.agentMessage.findMany({ where: { userId }, orderBy: [{ at: 'asc' }, { seq: 'asc' }] })),
    safeMany('wellnessCheckin', () => p.wellnessCheckin.findMany({ where: { userId } })),
    safeMany('activityLog', () => p.activityLog.findMany({ where: { userId } })),

    safeMany('scheduleOverride', () => p.scheduleOverride.findMany({ where: { userId } })),
    safeMany('adaptationProposal', () => p.adaptationProposal.findMany({ where: { userId } })),
    safeMany('diagnosticTurn', () => p.diagnosticTurn.findMany({ where: { session: { userId } } })),
    safeMany('agentMemory', () => p.agentMemory.findMany({ where: { userId } })),
    safeMany('agentMemoryFact', () => p.agentMemoryFact.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } })),
    safeMany('athleteProfile', () => p.athleteProfile.findMany({ where: { userId } })),
    // What the coach showed and changed in chat, with each change's undo record.
    safeMany('agentCard', () => p.agentCard.findMany({
      where: { userId },
      select: { id: true, fn: true, pattern: true, status: true, payloadJson: true, createdAt: true, updatedAt: true },
    })),
    safeMany('agentChange', () => p.agentChange.findMany({
      where: { userId },
      select: { id: true, op: true, summary: true, status: true, createdAt: true, revertedAt: true },
    })),

    safeMany('groupMember', () => p.groupMember.findMany({ where: { userId } })),
    // As with DMs, only this user's own group messages.
    safeMany('groupMessage', () => p.groupMessage.findMany({ where: { senderId: userId } })),
    // Every pin the user is on (created or invited), not only ones they created.
    safeMany('partnerWorkout', () => p.partnerWorkout.findMany({
      where: { OR: [{ creatorId: userId }, { members: { some: { userId } } }] },
    })),
    safeMany('savedArticle', () => p.savedArticle.findMany({ where: { userId } })),
    safeMany('featureUsage', () => p.featureUsage.findMany({ where: { userId } })),
    safeMany('creditLedger', () => p.creditLedger.findMany({ where: { userId } })),
    safeMany('institutionMember', () => p.institutionMember.findMany({ where: { userId } })),

    // Trainer-held records about this user as a client (clientId = their user id).
    safeMany('ptClientProfile', () => p.ptClientProfile.findMany({ where: { clientId: userId } })),
    safeMany('ptIntake', () => p.ptIntake.findMany({ where: { clientId: userId } })),
    safeMany('ptGoal', () => p.ptGoal.findMany({ where: { clientId: userId } })),
    safeMany('ptMeasurement', () => p.ptMeasurement.findMany({ where: { clientId: userId } })),
    safeMany('ptContraindication', () => p.ptContraindication.findMany({ where: { clientId: userId } })),
    safeMany('ptNutritionTarget', () => p.ptNutritionTarget.findMany({ where: { clientId: userId } })),
    safeMany('ptProgram', () => p.ptProgram.findMany({ where: { clientId: userId } })),
    safeMany('ptCheckIn', () => p.ptCheckIn.findMany({ where: { clientId: userId } })),
    safeMany('ptReport', () => p.ptReport.findMany({ where: { clientId: userId } })),
    safeMany('ptBooking', () => p.ptBooking.findMany({ where: { clientId: userId } })),
    safeMany('ptClientPlan', () => p.ptClientPlan.findMany({ where: { clientId: userId } })),
    safeMany('ptNote', () => p.ptNote.findMany({ where: { clientId: userId } })),
    // Photo metadata only; the images stay behind signed URLs (bucket keys omitted).
    safeMany('ptProgressPhoto', () => p.ptProgressPhoto.findMany({
      where: { clientId: userId },
      select: { id: true, practiceId: true, pose: true, date: true, note: true, source: true, createdAt: true },
    })),
    safeMany('ptProspect', () => p.ptProspect.findMany({ where: { userId } })),

    // Companion engine: saved places, calendar windows, supplies, consent switches, the signals received and what the coach decided from them.
    safeMany('userPlace', () => p.userPlace.findMany({ where: { userId } })),
    safeMany('userCalendarWindow', () => p.userCalendarWindow.findMany({ where: { userId } })),
    safeMany('userConsumable', () => p.userConsumable.findMany({ where: { userId } })),
    safeMany('userConsent', () => p.userConsent.findMany({ where: { userId } })),
    safeMany('domainEvent', () => p.domainEvent.findMany({ where: { userId }, orderBy: { occurredAt: 'asc' } })),
    safeMany('proactiveShadowRun', () => p.proactiveShadowRun.findMany({
      where: { userId },
      select: { id: true, mode: true, createdAt: true, triggerJson: true, pictureText: true, decision: true, gateDecision: true, gateReason: true, renderedText: true, pushText: true },
    })),
  ]);
  const partnerWorkouts = (partnerWorkoutsRaw as any[]).map((w) => scopePartnerWorkoutForExport(w, userId));

  return {
    exportedAt: new Date().toISOString(),
    format: 'axiom-user-export-v1',
    notice:
      'This file contains the personal data Axiom holds about your account. It excludes ' +
      'authentication credentials (password hashes, OAuth identifiers) and messages authored ' +
      'by other people, which are not yours to export.',
    account: account as Record<string, unknown> | null,
    training: {
      sessions, snapshots, plans, workoutLogs, bodyWeightLogs, completedPrograms, formAnalyses,
      scheduleOverrides, adaptationProposals, diagnosticTurns,
    },
    nutrition: { mealEntries, nutritionLogs, nutritionPlans, savedFoods, recipes },
    social: { posts, comments, reactions, friendships, sentMessages, groupMemberships, groupMessages, partnerWorkouts, institutionMemberships },
    coaching: { diagnosticMessages, agentConversations, agentMessages, agentMemory, agentMemoryFacts, athleteProfiles, agentCards, agentChanges, wellnessCheckins, activityLogs, savedArticles, featureUsage, creditLedger },
    companion: { places: companionPlaces, calendarWindows: companionCalendar, supplies: companionSupplies, consents: companionConsents, events: companionEvents, runs: companionRuns },
    heldByTrainers: {
      clientProfiles: ptClientProfiles, intakes: ptIntakes, goals: ptGoals, measurements: ptMeasurements,
      contraindications: ptContraindications, nutritionTargets: ptNutritionTargets, programs: ptPrograms,
      checkIns: ptCheckIns, reports: ptReports, bookings: ptBookings, clientPlans: ptClientPlans,
      notes: ptNotes, progressPhotos: ptProgressPhotos, prospectRecords: ptProspects,
    },
  };
}
