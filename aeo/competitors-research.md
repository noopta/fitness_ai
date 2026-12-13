# Competitor research for the Axiom AEO audit

Researched 2026-12-01. Each fact has the URL it came from. Order of preference for sources: the vendor's own pages and help center, then App Store listings, then third-party reviews.

**Method notes and limits (read first)**
- **Reddit:** the research tools could not reach reddit.com (the search API refuses the domain). Reddit thread URLs could not be retrieved or verified, so the complaint sections below use secondary sources that summarize Reddit and app-store reviews, each labelled. Before publishing any "users complain that…" line, open the actual r/Fitness, r/weightroom, r/powerlifting, r/loseit and r/CICO threads in a browser and verify them.
- **Pages that blocked automated fetches** (Cloudflare 403): help.hevyapp.com, help.fitbod.me, fitbod.me and powerliftingtechnique.com. Figures from those pages come from the search engine's quoted snippets of the official page and are marked "(via search snippet)". Check them in a browser before publishing.
- **App Store "In-App Purchases" lists** include legacy and regional SKUs, so they show several prices for the same plan. Where the vendor states a current price, the vendor figure is used and the App Store list is given as corroboration.
- Anything not confirmed by a source is marked **unconfirmed**.

---

## 1. Hevy (hevyapp.com)

**What it is:** a free, ad-free workout logger with a social feed, for gym lifters who run their own routines. It reports 18M+ users. Sources: https://www.hevyapp.com/ and https://apps.apple.com/us/app/hevy-workout-tracker-gym-log/id1458862350

**Pricing (checked 2026-12-01):**
| Plan | Price | Source |
|---|---|---|
| Free | Up to 4 routines, 7 custom exercises, 3 months of stats history. Every workout is capped at 150 sets, even on Pro. | Hevy help center (via search snippet): https://help.hevyapp.com/hc/en-us/articles/35119778922263 |
| Pro monthly | $2.99 (the App Store also lists a $3.99 monthly SKU) | https://apps.apple.com/us/app/hevy-workout-tracker-gym-log/id1458862350 |
| Pro yearly | $23.99 | same |
| Pro lifetime | $74.99 | same |
| Trial | unconfirmed | — |
| Students | 25% off the first payment (not on Lifetime) | https://www.hevyapp.com/students/ |

**Platforms:** iOS, Android, Apple Watch, Wear OS, web (hevy.com) and visionOS. Sources: https://www.hevyapp.com/ and the App Store listing above.

**Features:**
- **AI program generation and auto-progression:** "Hevy Trainer" is Pro-only. It builds a program from experience, goal, equipment and preferences, then tells you when to add weight. Hevy's own help center says Trainer programs "are generated using an algorithm, and do not rely on AI." Progression is rep-range based: you must hit the top of the range on all sets before the weight goes up. Sources: https://help.hevyapp.com/hc/en-us/articles/38385724273047-Hevy-Trainer-Explained-How-It-Builds-Your-Workout-Program (via search snippet) and https://www.hevyapp.com/announcing-hevy-trainer/
- **Workout logging:** this is the core product. It covers routines, warm-up, drop and failure sets, rest timers, PRs, a 1RM calculator and charts. Source: https://www.hevyapp.com/
- **Nutrition and calorie tracking:** none found. The help center only covers calories burned in a workout (https://help.hevyapp.com/hc/en-us/categories/33072901533335-Statistics). No food logging page was found. This is not an explicit statement from Hevy, so phrase it as "no food logging".
- **AI coach chat:** no in-app chat. Release notes say users can send workouts to ChatGPT or Claude and connect Hevy to Claude from Settings (App Store listing above).
- **Plateau or weakness diagnosis:** not found.
- **Powerlifting focus:** none. It is a general logger.

**Gaps a source shows:** the free tier is capped at 4 routines, 7 custom exercises and 3 months of history. Trainer is explicitly "not AI" (Hevy help center). Trainer is Pro-only.

**Recurring complaints (secondary sources; no Reddit thread verified):**
1. The exercise library is missing specific exercises. Source: OnClarity aggregate of App Store and Reddit feedback, https://www.onclarity.com/leaderboard/insight/hevy
2. Weight-calculation bugs and occasional technical issues, plus criticism of the subscription model. Source: the same OnClarity page.
3. The rest timer doesn't sound when you are outside the app. Source: https://justuseapp.com/en/app/1458862350/hevy-gym-trainingstagebuch/reviews

---

## 2. Strong (strong.app)

**What it is:** a minimalist "notebook replacement" workout logger for lifters who already have a program. Source: https://www.strong.app/

**Pricing:**
| Plan | Price | Source |
|---|---|---|
| Free | Unlimited workouts, limited to 3 custom routines | https://apps.apple.com/us/app/strong-workout-tracker-gym-log/id464254577 |
| PRO monthly | $4.99 (the listing description) | same |
| PRO yearly | $29.99 (the listing description; a $23.99 1-year SKU is also listed) | same |
| PRO 6 months | $19.99 | same |
| PRO Forever (lifetime) | $99.99 (a $79.99 SKU is also listed) | same |
| Trial | unconfirmed | — |

**Platforms:** iPhone, Android and Apple Watch. The site says your training is accessible "from any device", but it describes no web app. Sources: https://www.strong.app/ and the App Store listing above.

**Features:**
- **AI program generation:** none. Neither the website nor the App Store listing describes any AI feature. Sources: https://www.strong.app/ and the App Store listing.
- **Auto-progression:** not described.
- **Workout logging:** yes. It covers supersets, RPE, a warm-up calculator, charts, measurements, CSV export, Apple Health and Siri Shortcuts. Source: https://www.strong.app/
- **Nutrition:** not offered (not mentioned on the site or the listing).
- **AI coach chat, plateau diagnosis, powerlifting focus:** none.

**Gaps a source shows:** the free tier is capped at 3 routines (App Store listing). The vendor's pages describe no AI or programming.

**Recurring complaints (secondary sources):**
1. Features users expected to be free are behind PRO. One quoted review says "CSV export is on Pro only." Another source says Strong's own docs don't gate CSV export, so this complaint is disputed. Sources: https://unstar.app/blog/strava-strong-fitbod-nike-run-club-peloton-apple-fitness-workout-apps-ranked-2026 and https://aitoolsbakery.com/blog/strong-app-review/
2. Inconsistent, confusing pricing: nine PRO SKUs at different prices. Source: the App Store listing above and https://www.sensai.fit/blog/strong-app-review-2026
3. Watch sync issues. Source: the unstar.app roundup above (weak, aggregated).

---

## 3. MyFitnessPal (myfitnesspal.com)

**What it is:** the largest mainstream calorie and macro tracker, now with an AI nutrition "Coach" for paying users. It has 2.4M App Store ratings. Sources: https://apps.apple.com/us/app/myfitnesspal-calorie-counter/id341232718 and https://www.myfitnesspal.com/premium-plus

**Pricing (official page, checked 2026-12-01):**
| Plan | Price | Source |
|---|---|---|
| Free | Basic logging with ads. Barcode scan and meal (photo) scan are listed as Premium features. | https://www.myfitnesspal.com/premium-plus |
| Premium annual | $79.99/yr (about $6.67/mo) | same |
| Premium monthly | $19.99 (App Store SKU; the official page doesn't list a Premium monthly price) | App Store listing above |
| Premium+ annual | $99.99/yr (about $8.34/mo) | https://www.myfitnesspal.com/premium-plus |
| Premium+ monthly | $24.99 | same |
| Trial | 7-day free trial of Premium+ for new users who haven't used a trial before | same |

**Platforms:** iPhone, iPad, Apple Watch (App Store listing), Android and web. **Web and Android are unconfirmed in this pass**, though both are widely known.

**Features:**
- **Nutrition:** this is the core product. Barcode scan, "meal scan" (log meals with a photo), voice logging and custom macros are all Premium. Premium+ adds a meal planner and 1,500+ recipes. Source: https://www.myfitnesspal.com/premium-plus
- **AI coach chat:** an AI "Coach" tab launched in June 2026 for Premium and Premium+ in the US, UK, CA, AU and NZ. It is nutrition-focused and grounded in food logs. Sources: https://support.myfitnesspal.com/hc/en-us/articles/45212266254221 and https://9to5mac.com/2026/06/16/myfitnesspal-adds-ai-powered-coach-for-personalized-nutrition-guidance/
- **Workout logging:** basic workout and step logging only. No program generation was found. Source: the App Store listing above.
- **AI program generation, plateau or weakness diagnosis, powerlifting:** none found.

**Gaps a source shows:** barcode scanning has been Premium-only since 2022 (https://news.slashdot.org/story/22/08/25/1955238/myfitnesspal-paywalls-barcode-scanner-that-made-counting-calories-easy). Photo meal scan is Premium (official page). The Coach is nutrition-only.

**Recurring complaints (secondary sources):**
1. The barcode scanner moved behind the paywall. This is the most-cited complaint: 27 of 300 recent Google Play reviews name it, per Unstar. Sources: https://unstar.app/blog/is-myfitnesspal-premium-worth-it-paywall-app-reviews-2026 and https://kimola.com/reports/unlock-user-insights-myfitnesspal-feedback-analysis-report-google-play-en-us-142066
2. The 2026 redesign added taps and scrolling to logging. Source: the Unstar page above.
3. Ads, notification and feed "spam", and inaccurate user-submitted database entries. Source: https://nutrola.app/en/blog/what-do-reddit-users-say-about-myfitnesspal-2026 (a competitor's blog; it cites an r/CICO thread titled "MyFitnessPal is spammy now" that we could not verify).

---

## 4. Cal AI (calai.app)

**What it is:** a photo-first AI calorie counter ("Snap a photo, scan a barcode, or describe your meal") from Viral Development LLC. It has 378K App Store ratings. Sources: https://www.calai.app/ and https://apps.apple.com/us/app/cal-ai-calorie-tracker/id6480417616

**Pricing:** the vendor does not publish prices. The website shows only a 3-day free trial and a "Claim My Free Trial" button (https://www.calai.app/). App Store "Unlimited" SKUs run from $2.99 to $29.99, without saying which billing period each covers, plus a $19.99 "Unlimited Plan" and a $0.99 Streak Restore (https://apps.apple.com/us/app/cal-ai-calorie-tracker/id6480417616). Third parties most often cite **$29.99/yr or $9.99/mo**, but treat that as **unconfirmed**. Source: https://www.eesel.ai/blog/cal-ai-pricing. Subscriptions are sold through the App Store, Google Play or Stripe on the web (https://www.calai.app/).

**Platforms:** iOS 18+ and Android 10+. You can't move a subscription between platforms ("Not currently"). The App Store listing also shows Apple Watch (watchOS 10+). Sources: https://www.calai.app/faq and the App Store listing above.

**Features:**
- **Photo logging:** yes, the core product. It uses the depth sensor to estimate portion volume. A subscription is required for scan results (App Store listing).
- **Barcode and manual logging:** yes. Apple Health and Google Fit sync steps and exercise. Source: https://www.calai.app/
- **Workout programming, AI coach chat, plateau diagnosis, powerlifting:** none found on the vendor's pages.

**Gaps a source shows (official FAQ, https://www.calai.app/faq):**
- "CalAI is about 80% accurate."
- No MyFitnessPal history import: "Not yet."
- Step counts can't be adjusted manually.
- "Deleting the app does NOT cancel your subscription."

**Recurring complaints (secondary sources):**
1. Photo estimates miss oils, sauces and mixed dishes, and get portions wrong. Sources: https://www.eesel.ai/blog/cal-ai and https://macaron.im/playbook/cal-ai-reviews
2. Trial-to-paid billing is unclear, refunds are hard, and the trial auto-renews. Sources: https://www.eesel.ai/en/blog/cal-ai-pricing and https://nutriscan.app/blog/posts/cal-ai-pricing-2026-monthly-yearly-premium-abc6e7b26f (a competitor)
3. Recent review sentiment is much lower than the store rating: October 2026 reviews average 2.94 against a 4.8 store rating. The scorecard comes from a competitor, MyNetDiary. Source: https://www.mynetdiary.com/diet-app-scorecard-october-2026.html

---

## 5. Fitbod (fitbod.me)

**What it is:** an algorithm-generated workout app ("AI-generated workouts") that picks exercises, sets, reps and weights from your history and recovery. It is aimed at general gym-goers who want to be told what to do. It has 291K App Store ratings. Source: https://apps.apple.com/us/app/fitbod-gym-fitness-planner/id1041517543

**Pricing (official help center, via search snippet):**
| Plan | Price | Source |
|---|---|---|
| Free | **No permanent free tier**; trial only | https://help.fitbod.me/hc/en-us/articles/360004904714 and https://www.jefit.com/blog/fitbod-vs-strong-vs-jefit-vs-hevy |
| Monthly | $15.99 | help center above |
| Yearly | $95.99 (about $8/mo) | help center above |
| Legacy App Store SKUs | $12.99/mo and $79.99/yr, plus older $7.99–$59.99 tiers | App Store listing above |
| Trial | 7 days; you must pick a plan to start it, and it auto-converts | https://help.fitbod.me/hc/en-us/articles/30542136101527 (via search snippet) |

**Platforms:** iPhone, Apple Watch, Mac (M1+) and visionOS (App Store listing). Android and Wear OS are also supported (https://help.fitbod.me/hc/en-us/articles/4406074415383-WearOS-on-Android). No web app was found.

**Features:**
- **AI program generation and auto-progression:** yes. It uses non-linear periodization, and the algorithm has an exercise selector and a capability recommender. Sources: https://fitbod.me/blog/fitbod-algorithm and the App Store listing.
- **Powerlifting:** it offers a "Practice Powerlifting" goal. Its blog says Fitbod generally won't prompt you to test a 1RM; it estimates strength instead. Sources: https://help.fitbod.me/hc/en-us/sections/360012732693-Feature-Overview and https://fitbod.me/blog/estimated-strength/
- **Nutrition:** none. The App Store listing doesn't mention it.
- **AI coach chat:** no in-app chat; trainers are reachable "via email" (App Store listing). In a TechRadar interview, the founder said a "Coach Chat" feature was coming (https://techradar.com/health-fitness/fitness-apps/its-no-longer-enough-for-an-app-to-tell-you-what-to-do-people-want-to-know-why-fitness-app-fitbods-founder-on-the-reason-behind-the-ai-fitness-boom). **Whether it has launched as of Dec 2026 is unconfirmed.**
- **Plateau or weakness diagnosis:** not found.

**Gaps a source shows:** no free tier, no nutrition, no in-app chat (App Store listing, per the points above). It does not run max-testing programs (Fitbod blog).

**Recurring complaints (secondary sources):**
1. Weight recommendations are wrong or "dangerous", and one Reddit user quoted after two years says "the algorithm is broken." Source: https://dr-muscle.com/fitbod-review-reddit/ (a competitor)
2. Workouts are repetitive or random, and feel generic until the algorithm learns your history. Sources: https://www.sikayetvar.com/en/fitbod-us/fitbod-gave-me-repetitive-workouts-and-an-unreliable-app-experience and Fitbod's own help on repeated exercises.
3. Bugs, a weak Android experience, and subscription or support problems. Sources: https://www.trustpilot.com/review/fitbod.me and https://www.sikayetvar.com/en/fitbod-us/fitbod-support-ignored-my-subscription-issue-and-has-poorcommunication-options

---

## 6. JuggernautAI (juggernautai.app)

**What it is:** AI-adjusted powerlifting and powerbuilding programming from Juggernaut Training Systems (Chad Wesley Smith), for competitive and serious powerlifters. Sources: https://www.juggernautai.app/ and https://www.juggernautai.app/faq

**Pricing:**
| Plan | Price | Source |
|---|---|---|
| Free | No free tier found | — |
| Monthly | $34.99 | https://apps.apple.com/us/app/juggernautai/id1515756471 |
| Yearly | **unconfirmed**: $349.99 per aggregators and about $350 per GarageGymReviews. The official pricing page doesn't print prices ("See current plan pricing"). | https://www.juggernautai.app/pricing, https://topai.tools/t/juggernautai and https://garagegymreviews.com/juggernautai-review |
| Yearly extras | A 30-minute one-on-one consult with Chad Wesley Smith, six seminars, and squat, bench and deadlift e-books | https://www.juggernautai.app/pricing |
| Trial | "Free trials are available to eligible new users"; length unconfirmed (aggregators say 2 weeks). BFCM promo plans have no trial. | https://www.juggernautai.app/pricing |

**Platforms:** iPhone, iPad and visionOS (App Store; Apple Watch is not listed). Android is on Google Play (https://play.google.com/store/apps/details?id=com.jtsstrength.juggernautai). You can buy a web subscription, but no web training app was found.

**Features:**
- **AI programming and auto-progression:** yes. It adjusts to every logged set, has daily readiness check-ins, and includes RPE tools. Sources: https://www.juggernautai.app/ and https://www.juggernautai.app/pricing
- **Powerlifting focus:** strong. Its Meet Day Advisor recommends attempt selection, and it can prepare you for a meet date. Same sources.
- **Workout logging:** logs sets and PRs, and has 300+ technique videos.
- **Nutrition:** not mentioned on the site or the App Store listing.
- **AI coach chat:** none in-app. It has a "private community of lifters and coaches" (pricing page).
- **Plateau or weakness diagnosis:** not described as a feature.

**Gaps a source shows:** none stated explicitly by the vendor. Nutrition and chat are absent from the vendor pages, but that is absence, not a statement, so phrase it carefully.

**Recurring complaints (secondary sources):**
1. Price: about $35/mo. Sources: https://garagegymreviews.com/juggernautai-review and https://powerliftingtechnique.com/juggernaut-ai-review/
2. Confusion about the free trial and its terms ("There was supposed to be a two week free trial…"). Source: https://justuseapp.com/en/app/1515756471/juggernautai/reviews
3. Prescribed loads feel too light, and the app lacks common features or fits bodybuilders poorly. Sources: https://appshunter.io/ios/app/1515756471/reviews/5 and https://dr-muscle.com/juggernaut-workout-app-review/

---

## Summary pricing table (USD, US storefront, checked 2026-12-01)

| App | Free tier | Monthly | Annual | Lifetime | Trial |
|---|---|---|---|---|---|
| Hevy | Yes (4 routines, 7 custom exercises, 3 months of history) | $2.99 | $23.99 | $74.99 | unconfirmed |
| Strong | Yes (3 routines) | $4.99 | $29.99 | $99.99 | unconfirmed |
| MyFitnessPal | Yes (barcode and photo scan are paid) | $19.99 Premium / $24.99 Premium+ | $79.99 / $99.99 | — | 7 days (Premium+) |
| Cal AI | No usable free scanning | unconfirmed (~$9.99 cited) | unconfirmed (~$29.99 cited) | — | 3 days |
| Fitbod | No | $15.99 | $95.99 | — | 7 days |
| JuggernautAI | No | $34.99 | unconfirmed (~$349.99) | — | yes; length unconfirmed |
| *Axiom (for reference)* | Yes (first diagnostic free) | App Store IAP "Axiom Pro Tier" $12.99; period not shown | — | — | — |

---

## 7. Category search results (SERP snapshot, 2026-12-01)

**Key:** H = Hevy, S = Strong, M = MyFitnessPal, C = Cal AI, F = Fitbod, J = JuggernautAI.

**What "Verified" means:** "Yes" means the page was fetched and its app list read. "Snippet" means only the search summary was seen; read the page before acting on it.

**Axiom appeared in none of the results below.**

### "best ai personal trainer app"
| # | Title | URL | Names | Verified |
|---|---|---|---|---|
| 1 | My Trainer AI Fitness Coach (App Store) | https://apps.apple.com/app/id6612038194 | — | snippet |
| 2 | The Best AI Personal Trainer Apps (Trainerize) | https://www.trainerize.com/blog/?p=23518 | F, J | yes (2026-05-10) |
| 3 | Best AI personal trainer apps (Edge) | https://www.findyouredge.app/news/best-ai-personal-trainer-apps | F | yes (vendor) |
| 4 | Best personal training apps (GarageGymReviews) | https://garagegymreviews.com/best-personal-training-apps | M, J | yes (updated 2026-11-13) |
| 5 | Best AI Personal Trainer Apps 2026 (GainFrame) | https://gainframe.app/blog/best-ai-personal-trainer-apps/ | F (H and S only as a link) | yes (vendor) |
| 6 | 11 Best AI Personal Trainer App (Morning Dough) | https://www.morningdough.com/?p=38776 | F | yes (dated 2024-02-28) |
| 7 | Best AI Personal Trainer Apps 2026 (SensAI) | https://www.sensai.fit/blog/best-ai-personal-trainer-apps-2026 | F, J | yes (vendor) |
| 8 | What is the best AI personal trainer app? (Arvo) | https://arvo.guru/best-ai-personal-trainer-app | F (per snippet) | snippet (vendor) |
| — | Best personal training apps (SI Showcase) | https://www.si.com/showcase/fitness/best-personal-training-apps | — | 410 Gone |

### "best workout tracker app 2026"
| # | Title | URL | Names | Verified |
|---|---|---|---|---|
| 1 | The 5 best apps for workout tracking in 2026 (Jotform) | https://www.jotform.com/blog/best-apps-for-workout-tracking/ | — | 410 Gone |
| 2 | Best Workout Apps 2026 (Jefit) | https://www.jefit.com/blog/best-workout-apps-for-2026-top-7-options-tested-and-reviewed | H, S, F (per snippet) | snippet (vendor) |
| 3 | 10 Best Workout Tracker Apps in 2026 (Jefit) | https://www.jefit.com/blog/10-best-workout-tracker-apps-in-2026-complete-comparison-guide | H, S, F | yes (vendor, updated Nov 2026) |
| 4 | Best workout tracker apps for 2026 (Fitbod blog) | https://fitbod.me/blog/best-workout-tracker-apps-for-2026/ | F (vendor) | 403 |
| 5 | Best workout tracker app (Hevy blog) | https://www.hevyapp.com/best-workout-tracker-app/ | H | yes (vendor) |
| 6 | Best workout apps (Fortune) | https://fortune.com/article/best-workout-apps/ | none of the six | yes (updated 2026-08-20) |
| 7 | Best fitness apps in 2026 (Digital Trends) | https://www.digitaltrends.com/best-of/best-fitness-apps-in-2026-top-apps/ | none | yes |
| 8 | Best fitness tracking apps (Zapier) | https://zapier.com/blog/best-fitness-tracking-apps | H, S | yes (updated Jun 2026) |
| 9 | 12 favorite fitness apps for 2026 (Android Central) | https://www.androidcentral.com/apps-software/best-health-fitness-diet-apps-for-hitting-your-resolutions-and-getting-healthier | none in the visible part | partial |

### "fitbod alternatives"
| # | Title | URL | Names | Verified |
|---|---|---|---|---|
| 1 | Fitbod Alternatives (AlternativeTo) | https://alternativeto.net/software/fitbod/ | H (+F as the subject) | yes; it has an "Add Alternatives" link |
| 2 | Fitbod alternatives (CB Insights) | https://www.cbinsights.com/company/fitbod/alternatives-competitors | unknown | snippet |
| 3 | Best Fitbod Alternatives (TopAI.tools) | https://topai.tools/alternatives/fitbod | J (per snippet) | snippet |
| 4 | Fitbod alternatives (Product Hunt) | https://www.producthunt.com/products/fitbod-weight-lifting-workout/alternatives | unknown | snippet |
| 5 | Fitbod alternatives (Lilach Bullock) | https://www.lilachbullock.com/fitbod-alternatives/ | unknown | snippet |
| 6 | Fitbod alternatives (Boostcamp) | https://www.boostcamp.app/alternatives/fitbod | F, H, S | yes (vendor, Oct 2026) |
| 7 | 7 Best Fitbod Alternatives 2026 (LoadMuscle) | https://loadmuscle.com/blog/fitbod-alternatives | F, H, S likely | snippet (vendor) |
| 8 | Best Fitbod Alternatives 2026 (SensAI) | https://www.sensai.fit/blog/best-fitbod-alternatives-2026 | F, H, S | yes (vendor) |

### "hevy alternatives"
| # | Title | URL | Names | Verified |
|---|---|---|---|---|
| 1 | Hevy alternatives (AlternativeTo) | https://alternativeto.net/software/hevy-workout-tracker/?tag=health | H (others per snippet: Feeel, Budy, Hypro, wger) | snippet; user-submittable |
| 2–5 | Hevy Coach alternatives (Capterra, G2, GetApp, Software Advice) | https://www.capterra.com/p/10015732/Hevy-Coach/alternatives/ | trainer software, not relevant | snippet |
| 6 | Hevy alternatives (Boostcamp) | https://www.boostcamp.app/alternatives/hevy | H (+S, F likely) | snippet (vendor) |
| 7 | Hevy alternatives (PeerPush) | https://peerpush.com/alternatives/hevy-2 | unknown | snippet; directory, likely submittable |
| 8 | Hevy Alternatives (Lyfta) | https://www.lyfta.app/hevy-alternatives | H | snippet (vendor) |
| 9 | 7 Best Hevy Alternatives (LoadMuscle) | https://loadmuscle.com/blog/hevy-alternatives | H, S, F | yes (vendor, 2026-11-15) |

### "myfitnesspal alternatives"
| # | Title | URL | Names | Verified |
|---|---|---|---|---|
| 1 | MyFitnessPal Alternatives (AlternativeTo) | https://alternativeto.net/software/myfitnesspal/ | M | snippet; user-submittable |
| 2 | Best alternatives to MyFitnessPal (MakeUseOf) | https://www.makeuseof.com/best-alternatives-myfitnesspal/ | M only | yes (stale: 2023-05-08) |
| 3 | MyFitnessPal alternatives (Appuals) | https://appuals.com/myfitnesspal-alternatives | M | snippet |
| 4 | My Fitness Pal Alternative? (TrainerRoad forum) | https://www.trainerroad.com/forum/t/my-fitness-pal-alternative/82470 | M | snippet |
| 5 | 5 alternatives to MyFitnessPal (Connect The Watts) | https://connectthewatts.com/guides/myfitnesspal/ | M | snippet |
| 6 | MyFitnessPal alternatives: 8 calorie trackers (Set For Set) | https://www.setforset.com/blogs/news/myfitnesspal-alternatives-8-calorie-trackers-worth-switching-to | M only | yes (2026-06-05) |
| 7 | MyFitnessPal alternative (Health Reporter) | https://healthreporter.com/myfitnesspal-alternative/ | M | snippet (2024) |
| 8 | Best MyFitnessPal alternatives 2026 (Fitia) | https://fitia.app/learn/article/best-myfitnesspal-alternatives-2026/ | M | snippet (vendor) |

### "juggernaut ai alternatives"
The results are mostly AI-tool directories, and several confuse JuggernautAI with the "Juggernaut XL" image model.

| # | Title | URL | Names | Verified |
|---|---|---|---|---|
| 1 | JuggernautAI reviews (G2) | https://www.g2.com/products/juggernautai/reviews | J | snippet |
| 2 | JuggernautAI alternatives (FindAIList) | https://findailist.com/tools/juggernautai/alternatives | J | snippet; directory |
| 3 | JuggernautAI alternatives (Toolmage) | https://www.toolmage.com/en/tool/juggernautai/alternatives/ | J | snippet; directory |
| 4 | JuggernautAI alternative (Toolify) | https://www.toolify.ai/alternative/juggernautai-app | J | snippet; directory, accepts submissions |
| 5 | JuggernautAI alternatives (SeekTool) | https://seektool.ai/ai/juggernautai-app/alternatives | J | snippet; directory |
| 6 | Juggernaut AI alternatives 2026 | https://docs-nine-silk.vercel.app/blog/juggernaut-ai-alternatives-2026 | J (+F per snippet) | snippet (low-quality) |
| 7 | JuggernautAI (Creati.ai) | https://creati.ai/ai-tools/juggernautai-app | J | snippet; has a "Promote this Tool" link |
| 8 | Weightlifting.AI alternatives (TopAI.tools) | https://topai.tools/alternatives/weightlifting-ai | J (per snippet) | snippet |

### "best app for powerlifting program"
| # | Title | URL | Names | Verified |
|---|---|---|---|---|
| 1 | Best powerlifting program (PowerliftingTechnique) | https://powerliftingtechnique.com/best-powerlifting-program/ | J likely (vendor ranks itself first) | 403 |
| 2 | Powerlift Pro (App Store) | https://apps.apple.com/us/app/powerlift-pro/id6444685814 | — | snippet |
| 3 | JuggernautAI (App Store, GB) | https://apps.apple.com/gb/app/juggernautai/id1515756471 | J | snippet |
| 4 | Powerlifting program for beginners (PowerliftingTechnique) | https://powerliftingtechnique.com/powerlifting-program-for-beginners/ | unknown | snippet |
| 5 | Top powerlifting programs (USA Powerlifting) | https://www.usapowerlifting.com/tag/powerlifting-program | unknown | snippet |
| 6 | Best powerlifting apps (Boostcamp) | https://www.boostcamp.app/best/powerlifting | J only | yes (Oct 2026) |
| 7 | Best Powerlifting Program Apps (AppsHunter) | https://appshunter.io/ios/topics/powerlifting-program | unknown | snippet |
| 8 | 10+ Powerlifting Programs (StrengthLog) | https://www.strengthlog.com/powerlifting-programs/ | unknown | snippet (vendor) |

### "best calorie counting app with photo"
| # | Title | URL | Names | Verified |
|---|---|---|---|---|
| 1 | Best Photo Calorie Tracking Apps 2026 (Programming Insider) | https://programminginsider.com/best-photo-calorie-tracking-apps-2026/ | M, C | yes (2026-07-08); probably undisclosed promotion of Welling |
| 2 | Good Men Project roundup | https://goodmenproject.com/?p=1138945 | M likely (PlateLens is the top pick) | snippet |
| 3 | SnapCalorie (App Store) | https://apps.apple.com/app/1574239307 | — | snippet |
| 4 | Photo calorie counter app (Wondershare) | https://www.wondershare.com/calorie-tracker/photo-calorie-counter-app.html | unknown | snippet |
| 5 | Calorie Mama (App Store) | https://apps.apple.com/us/app/id1121789860 | — | snippet |
| 6 | Digital Trends | https://digitaltrends.com/?p=1050176 | unknown | snippet |
| 7 | AI Calorie Counter with Photo (App Store) | https://apps.apple.com/us/app/id6738472915 | — | snippet |
| 8 | Bitesnap (Food & Nutrition magazine) | https://foodandnutrition.org/from-the-magazine/bitesnap/ | — | snippet |

**Takeaway:** the "AI personal trainer" and "powerlifting app" results are dominated by vendor blogs (SensAI, GainFrame, Arvo, Edge, Jefit, Boostcamp, LoadMuscle, Alpha Progression) and a few editorial sites (GarageGymReviews, BarBend, Fortune, Trainerize). The vendor-blog playbook clearly works for getting cited, and Axiom has no equivalent pages indexed.

---

## 8. Where Axiom (axiomtraining.io / "Axiom: Adaptative Training") appears on the web

Searches run: `"axiomtraining.io"`, `"Axiom: Adaptative Training"`, `axiomtraining.io blog`, `Axiom AI strength training nutrition coach app iPhone`, `Axiom Training app "Anakin" AI coach lift diagnostic`, and `Axiom adaptive training app review weak point diagnostic`.

| Page | What it says |
|---|---|
| App Store listing: https://apps.apple.com/us/app/id6761032954 | **"Axiom: Adaptative Training"**, subtitle "Strength Training & Workouts". Free with an IAP "Axiom Pro Tier" at $12.99 (period not shown). Version 4.1. **5.0 from 1 rating.** iOS 15.1+, also listed for Mac and visionOS. The description covers: a lift diagnostic estimating 1RMs for 9 lifts with five muscle-group indices (Quad, Posterior Chain, Back Tension, Triceps, Shoulder); the "Anakin" AI coach; 2–16 week adaptive programs; micronutrient food logging; 80+ exercises; wellness check-ins; a body-weight goal projection; a friends and 1RM leaderboard; Apple Watch and Fitbit sync; and "first diagnostic free, no credit card". **Problem: the Seller field shows an individual's personal name, not the company.** |
| iPhoneAddict.fr catalogue page: https://iphoneaddict.fr/apps/forme-sante/axiom-adaptative-training-179.html | An auto-generated French catalogue mirror of the App Store copy, not editorial. It shows v4.1, 81.8 MB, updated 30/11/2026, and repeats the "What's new" notes (faster chat, morning summary, skipping exercises mid-workout, barcode food logging). It is the **only third-party page found that mentions Axiom.** |
| axiomtraining.io itself | **No page on axiomtraining.io appeared in any search result.** The search index used here returned nothing for the domain, blog or GEO pages. Searches for "Axiom" plus training return other brands instead: axiom.co (a data platform), Axiom Learning (tutoring, Trustpilot 2.5–2.6), AXIOM Learning Solutions (corporate learning and development), Axiom Training NZ (https://cademy.io/axiom-training), and an "AXIOM" thinking-skills tool on Product Hunt. |
| Reddit, reviews, "best X" lists, directories | **None found.** Axiom appears in none of the roughly 64 SERP results in section 7. There are no AlternativeTo, Product Hunt, G2 or AI-directory listings. |

**Brand issues that matter for AEO:**
- "Adaptative" is a misspelling of "Adaptive", so the App Store name won't match "adaptive training" queries.
- The name "Axiom" is crowded by other brands.
- The App Store seller is an individual's name, which looks less trustworthy.
- There is only 1 rating.
- The site doesn't appear in the search index this tool uses. Check Bing Webmaster Tools and Google Search Console for coverage, since several AI engines draw on Bing's index.

---

## 9. Outreach list: third-party "best X" pages naming 2+ competitors but not Axiom

Vendor-owned pages (Jefit, Boostcamp, SensAI, LoadMuscle, GainFrame, Hevy, Fitbod, Alpha Progression, Welling, Fitia) are excluded from the priority list because they won't list a rival. AlternativeTo is the exception because anyone can submit to it.

| Priority | Page | Publisher | Names (of the six) | Updated | Contact or submission route |
|---|---|---|---|---|---|
| 1 | https://barbend.com/best-weightlifting-apps/ | BarBend Inc. (independent) | H, S, J | 2026-06-24 | https://barbend.com/contact-us/ (no product-submission form) |
| 2 | https://www.garagegymreviews.com/best-weightlifting-app | Garage Gym Reviews | H, F, J | 2026-11-19 | Footer Contact (/contact-us); About and disclosure pages |
| 3 | https://garagegymreviews.com/best-personal-training-apps | Garage Gym Reviews | M, J | 2026-11-13 | https://garagegymreviews.com/contact-us |
| 4 | https://www.trainerize.com/blog/?p=23518 ("Best AI Personal Trainer Apps") | ABC Trainerize (B2B; not a direct competitor to Axiom's consumer app) | F, J | 2026-05-10 | Trainerize site contact (no article-specific route) |
| 5 | https://zapier.com/blog/best-fitness-tracking-apps | Zapier | H, S | Jun 2026 | No route on the page; author Jayca Pike (pitch through Zapier's editorial team) |
| 6 | https://programminginsider.com/best-photo-calorie-tracking-apps-2026/ | Programming Insider | M, C | 2026-07-08 | https://programminginsider.com/contact/ and /advertise/ (looks pay-to-play) |
| 7 | https://thenextweb.com/news/nnovative-calorie-tracking-apps-2026 | TNW Studio (**sponsored, paid for by Fitia**) | M, C | 2026-07-13 | Paid route: /partnerships |
| 8 | https://alternativeto.net/software/fitbod/ (and /software/myfitnesspal/, /software/hevy-workout-tracker/) | AlternativeTo (user-generated) | F, H | live | **"Add Alternatives" link; self-submit** |
| 9 | https://www.jefit.com/blog/fitbod-vs-strong-vs-jefit-vs-hevy | Jefit (vendor) | F, S, H | 2026 | /support (unlikely to add Axiom) |

Single-competitor editorial pages, worth pitching for category inclusion:
- **Fortune**, all with no route beyond fortunecustomerservice.zendesk.com and the author pages:
  - https://fortune.com/article/best-weightlifting-apps/ (F, FAQ only; updated 2026-08-26)
  - https://fortune.com/article/best-calorie-counter-apps/ (M; updated 2026-11-17; author https://fortune.com/author/emily-phares/)
  - https://fortune.com/article/best-workout-apps/ (none of the six)
- **BGR:** https://www.bgr.com/2246095/best-food-apps-to-track-your-calories/ (M; 2026-08-28)
- **Boostcamp:** https://www.boostcamp.app/best/powerlifting (J; vendor)

Also worth claiming, since they are user-submitted directories: Product Hunt (a launch), G2's "AI fitness" category, and Toolify, Creati.ai and TopAI.tools listings (these get scraped into "JuggernautAI alternatives" results).
