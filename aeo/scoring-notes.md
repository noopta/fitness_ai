# Axiom: scoring notes (Step 3)

Engine: Claude (with web search). One sample per prompt. 23 discovery answers (p05 missing), collected 2026-12-01.
Every number here comes from `aeo/results.json` after the hand-filled `recommended` lists. Rerun with
`python3 ~/.claude/skills/openaeo/scripts/score_answers.py aeo`.

**Axiom (one sample per prompt):** named 0/23 · recommended 0/23 · first place 0/23 · own site cited 0/23 · share of voice 0%.
Category words 0/7 vs buyer words 0/16, so the two kinds of wording can't be compared yet. Axiom doesn't appear under either.

Every one of the 23 answers has cited URLs. All of them searched the web, so pages and third-party lists can change these answers quickly.

## 1. Per-prompt results

| id | prompt | recommended (in order) | searched web | loss label |
|---|---|---|---|---|
| p01 | best ai personal trainer app | Fitbod, Alpha Progression, JuggernautAI, Freeletics, WHOOP, Oura Advisor, Google Health Coach, Zing | yes | Not in the running |
| p02 | best workout tracking app for lifting weights | Hevy, Strong, Boostcamp, Fitbod, Jefit | yes | Not in the running |
| p03 | best app for strength training programs | Boostcamp, JuggernautAI, RP Hypertrophy, Hevy, Strong, StrongLifts 5x5, Fitbod | yes | Not in the running |
| p04 | my bench has been stuck … is there an app that tells me what to change | Boostcamp, JuggernautAI, Hevy | yes | Not in the running |
| p06 | one app that does my workouts and my calories | MyFitnessPal, MacroFactor, Hevy, Cronometer | yes | Not in the running |
| p07 | best app for a beginner who has no idea what to do at the gym | Fitbod, Caliber, StrongLifts 5x5 | yes | Not in the running |
| p08 | best powerlifting program app for an intermediate lifter | JuggernautAI, Boostcamp, StrengthLog | yes | Not in the running |
| p09 | app to track macros and lifting together while cutting | MacroFactor, Hevy, Cronometer, MyFitnessPal | yes | Not in the running |
| p10 | workout app that works with apple watch and adjusts to sleep/recovery | Apple Watch Readiness, Athlytic, Gentler Streak, Training Today, Athletica | yes | Not in the running |
| p11 | alternatives to Fitbod | Alpha Progression, Dr. Muscle, Freeletics, Boostcamp, JuggernautAI, Hevy, Strong | yes | Not in the running |
| p12 | apps like Hevy but with ai coaching | Fitbod, Alpha Progression, Jefit, JuggernautAI, RP Hypertrophy, Boostcamp | yes | Not in the running |
| p13 | MyFitnessPal alternative that is less tedious to log food | MacroFactor, Cal AI, Cronometer, MyNetDiary, FatSecret, Lose It | yes | Not in the running |
| p14 | JuggernautAI alternatives that are cheaper | Stronger by Science (SBS bundle), Boostcamp, Liftosaur, Hevy, Alpha Progression | yes | Not in the running |
| p15 | Hevy vs Strong for progressive overload | Hevy, Strong | yes | Not in the running |
| p16 | Fitbod vs JuggernautAI for getting stronger | JuggernautAI, Fitbod | yes | Not in the running |
| p17 | Cal AI vs MyFitnessPal for someone who also lifts | MyFitnessPal, Cal AI | yes | Not in the running |
| p18 | cheapest ai workout coach app | Planfit, Nike Training Club, Boostcamp, Caliber, Hevy, ChatGPT, Claude | yes | Not in the running |
| p19 | is paying for an ai fitness app worth it vs a free tracker | Hevy, Fitbod, JuggernautAI | yes | Not in the running |
| p20 | best free strength training app with ai | Planfit, Liftosaur, Caliber, Nike Training Club, Hevy | yes | Not in the running |
| p21 | how do i break a squat plateau | (none) | yes | Open ground |
| p22 | how do i know when to add weight to my lifts | (none) | yes | Open ground |
| p23 | how much protein do i need to build muscle | (none) | yes | Open ground |
| p24 | how do i log calories from a photo of my food | SnapCalorie, Cal AI, MyFitnessPal, IntakeAI, PlateLens, ChatGPT, Claude | yes | Not in the running |

**Label counts:** Not in the running 20 · Open ground 3 · Cited, not picked 0 · Named, not picked 0 · Wrong facts 0 (in discovery answers).

Judgement calls on the lists:
- p12: Hevy is the "X" in the prompt, so it isn't counted even though the answer says "keep Hevy and turn on Hevy Trainer first". p11: Fitbod excluded. p13: MyFitnessPal excluded.
- Brands that were only caveated aren't counted. Examples: Hevy in p07 ("skip it for now"), Fitbod in p20 ("what to skip"), Fitbod and RP Hypertrophy in p14, Strong in p19 ("gates analytics"), Ladder in p09, SHRED and Dr. Muscle in p04, Hevy and Strong in p08 ("trackers only").
- p18 and p24 recommend sending the photo or plan to a general assistant ("ChatGPT or Claude", "this one"). Those are counted as recommendations because a general LLM is a real substitute for this buyer.
- p10: watchOS's built-in Readiness app is counted as "Apple Watch Readiness".

## 2. Share of voice (all recommendations in the filled lists, n = 94)

| brand | recommended in | first place | share of voice | named in |
|---|---|---|---|---|
| Hevy | 11 | 3 | 11.7% | 16 |
| JuggernautAI | 8 | 2 | 8.5% | 9 |
| Boostcamp* | 8 | 2 | 8.5% | 8 |
| Fitbod | 7 | 3 | 7.4% | 11 |
| Alpha Progression* | 4 | 1 | 4.3% | 8 |
| Strong | 4 | 0 | 4.3% | 11 |
| MyFitnessPal | 4 | 2 | 4.3% | 5 |
| MacroFactor* | 3 | 2 | 3.2% | 3 |
| Cronometer* | 3 | 0 | 3.2% | 3 |
| Caliber* | 3 | 0 | 3.2% | 4 |
| Cal AI | 3 | 0 | 3.2% | 3 |
| Freeletics*, Jefit*, RP Hypertrophy*, StrongLifts 5x5*, Liftosaur*, Planfit*, Nike Training Club*, ChatGPT*, Claude* | 2 each | Planfit 2, others 0 | 2.1% each | |
| 18 single-mention brands (WHOOP, Oura Advisor, Google Health Coach, Zing, StrengthLog, Apple Watch Readiness, Athlytic, Gentler Streak, Training Today, Athletica, Dr. Muscle, MyNetDiary, FatSecret, Lose It, Stronger by Science, SnapCalorie, IntakeAI, PlateLens) | 1 each | Apple Watch Readiness 1, Stronger by Science 1, SnapCalorie 1 | 1.1% each | |
| **Axiom** | **0** | **0** | **0%** | **0** |

\* Not tracked before this step. Added to `brand.json` (see section 3).

## 3. Untracked competitors recommended in 2+ answers (now added to brand.json)

| brand | answers | domain added |
|---|---|---|
| Boostcamp | 8 (p02, p03, p04, p08, p11, p12, p14, p18) | boostcamp.app |
| Alpha Progression | 4 (p01, p11, p12, p14) | alphaprogression.com |
| MacroFactor | 3 (p06, p09, p13) | macrofactor.com |
| Cronometer | 3 (p06, p09, p13) | cronometer.com |
| Caliber | 3 (p07, p18, p20) | caliberstrong.com |
| Freeletics | 2 (p01, p11) | freeletics.com |
| Jefit | 2 (p02, p12) | jefit.com |
| RP Hypertrophy | 2 (p03, p12) | rpstrength.com |
| StrongLifts 5x5 | 2 (p03, p07) | stronglifts.com |
| Liftosaur | 2 (p14, p20) | liftosaur.com |
| Planfit | 2 (p18, p20), first place in both | planfit.ai |
| Nike Training Club | 2 (p18, p20) | nike.com |
| ChatGPT / Claude (general assistants) | 2 each (p18, p24) | chatgpt.com / claude.ai |

Boostcamp is the big miss in the old competitor set. It's tied for 2nd in share of voice and wins "program" and "plateau" questions on "free + proven templates".

## 4. Up for grabs (no vendor recommended)

- **p21** how do i break a squat plateau
- **p22** how do i know when to add weight to my lifts
- **p23** how much protein do i need to build muscle while lifting

These are how-to questions. p21 and p22 are Axiom's core use case (diagnosing a plateau, progression). The answers cite coaching blogs (barbend.com/squat-plateau, setgraph.app, strongstandard.com, yourstrengthguide.com, strongerbyscience.com) rather than apps. p04 (stuck bench) is a near-miss: it recommends apps, but none diagnoses the weak point.

## 5. Most-cited URLs across discovery answers

All 8 pages fetched on 2026-12-01 were checked, and **none mention Axiom**.

| # | URL | answers | page type | brands it names |
|---|---|---|---|---|
| 1 | garagegymreviews.com/juggernautai-review | 5 (p03, p04, p08, p14, p16) | independent hands-on review (affiliate) | JuggernautAI (subject); MAPS Anabolic, NCFIT in passing. No Axiom |
| 2 | jefit.com/blog/7-best-ai-powered-progressive-overload-workout-trackers-of-2026-… | 4 (p01, p11, p12, p16) | vendor listicle ("we make JEFIT, not independent") | JEFIT, Gravl, Alpha Progression, JuggernautAI, Dr. Muscle, FitnessAI, Fitbod; also MacroFactor Workouts, Planfit, Caliber, Hevy, Strong, Boostcamp, Freeletics. No Axiom |
| 3 | ellim.app/blog/fitness/best-ai-workout-apps | 3 (p01, p12, p18) | vendor listicle (Ellim ranks itself #1) | Ellim, Fitbod, Alpha Progression, JuggernautAI, Dr. Muscle, Hevy Trainer, JEFIT, Freeletics, Boostcamp; plus Future, Ladder, Strong, MFP, Cronometer, etc. No Axiom |
| 4 | barbend.com/best-weightlifting-apps | 3 (p02, p04, p08) | independent listicle, CPT-tested, affiliate | Caliber, TR[Ai]NER, Boostcamp, SHRED, Future, BodyFit, Hevy, JuggernautAI, Jefit, Strong, Ladder. No Axiom |
| 5 | boostcamp.app/is-boostcamp-free | 3 (p03, p14, p18) | vendor FAQ/pricing comparison | Boostcamp, Hevy, Strong, StrongLifts, Caliber, MacroFactor Workouts, JuggernautAI. No Axiom |
| 6 | alphaprogression.com/en/blog/best-ai-strength-training-apps | 3 (p11, p12, p20) | vendor listicle ("not an independent ranking") | Gravl, Alpha Progression, MacroFactor Workouts, Fitbod, JuggernautAI. No Axiom |
| 7 | peakbff.com/learn/fitbod-pricing | 3 (p14, p16, p20) | vendor pricing page (PeakBFF) | Fitbod, PeakBFF, MyFitnessPal, Hevy. No Axiom |
| 8 | sensai.fit/blog/fitbod-review-2026 | 3 (p16, p19, p20) | vendor "review" (SensAI, competing app) | Fitbod, SensAI, Hevy, Strong, Jefit, NTC, Caliber, Freeletics, Future, Boostcamp, Liftosaur, etc. No Axiom |
| 9 | sensai.fit/blog/best-ai-workout-app | 2 (p01, p19) | vendor listicle | not fetched |
| 10 | sensai.fit/blog/best-ai-personal-trainer-apps-2026 | 2 (p01, p18) | vendor listicle | not fetched |
| 11 | getfitcraft.com/compare/best-fitness-apps-reddit | 2 (p02, p11) | vendor "Reddit says" aggregation | not fetched |
| 12 | fortune.com/article/best-weightlifting-apps | 2 (p02, p07) | publisher listicle (affiliate) | not fetched |
| 13 | arvo.guru/vs/juggernaut-ai | 2 (p03, p08) | vendor comparison page | not fetched |
| 14 | garagegymreviews.com/best-weightlifting-app | 2 (p03, p07) | independent listicle | not fetched |
| 15 | barbend.com/boostcamp-review | 2 (p03, p18) | independent review | not fetched |

Other pages cited in 2 answers: apps.apple.com Boostcamp listing, boostcamp.app/powerlifting, sensai.fit JuggernautAI-vs-RP-vs-Alpha, sensai.fit hevy-vs-fitbod, aifithub.io macro trackers, feastgood.com MacroFactor review, liftosaur.com, usnews.com photo-calorie study, loadmuscle.com, folio3.
By domain, sensai.fit is the most-cited (12 cites), then garagegymreviews.com (8) and barbend.com (7).

**What this means:** most cited pages are **vendor-written listicles and "vs"/pricing pages** (JEFIT, Ellim, Alpha Progression, SensAI, PeakBFF, Boostcamp, Arvo, Fitcraft). Claude flags this bias in nearly every answer and still cites them. Two independent review sites (Garage Gym Reviews, BarBend) carry the most weight. No Reddit or YouTube URLs were cited in these 23 answers. Axiom has two routes in. One is its own pages in the same formats ("Axiom vs Fitbod", "Fitbod pricing / alternatives", "best AI strength apps"). The other is a listing on GGR/BarBend roundups.

## 6. Why the recommended apps won

| id | the reasons the answer gives |
|---|---|
| p01 | Fitbod: biggest user base (285k ratings), mature adaptive engine. Alpha Progression: cheaper with a real free tier. JuggernautAI: powerlifting periodization. Others: niche (bodyweight, wearable chat, camera form check) |
| p02 | Hevy: best free tier, fast logging, social. Strong: snappiest UI, best Apple Watch app. Boostcamp: named programs for free. Fitbod: picks your lifts. Jefit: exercise library |
| p03 | Boostcamp: ~14k proven programs (5/3/1, nSuns), free, no ads. JuggernautAI: RPE autoregulation for powerlifting. Hevy/Strong: free loggers |
| p04 | Boostcamp: free coach-written templates with built-in progression and deloads. JuggernautAI: "most genuinely autoregulated", RPE/readiness, aimed at stuck intermediates. Hevy: free data view, Trainer auto-adjusts |
| p06 | MyFitnessPal: one app, biggest food database. MacroFactor: adaptive calorie targets plus a Workouts app. Hevy: good free logger. Cronometer: accurate data |
| p07 | Fitbod: hands you every workout with videos and auto-adjusting weights. Caliber: free structured beginner programs. StrongLifts: simple and free |
| p08 | JuggernautAI: powerlifting specialist, block periodization, meet peaking. Boostcamp: free proven templates with RPE. StrengthLog: free |
| p09 | MacroFactor: adaptive TDEE/targets for a cut. Hevy: free, Apple Watch. Cronometer: accuracy. MFP: the only one-app option |
| p10 | Apple Watch Readiness: free, built in. Athlytic: Whoop-like recovery score. Gentler Streak: Apple awards. Athletica: actually adapts the plan to HRV |
| p11 | Alpha Progression: like-for-like, transparent logic, cheaper. Boostcamp: free programs. JuggernautAI: powerlifting depth. Hevy: cheap, community favourite. Strong: minimalist |
| p12 | Fitbod: default AI generator. Alpha Progression: best value, free tier. Jefit: adaptive plan from goal/equipment/injuries. JuggernautAI: most coach-like. Boostcamp: free proven programs |
| p13 | MacroFactor: fewer taps, verified database, AI photo logging, adaptive macros. Cal AI: cheapest photo-first flow, MFP database behind it. Cronometer/MyNetDiary/FatSecret/Lose It: free |
| p14 | SBS bundle: free, same method. Boostcamp: free, Pro $60/yr. Liftosaur: free, scriptable. Hevy: $24/yr logger. Alpha Progression: cheapest adaptive app |
| p15 | Hevy: more free features, native RPE, Trainer progression engine, cheaper. Strong: fastest UI |
| p16 | JuggernautAI: real periodization and autoregulation, stable core lifts. Fitbod: varied workouts and equipment flexibility, $8/mo annual |
| p17 | MFP: gram-level verified entries, barcode, integrations. Cal AI: fastest photo logging |
| p18 | Planfit: best free AI tier. NTC/Boostcamp/Caliber: free. Hevy Pro: cheapest paid AI ($24/yr). ChatGPT/Claude: $0 programming |
| p19 | Hevy: most generous free tier. Fitbod: removes decision paralysis, handles changing equipment. JuggernautAI: competitive periodization |
| p20 | Planfit: AI plan free and adaptive. Liftosaur: free, open-source, deterministic progression. Caliber/NTC: free. Hevy: free logger |
| p21–p23 | No apps. Advice comes from coaching blogs and research |
| p24 | SnapCalorie: best recognition. Cal AI: simplest photo flow. MFP: database to correct guesses. IntakeAI/PlateLens: nutrient depth. ChatGPT/Claude: no subscription |

### The 5 most common reasons

1. **Free / generous free tier** (p02, p03, p04, p07, p08, p09, p11, p12, p14, p18, p19, p20: 12 answers). Hevy, Boostcamp, Caliber, Planfit, Liftosaur and Alpha Progression win on "free". Answers repeatedly say "start free, don't pay for an app". Axiom's free plan isn't known to these answers.
2. **Price / cheapest paid tier** (p01, p11, p12, p13, p14, p15, p16, p18: 8). Hevy Pro at $24/yr is the reference point, Fitbod is "4x Hevy", and JuggernautAI is "$35/mo, pricey".
3. **Proven, coach-written programs with progression and deloads** (p03, p04, p08, p11, p12, p14, p21-style advice: 6+). Boostcamp, SBS and StrongLifts. Answers often say "the bottleneck is adherence, not AI".
4. **Real autoregulation / periodization for strength, especially powerlifting** (p01, p03, p04, p08, p11, p12, p16, p19: 8). JuggernautAI is the default pick for "stuck intermediate" and "getting stronger". This is the slot Axiom's diagnostic should compete for.
5. **Hands-off auto-generated workouts plus scale and trust** (p01, p02, p07, p12, p16, p19: 6). Fitbod wins on "tells you exactly what to do", 285k+ ratings, exercise videos and equipment-aware swaps.

Runners-up: adaptive nutrition targets (MacroFactor: p06, p09, p13); the biggest food database (MFP: p06, p17, p24); photo-logging speed (Cal AI: p13, p17, p24); the Apple Watch app (Strong: p02, p03, p09 Hevy).
