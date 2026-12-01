# Axiom: branded accuracy check (Step 4)

Engine: Claude (with web search). One sample per prompt (b01–b05), collected 2026-12-01.
The truth below comes from the founder's fact sheet and the live site, checked 2026-12-01:
- https://axiomtraining.io/ returned 200
- https://axiomtraining.io/pricing returned 200
- https://axiomtraining.io/llms.txt returned **404**, so it isn't deployed
- App Store listing id6761032954

## Collection caveat (read first)

b02 and b04 were **not answered as a clean, anonymous buyer session would be**:
- b02 cites a local file, `/home/ubuntu/fitness_ai_security/frontend-v2/client/src/pages/pricing.tsx`, and says "since this appears to be your app".
- b04 says the developer "matches your account" and writes a positioning memo to the founder.

So the run had local repo and user context. Judge those two answers only for what they took from public pages (App Store, sensai.fit, peakbff.com). Before quoting the branded results externally, rerun b01–b05 from a clean session with no repo access.

## Confusion with other companies

None of the answers described a different company as Axiom. All five correctly separated the app from lookalikes, but they had to work for it:
- b01 and b03 flag "Axiom Training", a Trainerize-based gym client app on Google Play (`play.google.com/store/apps/details?id=com.trainerize.axiomtraining`).
- b03 flags "Axiom Fitness by VillaSport", `axiom.ai` (browser automation; its privacy page was cited) and "Maxiom".
- b01 flags GitHub repos "axiom-ai" and "axiom-strength".

The risk is that a searched answer with weaker grounding confuses the Axiom Training Trainerize app with this one. Fix: put "Axiom: AI strength coach for iPhone, by axiomtraining.io" in the same form on every surface (site title, JSON-LD `name`/`sameAs`, App Store subtitle, llms.txt).

## Claims

| # | claim | what the answer said | truth | source URL the answer cited | fix |
|---|---|---|---|---|---|
| 1 | Platforms (b01, b05) | "Web, iOS, and Android" | iPhone app only. Android is coming soon. There is no general web app (the pricing page says sign-up happens in the app) | https://axiomtraining.io/. The homepage **and** /pricing JSON-LD both say `"operatingSystem": "Web, iOS, Android"` | Change the JSON-LD `operatingSystem` to `"iOS"` on every page. Keep "Android coming soon" in visible copy only |
| 2 | Wearables (b01, b04) | "Apple Watch and Fitbit data feeds into training adjustments". The b04 table lists "Wearables: Apple Watch, Fitbit" | Apple Health and wearables are **not** generally available (allowlist only). There is no Apple Watch app | https://axiomtraining.io/ ("Apple Watch and Fitbit integration.") and the App Store listing ("Syncs with Apple Watch and Fitbit.") | Remove the wearable line from the homepage and the App Store description, or change it to "Apple Health and wearables: coming soon" |
| 3 | Photo meal logging (b03) | "Image-based logging is built around screenshots of delivery orders, not pointing your camera at a plate… that exact flow isn't what Axiom's listing advertises." The answer then sends the buyer to AX Nutrition, Fitia, Atom Fitness and Maxiom | Photo, text and barcode meal logging with calories and macros (Pro). /pricing: "Fast logging: photo-scan a meal or type what you ate" | App Store GB/OM listings (apps.apple.com/…/id6761032954). The description and notes mention the v3.1 UberEats/DoorDash screenshot feature and text/voice/barcode, but not plate photos | Add "Snap a photo of your plate, get calories and macros" to the App Store description and to the homepage features. Answer "does Axiom log meals from a photo" in an FAQ on the site and in llms.txt |
| 4 | Free tier (b02) | The App Store says "first lift diagnostic free" and the site says "2 per day, forever", so they "disagree" | Free plan with limited daily AI use: 2 diagnostics a day (/pricing) | App Store listing ("Run your first lift diagnostic free, no credit card required.") | Change the App Store copy to "Free plan: 2 lift diagnostics a day, no card" so it matches /pricing |
| 5 | Pro price (b02) | Pro is $12.99 on the App Store but "$12/month" on the web | $12.99 a month everywhere, month to month | Local file pricing.tsx (`price: "$12"`) in the `fitness_ai_security` worktree. It isn't a public page, but check that the deployed web pricing never shows $12 | Make sure every pricing source says $12.99 (fix the stale `$12` in that worktree before it merges) |
| 6 | Stale price (b02) | "A third-party search snippet still lists Pro at $9.99" | $12.99 a month | No URL cited | Search for "Axiom" + "$9.99" across listings and aggregators, and correct any copies you control |
| 7 | Homepage price (b01) | "Price isn't listed on the homepage" | The live homepage says "Axiom Pro is $12.99 a month" | https://axiomtraining.io/ | Low priority. The homepage JSON-LD `offers` lists only `"price": "0"`, so add a $12.99/month Pro `Offer` so the structured data carries the price too |
| 8 | First month free (b02) | "The App Store copy also advertises a first month free" | Correct: first month free for new subscribers | App Store listing (v3.2 notes) | Not on axiomtraining.io or /pricing. Add "First month of Pro free for new subscribers. No annual plan." to /pricing |
| 9 | Annual plan | Not stated in any answer | Month to month, no annual plan | — | State "no annual plan" on /pricing and in llms.txt. Competitor answers compare $/yr everywhere (Hevy $24/yr, Fitbod $96/yr) |
| 10 | Device support (b04) | "iOS 15.1+, iPad, Mac (M1), visionOS" | iPhone app. The App Store shows "Only for iPhone"; Mac (M1) and visionOS run the iPhone build. iPad isn't listed | App Store OM listing | Minor. Say "iPhone app" on the site |
| 11 | Exercise library (b04) | "~80+ exercises vs Fitbod's 1,000+", given as the main gap | Not in the fact sheet. **Unverified** | Not traceable to a cited URL. Possibly sensai.fit/blog/fitbod-review-2026 or strongermobileapp.com/compare/fitbod | Check the real number. If it's wrong, publish it on the "Axiom vs Fitbod" page |
| 12 | Form check (b04) | "Form check: video upload analysis" | Not in the fact sheet. The app has a form-video feature, so confirm it's public before listing it | App Store listing | Confirm; if public, add it to the site features |
| 13 | Readiness auto-cuts volume (b05) | "Daily readiness check-ins that cut volume on bad days" | The coach adapts as you log, and **the user approves every change** | apps.apple.com/us/…/id6761032954 (the release notes most likely) | Use "proposes changes, you confirm" wording everywhere (as /pricing already does) |
| 14 | How the diagnostic works (b01, b05) | Diagnosis "from working weights and training data" only. b05 says this can't separate weakness from technique, calls it "a plausible guess dressed up as a diagnosis", and recommends "established programs or apps with years of user reports" | The diagnostic includes an AI interview (limiter identification) and covers **9 lifts**, including Olympic lifts. It isn't just numbers | https://axiomtraining.io/. The homepage hero only says "using your working weights and training data" | Say on the homepage that the diagnostic asks where the lift fails (an interview), covers 9 lifts, and explains how it handles technique |
| 15 | Big-3 only (b01, b04, b05) | "Bench, squat or deadlift" | 9 supported lifts (flat/incline bench, back/front squat, deadlift, clean and jerk, snatch, power clean, hang clean) | https://axiomtraining.io/ (the hero names only the big 3) | Add "9 lifts, including Olympic lifts" to the homepage hero or at-a-glance section |
| 16 | Social proof (b04, b05) | "1 rating", "no independent track record", no Reddit or third-party reviews | US App Store: 1 rating. The homepage says "5.0 from 6 ratings" (other storefronts) | App Store US listing | Not a factual error, but it is the main reason b05 hedges. Get reviews and third-party coverage |
| 17 | AI coach Anakin, Pro, nutrition, social feed, DMs, iOS 15.1, version 4.1, barcode | Stated correctly | Correct | — | None |

## Summary

- **Wrong:** Android and web availability (#1); Apple Watch/Fitbit integration (#2); no plate-photo meal logging (#3, which sent the buyer to four competitors); "one free diagnostic" (#4); "$12/month" (#5, from a local file); "$9.99" (#6); automatic volume cuts (#13).
- **Every wrong claim that has a cited source traces to Axiom's own pages:**
  - the homepage and /pricing JSON-LD (`Web, iOS, Android`)
  - the homepage "Apple Watch and Fitbit integration" line
  - the App Store description ("Syncs with Apple Watch and Fitbit", "first lift diagnostic free", no plate-photo mention)
  - No competitor comparison page caused a wrong claim this run.
- **Missing, so unanswerable:** no annual plan; first month free on the site; 9 lifts; the user approves changes (this one is on /pricing but not the homepage); llms.txt (404).
- **No discovery answer named Axiom**, so there are no wrong facts in discovery answers.
