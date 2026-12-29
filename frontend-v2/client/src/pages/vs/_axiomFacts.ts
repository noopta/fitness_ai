// Axiom's side of every comparison page, in one place so the pages never disagree.
// Keep in step with src/content/app-pages/pricing.md and public/llms.txt.
export const AXIOM = {
  price: "Free; Pro $12.99/month, first month free for new subscribers. No annual plan.",
  free: "Free to download, no card: 2 lift diagnostics a day. Programs, the AI coach and photo meal logging are Pro (first month free).",
  platforms: "iPhone. Android coming soon. Syncs Apple Health (Apple Watch data); Fitbit in limited beta; no Apple Watch app yet.",
  programming: "Yes. The AI coach builds a program from your goal, schedule, equipment, history and injuries, and adapts it as you log. You approve every change.",
  logging: "Yes: guided sessions, log-as-you-go, past workouts, swap or skip an exercise.",
  nutrition: "Yes: log meals from a photo, text or barcode; calories and macros against goal-based targets (Pro).",
  coach: "Yes: 24/7 AI coach chat with your program, logs and meals in context (Pro).",
  diagnosis: "Yes: finds the weak link behind a stalled lift on 9 lifts and prescribes accessories.",
} as const;
export const UPDATED = "2026-12-01";
