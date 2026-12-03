import { VsPage, VsPageConfig } from "./VsPageTemplate";
import { AXIOM, UPDATED } from "./_axiomFacts";

const config: VsPageConfig = {
  slug: "cal-ai",
  competitorName: "Cal AI",
  competitorSubtitle: "Photo calorie counter",
  title: "Axiom vs Cal AI (2026): Photo Calorie Tracking for People Who Lift",
  metaDescription: "Axiom vs Cal AI compared: both log meals from a photo. Cal AI is a calorie counter; Axiom also builds and adapts your strength program and coaches you. Prices, accuracy and features.",
  updated: UPDATED,
  intro: "Cal AI made photo calorie counting mainstream: snap a meal and it estimates calories and macros. Axiom logs meals from a photo, text or barcode too, and it's also a strength coach that writes and adapts your training.",
  verdict: "Pick Cal AI if all you want is the quickest photo calorie counter, on iPhone or Android. Pick Axiom if you also lift: the same photo logging, plus a training program that adapts as you log and a coach who sees both your meals and your workouts.",
  facts: [
    { label: "Price", axiom: AXIOM.price, competitor: "Not published on its website; App Store subscriptions from $2.99 to $29.99. A 3-day free trial." },
    { label: "Free plan", axiom: AXIOM.free, competitor: "A subscription is needed for scan results after the trial." },
    { label: "Platforms", axiom: AXIOM.platforms, competitor: "iOS, Android and Apple Watch." },
    { label: "Photo meal logging", axiom: "Yes, plus text and barcode.", competitor: "Yes, the core product (uses the depth sensor for portions), plus barcode and description." },
    { label: "Accuracy", axiom: "Estimates come with a calories and macros breakdown you can edit before saving.", competitor: "Cal AI's FAQ says it is \"about 80% accurate\"." },
    { label: "Training program", axiom: AXIOM.programming, competitor: "Not offered." },
    { label: "AI coach chat", axiom: AXIOM.coach, competitor: "Not offered." },
  ],
  rows: [
    { feature: "Photo meal logging", axiom: "yes", competitor: "yes" },
    { feature: "Barcode scanning", axiom: "yes", competitor: "yes" },
    { feature: "Calorie and macro targets", axiom: "yes", competitor: "yes" },
    { feature: "Builds a training program", axiom: "yes", competitor: "no" },
    { feature: "Workout logging", axiom: "yes", competitor: "partial", note: "Cal AI syncs steps and exercise from Apple Health / Google Fit" },
    { feature: "AI coach chat", axiom: "yes", competitor: "no" },
    { feature: "Android and Apple Watch", axiom: "no", competitor: "yes" },
  ],
  axiomPros: [
    "Photo, text and barcode logging plus a full training program",
    "Nutrition targets that follow your training and goal",
    "A coach you can ask about food and training together",
    "Published price: $12.99 a month, first month free",
  ],
  competitorPros: [
    "Very fast photo logging, its whole focus",
    "Uses the phone's depth sensor to estimate portions",
    "Android and Apple Watch support",
  ],
  whenToChooseAxiom: [
    "You train and want food and workouts in one app",
    "You want a program that adapts, not only a calorie number",
    "You want a coach to explain what to eat around training",
  ],
  whenToChooseCompetitor: [
    "You only want to count calories, as fast as possible",
    "You're on Android",
  ],
  faq: [
    { q: "How accurate is Cal AI?", a: "Cal AI's own FAQ says it is about 80% accurate. Photo estimates generally struggle with oils, sauces and mixed dishes, so check and edit portions on any photo logger, Axiom included." },
    { q: "Is there an app like Cal AI that also does workouts?", a: "Yes. Axiom logs meals from a photo like Cal AI and also builds your strength program, adjusts it from your logs and coaches you in chat." },
    { q: "How much does Cal AI cost?", a: "Cal AI doesn't publish prices on its website; it offers a 3-day free trial and sells subscriptions in the App Store between $2.99 and $29.99. Axiom Pro is $12.99 a month with the first month free." },
  ],
  sources: [
    { label: "Cal AI website", url: "https://www.calai.app/" },
    { label: "Cal AI FAQ (accuracy, platforms)", url: "https://www.calai.app/faq" },
    { label: "Cal AI App Store listing", url: "https://apps.apple.com/us/app/cal-ai-calorie-tracker/id6480417616" },
    { label: "Axiom pricing", url: "https://axiomtraining.io/pricing" },
  ],
};

export default function Page() { return <VsPage config={config} />; }
