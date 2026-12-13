import { VsPage, VsPageConfig } from "./VsPageTemplate";
import { AXIOM, UPDATED } from "./_axiomFacts";

const config: VsPageConfig = {
  slug: "strong",
  competitorName: "Strong",
  competitorSubtitle: "Workout logger",
  title: "Axiom vs Strong (2026): Which Lifting App Should You Use?",
  metaDescription: "Axiom vs Strong compared on price, programming, nutrition and coaching. Strong is a minimalist logbook for lifters with a program; Axiom builds and adapts the program and tracks food too.",
  updated: UPDATED,
  intro: "Strong replaces a paper training log: fast, minimal, and built for lifters who already know what they're doing. Axiom writes the program for you, adjusts it from your logs, and tracks your nutrition alongside it.",
  verdict: "Pick Strong if you have a program and want the simplest logbook, with Apple Watch and Android. Pick Axiom if you want an AI coach to plan your training, propose when to add weight, explain a stalled lift and track calories and macros in the same place.",
  facts: [
    { label: "Price", axiom: AXIOM.price, competitor: "Free; PRO $4.99/month, $29.99/year or $99.99 lifetime (App Store listing, Dec 2026)." },
    { label: "Free plan", axiom: AXIOM.free, competitor: "Unlimited workouts, up to 3 custom routines." },
    { label: "Platforms", axiom: AXIOM.platforms, competitor: "iPhone, Android and Apple Watch." },
    { label: "Program built for you", axiom: AXIOM.programming, competitor: "No. Strong describes no AI or program generation; you enter your own routines." },
    { label: "Workout logging", axiom: AXIOM.logging, competitor: "Yes, the core product: supersets, RPE, warm-up calculator, charts, CSV export." },
    { label: "Nutrition tracking", axiom: AXIOM.nutrition, competitor: "Not offered." },
    { label: "AI coach chat", axiom: AXIOM.coach, competitor: "Not offered." },
    { label: "Plateau diagnosis", axiom: AXIOM.diagnosis, competitor: "Not offered." },
  ],
  rows: [
    { feature: "Builds your program", axiom: "yes", competitor: "no" },
    { feature: "Adjusts weights from your logs", axiom: "yes", competitor: "no" },
    { feature: "Workout logging", axiom: "yes", competitor: "yes" },
    { feature: "Calorie and macro tracking", axiom: "yes", competitor: "no" },
    { feature: "AI coach chat", axiom: "yes", competitor: "no" },
    { feature: "Plateau / weak-point diagnosis", axiom: "yes", competitor: "no" },
    { feature: "Apple Watch app", axiom: "no", competitor: "yes" },
    { feature: "Android", axiom: "no", competitor: "yes", note: "Axiom: coming soon" },
  ],
  axiomPros: [
    "Plans your training instead of only recording it",
    "Proposes progressions and deloads from your logs, and you approve them",
    "Nutrition logging from a photo, text or barcode in the same app",
    "An AI coach to ask, and a diagnosis when a lift stalls",
  ],
  competitorPros: [
    "Minimal, fast logbook with years of polish",
    "Cheap PRO plan and a one-time lifetime option",
    "Apple Watch and Android apps",
    "CSV export and Apple Health integration",
  ],
  whenToChooseAxiom: [
    "You want someone (or something) to write and adjust your program",
    "You want food and training tracked together",
    "You're stuck on a lift and want to know what to change",
  ],
  whenToChooseCompetitor: [
    "You follow your own program and only need a logbook",
    "You want a one-time payment",
    "You log from an Apple Watch or use Android",
  ],
  faq: [
    { q: "Does Strong have AI?", a: "No. Strong's website and App Store listing describe a workout logger with no AI or program generation. Axiom's AI coach builds and adapts your program." },
    { q: "Does Strong track calories?", a: "No. Axiom tracks calories and macros, logged from a photo, text or barcode." },
    { q: "Is Strong cheaper than Axiom?", a: "Yes. Strong PRO is $4.99 a month or $29.99 a year, with a lifetime option. Axiom Pro is $12.99 a month with the first month free, and includes programming, coaching and nutrition." },
  ],
  sources: [
    { label: "Strong pricing, free plan and platforms: App Store listing", url: "https://apps.apple.com/us/app/strong-workout-tracker-gym-log/id464254577" },
    { label: "Strong features: strong.app", url: "https://www.strong.app/" },
    { label: "Axiom pricing", url: "https://axiomtraining.io/pricing" },
  ],
};

export default function Page() { return <VsPage config={config} />; }
