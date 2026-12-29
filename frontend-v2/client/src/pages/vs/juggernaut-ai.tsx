import { VsPage, VsPageConfig } from "./VsPageTemplate";
import { AXIOM } from "./_axiomFacts";

const config: VsPageConfig = {
  slug: "juggernaut-ai",
  competitorName: "JuggernautAI",
  competitorSubtitle: "AI powerlifting programming",
  title: "Axiom vs JuggernautAI (2026): Price, Programming and Nutrition",
  metaDescription: "Axiom vs JuggernautAI compared. JuggernautAI is specialist powerlifting programming at $34.99/month; Axiom is an AI strength coach with nutrition and coach chat at $12.99/month.",
  updated: "2026-12-29",
  intro: "JuggernautAI is powerlifting programming from Juggernaut Training Systems: it adjusts every set to how you perform and can peak you for a meet. Axiom is a broader AI strength coach: programs, plateau diagnosis, nutrition and a coach to talk to, for less than half the price.",
  verdict: "Pick JuggernautAI if you compete in powerlifting and want meet peaking and attempt selection from a specialist. Pick Axiom if you want strong programming without competing, plus nutrition tracking and a coach you can ask, at $12.99 a month with the first month free.",
  facts: [
    { label: "Price", axiom: AXIOM.price, competitor: "$34.99/month (App Store). Yearly price not printed on its site; about $350/year per reviewers. Free trial for eligible new users." },
    { label: "Free plan", axiom: AXIOM.free, competitor: "No free plan." },
    { label: "Platforms", axiom: AXIOM.platforms, competitor: "iPhone, iPad and Android." },
    { label: "Program built for you", axiom: AXIOM.programming, competitor: "Yes: powerlifting and powerbuilding programs that adjust to every logged set, with readiness check-ins." },
    { label: "Meet preparation", axiom: "Not a dedicated feature.", competitor: "Yes: meet-date peaking and a Meet Day Advisor for attempts." },
    { label: "Nutrition tracking", axiom: AXIOM.nutrition, competitor: "Not described on its website or App Store listing." },
    { label: "AI coach chat", axiom: AXIOM.coach, competitor: "No in-app chat; a private community of lifters and coaches." },
    { label: "Plateau diagnosis", axiom: AXIOM.diagnosis, competitor: "Not described as a feature." },
  ],
  threeWay: {
    title: "Fitbod vs JuggernautAI vs Axiom",
    verdict: "Between Fitbod and JuggernautAI, pick JuggernautAI for powerlifting and meet prep, and Fitbod for varied, equipment-aware workouts at a lower price. Pick Axiom if a lift has stalled and you want to know why, or you want nutrition in the same app: neither Fitbod nor JuggernautAI tracks food.",
    columns: ["Axiom", "Fitbod", "JuggernautAI"],
    rows: [
      { label: "Best for", cells: ["Finding and fixing the weak point behind a stalled lift", "Varied workouts built around your equipment and recovery", "Competitive powerlifting and powerbuilding"] },
      { label: "Monthly price", cells: ["$12.99, first month free", "$15.99", "$34.99"] },
      { label: "Yearly price", cells: ["No yearly plan", "$95.99", "About $350, per reviewers"] },
      { label: "Free option", cells: ["Free plan: 2 lift diagnostics a day", "7-day trial, no free plan", "Free trial for eligible new users, no free plan"] },
      { label: "When you plateau", cells: ["Names the likely weak point and prescribes accessories", "Adjusts volume and exercise choice from recovery and history", "Adjusts sets, sessions and blocks from performance and readiness"] },
      { label: "Nutrition tracking", cells: ["Yes, in Pro", "No", "No food tracking described"] },
      { label: "Meet preparation", cells: ["No", "Not described as a feature", "Yes: peaking and attempt selection"] },
      { label: "Platforms", cells: ["iPhone; Android coming soon", "iPhone, Apple Watch, Mac, Android and Wear OS", "iPhone, iPad and Android"] },
    ],
  },
  rows: [
    { feature: "Builds your program", axiom: "yes", competitor: "yes" },
    { feature: "Adjusts to every logged set", axiom: "partial", competitor: "yes", note: "Axiom proposes changes from your logs for you to approve" },
    { feature: "Meet peaking and attempt selection", axiom: "no", competitor: "yes" },
    { feature: "Plateau / weak-point diagnosis", axiom: "yes", competitor: "no" },
    { feature: "Calorie and macro tracking", axiom: "yes", competitor: "no" },
    { feature: "AI coach chat", axiom: "yes", competitor: "no" },
    { feature: "Free plan", axiom: "yes", competitor: "no" },
    { feature: "Android", axiom: "no", competitor: "yes" },
  ],
  axiomPros: [
    "Less than half the monthly price, with the first month free",
    "Nutrition logging and targets in the same app",
    "A coach you can ask anything, any time",
    "Diagnoses the weak link behind a stalled lift",
  ],
  competitorPros: [
    "Built by Juggernaut Training Systems for competitive powerlifting",
    "Meet peaking and attempt selection",
    "Set-by-set adjustment and readiness check-ins",
    "300+ technique videos",
  ],
  whenToChooseAxiom: [
    "You want to get stronger without competing",
    "You want nutrition and training in one app",
    "You want a coach to explain changes and answer questions",
    "$35 a month is more than you want to spend",
  ],
  whenToChooseCompetitor: [
    "You compete in powerlifting and are peaking for a meet",
    "You want a specialist powerlifting program from JTS",
    "You're on Android",
  ],
  faq: [
    { q: "Is Fitbod or JuggernautAI better for breaking plateaus?", a: "For a competitive powerlifter, JuggernautAI: it keeps you on the main lifts and adjusts each set and block. Fitbod suits lifters who want variety and costs less. Neither describes a feature that names the weak point behind a stalled lift, which is what Axiom's diagnostic does." },
    { q: "Is JuggernautAI worth $35 a month?", a: "For competitive powerlifters who want meet peaking and set-by-set adjustment, many reviewers say yes. If you want to get stronger without competing, Axiom covers programming plus nutrition and a coach for $12.99 a month." },
    { q: "What is a cheaper alternative to JuggernautAI?", a: "Axiom Pro is $12.99 a month with the first month free. It builds and adapts strength programs, diagnoses stalled lifts and tracks nutrition. It doesn't offer meet-day attempt selection." },
    { q: "Does JuggernautAI track nutrition?", a: "Nutrition tracking isn't described on JuggernautAI's website or App Store listing. Axiom logs meals from a photo, text or barcode." },
  ],
  sources: [
    { label: "JuggernautAI website", url: "https://www.juggernautai.app/" },
    { label: "JuggernautAI pricing page", url: "https://www.juggernautai.app/pricing" },
    { label: "JuggernautAI App Store listing", url: "https://apps.apple.com/us/app/juggernautai/id1515756471" },
    { label: "JuggernautAI review: GarageGymReviews", url: "https://garagegymreviews.com/juggernautai-review" },
    { label: "Fitbod pricing: Fitbod help center", url: "https://help.fitbod.me/hc/en-us/articles/360004904714" },
    { label: "Fitbod App Store listing", url: "https://apps.apple.com/us/app/fitbod-gym-fitness-planner/id1041517543" },
    { label: "Axiom pricing", url: "https://axiomtraining.io/pricing" },
  ],
};

export default function Page() { return <VsPage config={config} />; }
