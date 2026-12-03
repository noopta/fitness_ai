import { VsPage, VsPageConfig } from "./VsPageTemplate";
import { AXIOM, UPDATED } from "./_axiomFacts";

const config: VsPageConfig = {
  slug: "juggernaut-ai",
  competitorName: "JuggernautAI",
  competitorSubtitle: "AI powerlifting programming",
  title: "Axiom vs JuggernautAI (2026): Price, Programming and Nutrition",
  metaDescription: "Axiom vs JuggernautAI compared. JuggernautAI is specialist powerlifting programming at $34.99/month; Axiom is an AI strength coach with nutrition and coach chat at $12.99/month.",
  updated: UPDATED,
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
    { q: "Is JuggernautAI worth $35 a month?", a: "For competitive powerlifters who want meet peaking and set-by-set adjustment, many reviewers say yes. If you want to get stronger without competing, Axiom covers programming plus nutrition and a coach for $12.99 a month." },
    { q: "What is a cheaper alternative to JuggernautAI?", a: "Axiom Pro is $12.99 a month with the first month free. It builds and adapts strength programs, diagnoses stalled lifts and tracks nutrition. It doesn't offer meet-day attempt selection." },
    { q: "Does JuggernautAI track nutrition?", a: "Nutrition tracking isn't described on JuggernautAI's website or App Store listing. Axiom logs meals from a photo, text or barcode." },
  ],
  sources: [
    { label: "JuggernautAI website", url: "https://www.juggernautai.app/" },
    { label: "JuggernautAI pricing page", url: "https://www.juggernautai.app/pricing" },
    { label: "JuggernautAI App Store listing", url: "https://apps.apple.com/us/app/juggernautai/id1515756471" },
    { label: "JuggernautAI review: GarageGymReviews", url: "https://garagegymreviews.com/juggernautai-review" },
    { label: "Axiom pricing", url: "https://axiomtraining.io/pricing" },
  ],
};

export default function Page() { return <VsPage config={config} />; }
