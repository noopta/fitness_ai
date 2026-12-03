import { Component, ReactNode, useEffect } from "react";
import { Switch, Route, useLocation } from "wouter";
import { posthog, identifyUser, resetUser, trackPageView } from "./lib/analytics";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as SonnerToaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/context/AuthContext";
import ProtectedRoute from "@/components/ProtectedRoute";
import AdminRoute from "@/components/AdminRoute";
import { FloatingCoachChat } from "@/components/FloatingCoachChat";
import { ConsentBanner } from "@/components/ConsentBanner";
import { ConsentGate } from "@/components/ConsentGate";
import NotFound from "@/pages/not-found";
import Onboarding from "./pages/onboarding";
import HistoryPage from "./pages/history";
import { useAuth } from "@/context/AuthContext";
import DiagnosticsHome from "./pages/diagnostics";
import DiagnosticChat from "./pages/diagnostics/chat";
import DiagnosticReport from "./pages/diagnostics/report";
import DiagnosticEntry from "./pages/diagnostics/entry";
import Snapshot from "./pages/snapshot";
import Diagnostic from "./pages/diagnostic";
import Plan from "./pages/plan";
import VerifyEmail from "./pages/verify-email";
import AnalysisPage from "./pages/analysis";
import Pricing from "./pages/pricing";
import Privacy from "./pages/privacy";
import CoachesPage from "./pages/coaches";
const COACH_BETA_ENABLED = import.meta.env.VITE_COACH_BETA_ENABLED === "1";
import Terms from "./pages/terms";
import HealthDataPolicy from "./pages/health-data";
import TrainerTerms from "./pages/trainer-terms";
import AffiliateTerms from "./pages/affiliate-terms";
import Accessibility from "./pages/accessibility";
import DeleteAccount from "./pages/delete-account";
import AppOnlyGate from "./pages/app-only";
import CoachPage from "./pages/coach";
import SettingsPage from "./pages/settings";
import WorkoutsPage from "./pages/workouts";
import StrengthProfilePage from "./pages/strength-profile";
import AdminAffiliatesPage from "./pages/admin-affiliates";
import AdminBlogPage from "./pages/admin-blog";
import AffiliatePage from "./pages/affiliate";
import AffiliateSetupPage from "./pages/affiliate-setup";
import FriendsPage from "./pages/friends";
import MessagesPage from "./pages/messages";
import SocialFeedPage from "./pages/social-feed";
import InstitutionJoinPage from "./pages/institution-join";
import InstitutionAthletePage from "./pages/institution-athlete";
import InstitutionCoachPage from "./pages/institution-coach";
import InstitutionAthleteDetailPage from "./pages/institution-athlete-detail";
import PersonalTrainingRosterPage from "./features/personal-training/pages/RosterPage";
import PersonalTrainingTimelinePage from "./features/personal-training/pages/TimelinePage";
import PersonalTrainingJoinPage from "./features/personal-training/pages/JoinPage";
import PersonalTrainingBriefingPage from "./features/personal-training/pages/BriefingPage";
import PersonalTrainingCheckInsPage from "./features/personal-training/pages/CheckInsPage";
import PersonalTrainingCheckInAnswerPage from "./features/personal-training/pages/CheckInAnswerPage";
import PersonalTrainingProgressPage from "./features/personal-training/pages/ProgressPage";
import PersonalTrainingAnakinPage from "./features/personal-training/pages/AnakinPage";
import PersonalTrainingNotificationSettingsPage from "./features/personal-training/pages/NotificationSettingsPage";
import PersonalTrainingImportPage from "./features/personal-training/pages/ImportPage";
import PersonalTrainingPracticeSettingsPage from "./features/personal-training/pages/PracticeSettingsPage";
import PtPortalApp from "./features/pt-portal/PortalApp";
import PersonalTrainingLeadsPage from "./features/personal-training/pages/LeadsPage";
import PersonalTrainingTeamJoinPage from "./features/personal-training/pages/TeamJoinPage";
import PersonalTrainingTeamPage from "./features/personal-training/pages/TeamPage";
import PersonalTrainingRetentionPage from "./features/personal-training/pages/RetentionPage";
import PtPublicPracticePage from "./features/pt-public/PublicPracticePage";
import PersonalTrainingProgramsPage from "./features/personal-training/pages/ProgramsPage";
import PersonalTrainingProgramBuilderPage from "./features/personal-training/pages/ProgramBuilderPage";
import PersonalTrainingLibraryPage from "./features/personal-training/pages/LibraryPage";
import PersonalTrainingInboxPage from "./features/personal-training/pages/InboxPage";
import PersonalTrainingBillingPage from "./features/personal-training/pages/BillingPage";
import PersonalTrainingSchedulePage from "./features/personal-training/pages/SchedulePage";
import ProfilePage from "./pages/profile";
import FeaturesPage from "./pages/features";

// Tool pages
import E1RMCalculatorPage from "./pages/tools/e1rm-calculator";
import StrengthStandardsPage from "./pages/tools/strength-standards";
import WilksCalculatorPage from "./pages/tools/wilks-calculator";
import MacroCalculatorPage from "./pages/tools/macro-calculator";

// Fix pages
import FixBenchPressStuck from "./pages/fix/bench-press-stuck";
import FixBenchPressPlateau from "./pages/fix/bench-press-plateau";
import FixBenchPressLockout from "./pages/fix/bench-press-lockout";
import FixBenchPressOffChest from "./pages/fix/bench-press-off-chest";
import FixSquatStuck from "./pages/fix/squat-stuck";
import FixSquatPlateau from "./pages/fix/squat-plateau";
import FixSquatDepth from "./pages/fix/squat-depth";
import FixSquatKneeCave from "./pages/fix/squat-knee-cave";
import FixDeadliftStuck from "./pages/fix/deadlift-stuck";
import FixDeadliftPlateau from "./pages/fix/deadlift-plateau";
import FixDeadliftLowerBack from "./pages/fix/deadlift-lower-back";
import FixDeadliftOffFloor from "./pages/fix/deadlift-off-floor";
import FixWeakTricepsBench from "./pages/fix/weak-triceps-bench";
import FixWeakHamstringsDeadlift from "./pages/fix/weak-hamstrings-deadlift";
import FixWeakQuadsSquat from "./pages/fix/weak-quads-squat";

// Blog pages
import BlogIndexPage from "./pages/blog/index";
import BlogDynamicPostPage from "./pages/blog/post";
import BlogBenchPressPlateau from "./pages/blog/how-to-break-a-bench-press-plateau";
import BlogProgressiveOverload from "./pages/blog/progressive-overload-guide";
import BlogBeginners from "./pages/blog/strength-training-for-beginners";
import BlogProtein from "./pages/blog/how-much-protein-strength-athletes";
import BlogSquatAccessories from "./pages/blog/best-accessories-squat";
import BlogDeadliftForm from "./pages/blog/deadlift-form-guide";
import BlogSquatDepth from "./pages/blog/squat-depth-guide";
import BlogIncreaseDeadlift from "./pages/blog/how-to-increase-deadlift";
import BlogPowerliftingVsBodybuilding from "./pages/blog/powerlifting-vs-bodybuilding";

// Vs pages
import VsPersonalTrainer from "./pages/vs/personal-trainer";
import VsStrongLifts from "./pages/vs/stronglifts-5x5";
import VsFitbod from "./pages/vs/fitbod";
import VsDrMuscle from "./pages/vs/dr-muscle";
import VsHevy from "./pages/vs/hevy";
import VsStrong from "./pages/vs/strong";
import VsMyFitnessPal from "./pages/vs/myfitnesspal";
import VsCalAi from "./pages/vs/cal-ai";
import VsJuggernautAi from "./pages/vs/juggernaut-ai";
import VsBoostcamp from "./pages/vs/boostcamp";

// Error boundary — catches render crashes and shows a recovery UI instead of
// a blank screen. Particularly important for catching hook-order errors and
// unexpected exceptions during auth state transitions.
class ErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; error: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, error: '' };
  }
  static getDerivedStateFromError(err: Error) {
    return { hasError: true, error: err.message };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center gap-6 p-6 bg-background text-center">
          <div className="text-4xl">⚠️</div>
          <div>
            <h1 className="text-xl font-bold mb-2">Something went wrong</h1>
            <p className="text-sm text-muted-foreground max-w-sm">
              The page crashed unexpectedly. This is usually a temporary issue.
            </p>
          </div>
          <button
            onClick={() => { this.setState({ hasError: false, error: '' }); window.location.href = '/'; }}
            className="rounded-xl bg-primary text-primary-foreground px-5 py-2 text-sm font-semibold hover:opacity-90 transition-opacity"
          >
            Go to Home
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// Stable wrapper components — defined at module level so the function reference
// never changes between renders. Inline arrows like () => <ProtectedRoute .../>
// inside Router() recreate a new component type on every render, causing React
// error #310 (hook count mismatch) when auth state updates after OAuth redirects.
// Conversational lift diagnostic (single thread with Anakin). /onboarding and
// /mvp are its first-run entry points and forward into it.
const ProtectedDiagnosticsHome = () => <ProtectedRoute component={DiagnosticsHome} />;
const ProtectedDiagnosticChat  = () => <ProtectedRoute component={DiagnosticChat} />;
// Rollout: the conversational flow replaces the wizard entry points only for
// users the server flags; everyone else keeps /onboarding and /history as-is.
const OnboardingOrDiagnostic = () => (useAuth().features.liftDiagnosticConversation ? <DiagnosticEntry /> : <Onboarding />);
const HistoryOrDiagnostics = () => (useAuth().features.liftDiagnosticConversation ? <DiagnosticsHome /> : <HistoryPage />);
const ProtectedDiagnosticEntry = () => <ProtectedRoute component={OnboardingOrDiagnostic} />;
const ProtectedHistory = () => <ProtectedRoute component={HistoryOrDiagnostics} />;
const ProtectedSnapshot   = () => <ProtectedRoute component={Snapshot} />;
const ProtectedDiagnostic = () => <ProtectedRoute component={Diagnostic} />;
const ProtectedPlan       = () => <ProtectedRoute component={Plan} />;
const ProtectedCoach      = () => <ProtectedRoute component={CoachPage} />;
const ProtectedSettings   = () => <ProtectedRoute component={SettingsPage} />;
const ProtectedWorkouts        = () => <ProtectedRoute component={WorkoutsPage} />;
const ProtectedStrengthProfile = () => <ProtectedRoute component={StrengthProfilePage} />;
const AdminOnlyAffiliates             = () => <AdminRoute component={AdminAffiliatesPage} />;
const AdminOnlyBlog                   = () => <AdminRoute component={AdminBlogPage} />;
const ProtectedFriends                = () => <ProtectedRoute component={FriendsPage} />;
const ProtectedMessages               = () => <ProtectedRoute component={MessagesPage} />;
const ProtectedSocialFeed             = () => <ProtectedRoute component={SocialFeedPage} />;
const ProtectedInstitutionJoin        = () => <ProtectedRoute component={InstitutionJoinPage} />;
const ProtectedInstitutionAthlete     = () => <ProtectedRoute component={InstitutionAthletePage} />;
const ProtectedInstitutionCoach       = () => <ProtectedRoute component={InstitutionCoachPage} />;
const ProtectedInstitutionAthleteDetail = () => <ProtectedRoute component={InstitutionAthleteDetailPage} />;
// Human-trainer dashboard. Deliberately not under /coach, which is the AI coach.
const ProtectedPersonalTrainingRoster   = () => <ProtectedRoute component={PersonalTrainingRosterPage} />;
const ProtectedPersonalTrainingImport   = () => <ProtectedRoute component={PersonalTrainingImportPage} />;
const ProtectedPersonalTrainingTimeline = () => <ProtectedRoute component={PersonalTrainingTimelinePage} />;
const ProtectedPersonalTrainingJoin     = () => <ProtectedRoute component={PersonalTrainingJoinPage} />;
const ProtectedPersonalTrainingBriefing = () => <ProtectedRoute component={PersonalTrainingBriefingPage} />;
const ProtectedPersonalTrainingCheckIns = () => <ProtectedRoute component={PersonalTrainingCheckInsPage} />;
const ProtectedPersonalTrainingCheckInAnswer = () => <ProtectedRoute component={PersonalTrainingCheckInAnswerPage} />;
const ProtectedPersonalTrainingProgress = () => <ProtectedRoute component={PersonalTrainingProgressPage} />;
const ProtectedPersonalTrainingAnakin   = () => <ProtectedRoute component={PersonalTrainingAnakinPage} />;
const ProtectedPersonalTrainingNotificationSettings = () => <ProtectedRoute component={PersonalTrainingNotificationSettingsPage} />;
const ProtectedPersonalTrainingPracticeSettings = () => <ProtectedRoute component={PersonalTrainingPracticeSettingsPage} />;
const ProtectedPersonalTrainingLeadsPage = () => <ProtectedRoute component={PersonalTrainingLeadsPage} />;
const ProtectedPersonalTrainingTeamJoinPage = () => <ProtectedRoute component={PersonalTrainingTeamJoinPage} />;
const ProtectedPersonalTrainingTeamPage = () => <ProtectedRoute component={PersonalTrainingTeamPage} />;
const ProtectedPersonalTrainingRetentionPage = () => <ProtectedRoute component={PersonalTrainingRetentionPage} />;
const ProtectedPersonalTrainingProgramsPage = () => <ProtectedRoute component={PersonalTrainingProgramsPage} />;
const ProtectedPersonalTrainingProgramBuilderPage = () => <ProtectedRoute component={PersonalTrainingProgramBuilderPage} />;
const ProtectedPersonalTrainingLibraryPage = () => <ProtectedRoute component={PersonalTrainingLibraryPage} />;
const ProtectedPersonalTrainingInboxPage = () => <ProtectedRoute component={PersonalTrainingInboxPage} />;
const ProtectedPersonalTrainingBillingPage = () => <ProtectedRoute component={PersonalTrainingBillingPage} />;
const ProtectedPersonalTrainingSchedulePage = () => <ProtectedRoute component={PersonalTrainingSchedulePage} />;
const ProtectedProfile                  = () => <ProtectedRoute component={ProfilePage} />;

// Tracks page views on every Wouter route change and syncs PostHog identity
function AnalyticsProvider() {
  const [location] = useLocation();
  const { user } = useAuth();

  useEffect(() => {
    trackPageView(location);
  }, [location]);

  useEffect(() => {
    if (user) {
      identifyUser(user.id, { tier: user.tier });
    } else {
      resetUser();
    }
  }, [user?.id]);

  return null;
}

/** /for-coaches → /coaches, keeping ?ref= / utm tags for attribution. */
function ForCoachesRedirect() {
  const [, navigate] = useLocation();
  useEffect(() => { navigate(`/coaches${window.location.search}`, { replace: true }); }, [navigate]);
  return null;
}

function Router() {
  return (
    <>
    <AnalyticsProvider />
    <Switch>
      <Route path="/" component={FeaturesPage} />
      <Route path="/prevlanding" component={AppOnlyGate} />
      {/* App-only acquisition: sign-up and sign-in happen in the mobile app. */}
      <Route path="/signup" component={AppOnlyGate} />
      <Route path="/login" component={AppOnlyGate} />
      <Route path="/register" component={AppOnlyGate} />
      <Route path="/verify-email" component={VerifyEmail} />
      <Route path="/analysis/:sessionId" component={AnalysisPage} />
      <Route path="/features-v2" component={FeaturesPage} />
      <Route path="/pricing" component={Pricing} />
      {/* Coach beta: hidden until VITE_COACH_BETA_ENABLED=1 (no nav links, no sitemap entry). */}
      {COACH_BETA_ENABLED && <Route path="/coaches" component={CoachesPage} />}
      {COACH_BETA_ENABLED && <Route path="/for-coaches" component={ForCoachesRedirect} />}
      <Route path="/privacy" component={Privacy} />
      <Route path="/terms" component={Terms} />
      {/* Legal pages (2026-10 audit) */}
      <Route path="/health-data" component={HealthDataPolicy} />
      <Route path="/trainer-terms" component={TrainerTerms} />
      <Route path="/affiliate-terms" component={AffiliateTerms} />
      <Route path="/accessibility" component={Accessibility} />
      <Route path="/delete-account" component={DeleteAccount} />
      <Route path="/mvp" component={ProtectedDiagnosticEntry} />
      <Route path="/onboarding" component={ProtectedDiagnosticEntry} />
      <Route path="/diagnostics" component={ProtectedDiagnosticsHome} />
      <Route path="/diagnostics/chat/:id?" component={ProtectedDiagnosticChat} />
      <Route path="/diagnostics/:id" component={DiagnosticReport} />
      <Route path="/snapshot" component={ProtectedSnapshot} />
      <Route path="/diagnostic" component={ProtectedDiagnostic} />
      <Route path="/plan" component={ProtectedPlan} />
      <Route path="/history" component={ProtectedHistory} />
      <Route path="/coach" component={ProtectedCoach} />
      <Route path="/workouts" component={ProtectedWorkouts} />
      <Route path="/strength-profile" component={ProtectedStrengthProfile} />
      <Route path="/settings" component={ProtectedSettings} />
      <Route path="/admin/affiliates" component={AdminOnlyAffiliates} />
      <Route path="/admin/blog" component={AdminOnlyBlog} />
      <Route path="/affiliate/setup" component={AffiliateSetupPage} />
      <Route path="/affiliate" component={AffiliatePage} />
      <Route path="/friends" component={ProtectedFriends} />
      <Route path="/messages" component={ProtectedMessages} />
      <Route path="/social" component={ProtectedSocialFeed} />
      <Route path="/personal-training/join/:token" component={ProtectedPersonalTrainingJoin} />
      <Route path="/personal-training/clients/:id/:tab" component={ProtectedPersonalTrainingTimeline} />
      <Route path="/personal-training/clients" component={ProtectedPersonalTrainingRoster} />
      <Route path="/personal-training/import" component={ProtectedPersonalTrainingImport} />
      <Route path="/personal-training/check-in/:id" component={ProtectedPersonalTrainingCheckInAnswer} />
      <Route path="/personal-training/check-ins" component={ProtectedPersonalTrainingCheckIns} />
      <Route path="/personal-training/progress" component={ProtectedPersonalTrainingProgress} />
      <Route path="/personal-training/anakin/:threadId?" component={ProtectedPersonalTrainingAnakin} />
      <Route path="/personal-training/settings/notifications" component={ProtectedPersonalTrainingNotificationSettings} />
      <Route path="/personal-training/settings/practice" component={ProtectedPersonalTrainingPracticeSettings} />
      <Route path="/personal-training/leads" component={ProtectedPersonalTrainingLeadsPage} />
      <Route path="/personal-training/team/join/:token" component={ProtectedPersonalTrainingTeamJoinPage} />
      <Route path="/personal-training/team" component={ProtectedPersonalTrainingTeamPage} />
      <Route path="/personal-training/at-risk" component={ProtectedPersonalTrainingRetentionPage} />
      {/* A practice's opt-in public page with its enquiry form. */}
      <Route path="/p/:slug" component={PtPublicPracticePage} />
      <Route path="/personal-training/programs/:id" component={ProtectedPersonalTrainingProgramBuilderPage} />
      <Route path="/personal-training/programs" component={ProtectedPersonalTrainingProgramsPage} />
      <Route path="/personal-training/library" component={ProtectedPersonalTrainingLibraryPage} />
      <Route path="/personal-training/inbox/:clientId?" component={ProtectedPersonalTrainingInboxPage} />
      <Route path="/personal-training/billing" component={ProtectedPersonalTrainingBillingPage} />
      <Route path="/personal-training/schedule" component={ProtectedPersonalTrainingSchedulePage} />
      {/* A no-install client's portal: the secret link is the only key, so no Axiom sign-in. */}
      <Route path="/c/:token" component={PtPortalApp} />
      <Route path="/personal-training" component={ProtectedPersonalTrainingBriefing} />
      <Route path="/institution/join/:token" component={ProtectedInstitutionJoin} />
      <Route path="/institution/:slug/coach" component={ProtectedInstitutionCoach} />
      <Route path="/institution/:slug/athlete/:userId" component={ProtectedInstitutionAthleteDetail} />
      <Route path="/institution/:slug" component={ProtectedInstitutionAthlete} />
      <Route path="/profile/:userId" component={ProtectedProfile} />

      {/* Tool pages */}
      <Route path="/tools/e1rm-calculator" component={E1RMCalculatorPage} />
      <Route path="/tools/strength-standards" component={StrengthStandardsPage} />
      <Route path="/tools/wilks-calculator" component={WilksCalculatorPage} />
      <Route path="/tools/macro-calculator" component={MacroCalculatorPage} />

      {/* Fix pages */}
      <Route path="/fix/bench-press-stuck" component={FixBenchPressStuck} />
      <Route path="/fix/bench-press-plateau" component={FixBenchPressPlateau} />
      <Route path="/fix/bench-press-lockout" component={FixBenchPressLockout} />
      <Route path="/fix/bench-press-off-chest" component={FixBenchPressOffChest} />
      <Route path="/fix/squat-stuck" component={FixSquatStuck} />
      <Route path="/fix/squat-plateau" component={FixSquatPlateau} />
      <Route path="/fix/squat-depth" component={FixSquatDepth} />
      <Route path="/fix/squat-knee-cave" component={FixSquatKneeCave} />
      <Route path="/fix/deadlift-stuck" component={FixDeadliftStuck} />
      <Route path="/fix/deadlift-plateau" component={FixDeadliftPlateau} />
      <Route path="/fix/deadlift-lower-back" component={FixDeadliftLowerBack} />
      <Route path="/fix/deadlift-off-floor" component={FixDeadliftOffFloor} />
      <Route path="/fix/weak-triceps-bench" component={FixWeakTricepsBench} />
      <Route path="/fix/weak-hamstrings-deadlift" component={FixWeakHamstringsDeadlift} />
      <Route path="/fix/weak-quads-squat" component={FixWeakQuadsSquat} />

      {/* Blog pages */}
      <Route path="/blog" component={BlogIndexPage} />
      <Route path="/blog/how-to-break-a-bench-press-plateau" component={BlogBenchPressPlateau} />
      <Route path="/blog/progressive-overload-guide" component={BlogProgressiveOverload} />
      <Route path="/blog/strength-training-for-beginners" component={BlogBeginners} />
      <Route path="/blog/how-much-protein-strength-athletes" component={BlogProtein} />
      <Route path="/blog/best-accessories-squat" component={BlogSquatAccessories} />
      <Route path="/blog/deadlift-form-guide" component={BlogDeadliftForm} />
      <Route path="/blog/squat-depth-guide" component={BlogSquatDepth} />
      <Route path="/blog/how-to-increase-deadlift" component={BlogIncreaseDeadlift} />
      <Route path="/blog/powerlifting-vs-bodybuilding" component={BlogPowerliftingVsBodybuilding} />
      {/* Founder posts live in the DB; static guides above win first, so this only catches new slugs. */}
      <Route path="/blog/:slug" component={BlogDynamicPostPage} />

      {/* Vs pages */}
      <Route path="/vs/personal-trainer" component={VsPersonalTrainer} />
      <Route path="/vs/stronglifts-5x5" component={VsStrongLifts} />
      <Route path="/vs/fitbod" component={VsFitbod} />
      <Route path="/vs/dr-muscle" component={VsDrMuscle} />
      <Route path="/vs/hevy" component={VsHevy} />
      <Route path="/vs/strong" component={VsStrong} />
      <Route path="/vs/myfitnesspal" component={VsMyFitnessPal} />
      <Route path="/vs/cal-ai" component={VsCalAi} />
      <Route path="/vs/juggernaut-ai" component={VsJuggernautAi} />
      <Route path="/vs/boostcamp" component={VsBoostcamp} />

      <Route component={NotFound} />
    </Switch>
    </>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <TooltipProvider>
            <Toaster />
            <SonnerToaster position="top-center" richColors />
            <Router />
            <FloatingCoachChat />
            <ConsentGate />
            <ConsentBanner />
          </TooltipProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;
/** The route table alone, for build-time prerendering (script/prerender-routes.tsx). */
export { Router as AppRoutes };
