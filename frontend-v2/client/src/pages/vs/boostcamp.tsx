import { VsPage, VsPageConfig } from "./VsPageTemplate";
import { AXIOM, UPDATED } from "./_axiomFacts";

const config: VsPageConfig = {
  slug: "boostcamp",
  competitorName: "Boostcamp",
  competitorSubtitle: "Program library and tracker",
  title: "Axiom vs Boostcamp (2026): Coach-Written Programs or an AI Coach?",
  metaDescription: "Axiom vs Boostcamp compared on price, programs, progression, nutrition and coaching. Boostcamp hosts proven coach-written programs for free; Axiom writes a program for you, adapts it and tracks food.",
  updated: UPDATED,
  intro: "Boostcamp is a library of proven, coach-written programs (5/3/1, GZCLP, nSuns and many more) with a free tracker to run them. Axiom writes a program around you, changes it from your logs, and tracks your nutrition in the same app.",
  verdict: "Pick Boostcamp if you want to run a well-known program for free and are happy to choose it yourself. Pick Axiom if you want the program built and adjusted for your goal, schedule, equipment and injuries, with a coach to ask and calories and macros tracked alongside.",
  facts: [
    { label: "Price", axiom: AXIOM.price, competitor: "Free; Pro $14.99/month or $59.99/year (7-day trial on yearly)." },
    { label: "Free plan", axiom: AXIOM.free, competitor: "Programs, tracking and core tools free (RPE, rest timers, exercise swaps, supersets, PR boards)." },
    { label: "Platforms", axiom: AXIOM.platforms, competitor: "iPhone and Android." },
    { label: "Program built for you", axiom: AXIOM.programming, competitor: "A library of coach-written programs you choose from; personalized programs and auto progression on Pro." },
    { label: "Workout logging", axiom: AXIOM.logging, competitor: "Yes, the core product." },
    { label: "Nutrition tracking", axiom: AXIOM.nutrition, competitor: "Not listed among its features." },
    { label: "AI coach chat", axiom: AXIOM.coach, competitor: "Not listed among its features." },
    { label: "Plateau diagnosis", axiom: AXIOM.diagnosis, competitor: "Strength score, balance and muscle views on Pro; no lift-specific diagnosis listed." },
  ],
  rows: [
    { feature: "Proven coach-written programs", axiom: "partial", competitor: "yes", note: "Axiom writes a program for you instead" },
    { feature: "Program built around your schedule and injuries", axiom: "yes", competitor: "partial", note: "Boostcamp: personalized programs on Pro" },
    { feature: "Adjusts weights from your logs", axiom: "yes", competitor: "partial", note: "Boostcamp: auto progression on Pro" },
    { feature: "Free workout logging", axiom: "yes", competitor: "yes" },
    { feature: "Calorie and macro tracking", axiom: "yes", competitor: "no" },
    { feature: "AI coach chat", axiom: "yes", competitor: "no" },
    { feature: "Plateau / weak-point diagnosis", axiom: "yes", competitor: "partial" },
    { feature: "Android", axiom: "no", competitor: "yes", note: "Axiom: coming soon" },
  ],
  axiomPros: [
    "A program written for your goal, schedule, equipment and injuries",
    "Proposes progressions and deloads from your logs; you approve each one",
    "Nutrition logging from a photo, text or barcode in the same app",
    "A coach to ask, and a diagnosis when a lift stalls",
  ],
  competitorPros: [
    "A large free library of proven programs from known coaches",
    "Generous free tracker",
    "Cheap yearly Pro plan",
    "iPhone and Android",
  ],
  whenToChooseAxiom: [
    "You don't know which program to pick, or none fits your schedule",
    "You train around an injury or limited equipment",
    "You want training and nutrition in one app",
  ],
  whenToChooseCompetitor: [
    "You want to run a specific well-known program (5/3/1, GZCLP, nSuns)",
    "You want everything free",
    "You're on Android",
  ],
  faq: [
    { q: "Is Boostcamp free?", a: "Mostly. Boostcamp's programs, tracking and core tools are free; Pro ($14.99 a month or $59.99 a year) adds advanced analytics, auto progression, personalized and exclusive programs." },
    { q: "Does Boostcamp have AI?", a: "Boostcamp is built around coach-written programs and lists personalized programs and auto progression on Pro; it doesn't list an AI coach you can chat with. Axiom's AI coach writes and adapts your program and answers questions." },
    { q: "Does Boostcamp track calories?", a: "Nutrition tracking isn't among Boostcamp's listed features. Axiom tracks calories and macros, logged from a photo, text or barcode." },
  ],
  sources: [
    { label: "Boostcamp Pro pricing", url: "https://www.boostcamp.app/pro" },
    { label: "Is Boostcamp free? (Boostcamp)", url: "https://www.boostcamp.app/is-boostcamp-free" },
    { label: "Boostcamp features", url: "https://www.boostcamp.app/features" },
    { label: "Boostcamp App Store listing", url: "https://apps.apple.com/us/app/boostcamp-gym-workout-fitness/id1529354455" },
    { label: "Axiom pricing", url: "https://axiomtraining.io/pricing" },
  ],
};

export default function Page() { return <VsPage config={config} />; }
