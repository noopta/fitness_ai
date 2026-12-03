import { VsPage, VsPageConfig } from "./VsPageTemplate";
import { AXIOM, UPDATED } from "./_axiomFacts";

const config: VsPageConfig = {
  slug: "myfitnesspal",
  competitorName: "MyFitnessPal",
  competitorSubtitle: "Calorie counter",
  title: "Axiom vs MyFitnessPal (2026): Calorie Tracking for Lifters",
  metaDescription: "Axiom vs MyFitnessPal for people who lift: price, photo and barcode logging, AI coaching and training programs compared. MyFitnessPal tracks food; Axiom tracks food and runs your training.",
  updated: UPDATED,
  intro: "MyFitnessPal is the biggest calorie counter, with a huge food database and a nutrition-only AI coach on its paid plans. Axiom is a strength coach that also tracks your food, so your calories, macros and training sit in one app.",
  verdict: "Pick MyFitnessPal if food tracking is all you need and you value its database, recipes and meal planner. Pick Axiom if you lift: it logs meals from a photo, text or barcode and also writes and adapts your training program, at $12.99 a month with the first month free.",
  facts: [
    { label: "Price", axiom: AXIOM.price, competitor: "Free with ads; Premium $79.99/year ($19.99/month in the App Store); Premium+ $99.99/year or $24.99/month." },
    { label: "Free plan", axiom: AXIOM.free, competitor: "Basic food logging with ads. Barcode scan and photo meal scan are Premium features." },
    { label: "Platforms", axiom: AXIOM.platforms, competitor: "iPhone, iPad, Apple Watch, Android and web." },
    { label: "Food logging", axiom: AXIOM.nutrition, competitor: "Yes, the core product: large database; barcode, photo meal scan and voice logging on Premium." },
    { label: "AI coach", axiom: AXIOM.coach, competitor: "AI Coach (Premium, launched June 2026), focused on nutrition." },
    { label: "Training program", axiom: AXIOM.programming, competitor: "No program generation; basic workout and step logging." },
    { label: "Plateau diagnosis", axiom: AXIOM.diagnosis, competitor: "Not offered." },
  ],
  rows: [
    { feature: "Calorie and macro tracking", axiom: "yes", competitor: "yes" },
    { feature: "Photo meal logging", axiom: "yes", competitor: "yes", note: "MyFitnessPal: Premium only" },
    { feature: "Barcode scanning", axiom: "yes", competitor: "yes", note: "MyFitnessPal: Premium only since 2022" },
    { feature: "AI coach chat", axiom: "yes", competitor: "partial", note: "MyFitnessPal's coach covers nutrition" },
    { feature: "Builds a training program", axiom: "yes", competitor: "no" },
    { feature: "Adjusts training from your logs", axiom: "yes", competitor: "no" },
    { feature: "Meal planner and recipe library", axiom: "partial", competitor: "yes" },
    { feature: "Apple Watch, Android, web", axiom: "no", competitor: "yes" },
  ],
  axiomPros: [
    "Training and nutrition in one app, with targets that follow your training",
    "Photo, text and barcode logging on one plan",
    "A coach that sees your workouts and your meals",
    "Programs that adapt as you log",
  ],
  competitorPros: [
    "The largest food database and community",
    "Meal planner and 1,500+ recipes on Premium+",
    "Every platform, including web and Apple Watch",
    "Free logging if you don't need scanning",
  ],
  whenToChooseAxiom: [
    "You lift and want food tracking that knows your training",
    "You want one subscription instead of a tracker plus a calorie app",
    "You want photo and barcode logging without paying $79.99+ a year",
  ],
  whenToChooseCompetitor: [
    "You only track food and don't need a training program",
    "You want a meal planner and recipes",
    "You're on Android or log on the web",
  ],
  faq: [
    { q: "Is barcode scanning free on MyFitnessPal?", a: "No. MyFitnessPal moved barcode scanning to Premium in 2022, and photo meal scan is also a Premium feature. On Axiom, photo, text and barcode logging are part of Pro, with a limited daily allowance on the free plan." },
    { q: "Is there an app like MyFitnessPal for weightlifting?", a: "Yes. Axiom tracks calories and macros like MyFitnessPal, and also builds your strength program, adjusts it from your logs and answers questions as a 24/7 coach." },
    { q: "Does MyFitnessPal have an AI coach?", a: "Yes, since June 2026, for Premium and Premium+ users in some countries. It focuses on nutrition. Axiom's coach covers training and nutrition together." },
  ],
  sources: [
    { label: "MyFitnessPal Premium and Premium+ pricing and features", url: "https://www.myfitnesspal.com/premium-plus" },
    { label: "MyFitnessPal App Store listing", url: "https://apps.apple.com/us/app/myfitnesspal-calorie-counter/id341232718" },
    { label: "MyFitnessPal AI Coach: MyFitnessPal support", url: "https://support.myfitnesspal.com/hc/en-us/articles/45212266254221" },
    { label: "MyFitnessPal moves barcode scanning to Premium (2022)", url: "https://news.slashdot.org/story/22/08/25/1955238/myfitnesspal-paywalls-barcode-scanner-that-made-counting-calories-easy" },
    { label: "Axiom pricing", url: "https://axiomtraining.io/pricing" },
  ],
};

export default function Page() { return <VsPage config={config} />; }
