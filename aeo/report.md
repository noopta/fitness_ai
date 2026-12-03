# Axiom AI search (AEO) audit, 1 December 2026

## 1. The verdict

Claude recommended Hevy, JuggernautAI, Boostcamp and Fitbod across 23 buyer questions and **named Axiom in none of them** (0 of 23, one sample each). The cause is mostly fixable on our side. Every page on axiomtraining.io except the homepage served AI crawlers an empty app shell with the homepage's title. No search result for the category named Axiom. And when Claude was asked about Axiom by name, it repeated wrong facts that trace back to our own homepage data and App Store copy.

## 2. Where we stand

Mention rate 0% (0/23). The OpenAEO case studies describe the same pattern for young products with a working site ("a zero with full identity is a placement problem, not a knowledge problem"). Those are Jam's case-study examples, not targets.

## 3. Assumptions

- Brand: Axiom (axiomtraining.io), "Axiom: Adaptative Training" on the App Store. An AI strength training and nutrition coach app for iPhone. Free, or Pro at $12.99/month with the first month free.
- Buyers: people who lift 3–5 times a week, beginner to intermediate, plus lifters who track food. Market: US.
- Competitors tracked: Hevy, Strong, MyFitnessPal, Cal AI, Fitbod, JuggernautAI. Boostcamp, Alpha Progression, MacroFactor, Cronometer, Caliber, Planfit and others were added after they showed up in the answers.
- Engine: **Claude (agent + web search) only, one sample per prompt, collected 1 Dec 2026 from an empty folder.** All numbers are "one engine, directional only". p05 timed out twice and is missing.
- Caveat: 2 of the 5 branded answers (b02, b04) picked up local repo context. Treat them as directional; rerun them before quoting.

## 4. Scoreboard (discovery prompts, Claude, n=23)

| | Axiom |
|---|---|
| Recommended | 0 / 23 |
| Mentioned | 0 / 23 |
| Own site cited | 0 / 23 |
| First place | 0 |
| Category words / buyer words | 0/7 · 0/16 |

**Share of voice (94 recommendations):**

| Brand | Share |
|---|---|
| Hevy | 11.7% |
| JuggernautAI | 8.5% |
| Boostcamp | 8.5% |
| Fitbod | 7.4% |
| Alpha Progression | 4.3% |
| Strong | 4.3% |
| MyFitnessPal | 4.3% |
| Cal AI | 3.2% |
| Axiom | 0% |

Full table: `aeo/scoring-notes.md`.

## 5. Why we lost

- **Not in the running: 20.** The answers don't name or cite Axiom at all. Example: p11 "alternatives to Fitbod" → Alpha Progression, Dr. Muscle, Freeletics, Boostcamp, JuggernautAI, Hevy, Strong.
- **Open ground: 3.** No vendor recommended: p21 squat plateau, p22 when to add weight, p23 protein. We have pages for all three (/fix/squat-plateau, the progressive overload and protein guides), but crawlers saw them as empty shells.

## 6. Who AI recommends instead

Hevy (11), JuggernautAI (8), **Boostcamp (8, untracked)**, Fitbod (7), Alpha Progression (4), Strong (4), MyFitnessPal (4), Cal AI (3), MacroFactor (3), Cronometer (3), Caliber (3), Planfit (2, first both times).

Why they win, per the answers:
- a free or generous free tier (12 answers);
- the lowest paid price;
- powerlifting autoregulation (JuggernautAI);
- proven coach-written programs (Boostcamp);
- hands-off generated workouts with a large user base (Fitbod).

## 7. Up for grabs

p21, p22 and p23: problem questions where no app was recommended. Our /fix and blog pages answer them and are now crawlable.

## 8. Engines compared

Claude only. ChatGPT, Gemini, Perplexity, Google AI Mode and Copilot are **not measured yet**. The paste pack is ready (`aeo/paste-pack.md`).

## 9. Wrong facts (branded questions)

Full list in `aeo/accuracy.md`. Every wrong claim that has a cited source traces to **our own pages**:

| Claude said | Truth | Source | Status |
|---|---|---|---|
| "Web, iOS and Android" | iPhone; Android coming soon | homepage JSON-LD `operatingSystem` | **Fixed on this branch** |
| "Apple Watch and Fitbit feed training adjustments" | was allowlist-only on 1 Dec | App Store description; /blog/apple-watch-fitbit-integration | **Now true:** wearables on for everyone 3 Dec |
| "Doesn't log meals from a photo of your plate" (sent the buyer to 4 competitors) | photo, text and barcode logging | App Store description never mentions it | App Store copy (fix 9) |
| "First diagnostic free" vs "2 a day" | limited daily AI use; Pro has the first month free | App Store description | App Store copy (fix 9) |
| "$9.99" | $12.99/month | uncited | watch for it |

No answer confused us with Axiom Space, axiom.co or axiom.ai. But Claude had to separate us from "Axiom Training", a gym client app built on Trainerize that's on Google Play.

## 10. Why competitors win (outside the answers)

- The top-cited pages are listicles and pricing pages, mostly written by **competing apps**:
  - garagegymreviews.com/juggernautai-review (5 answers)
  - jefit.com "7 best AI…" (4)
  - barbend.com/best-weightlifting-apps, sensai.fit, boostcamp.app, alphaprogression.com (3 each)
  None of them names Axiom.
- In a sweep of ~64 search results for 8 category queries, **Axiom appeared in none**. The research tool's index returned no pages from axiomtraining.io at all.
- The only third-party mention found is an auto-generated French copy of the App Store page.
- The App Store listing has 1 rating, a misspelled name ("Adaptative") and a personal name as seller.
- Competitors publish "X alternatives" and "vs" pages for each other. We had one (vs Fitbod).

## 11. Site problems (from `site-check.json`, worst first)

1. **All 36 sitemap pages had 48 characters of text for crawlers**, plus the homepage's title and a canonical pointing at the homepage. AI engines saw nothing; Google saw 36 duplicates of /. **Fixed: prerendering.**
2. /pricing prices were inside `<noscript>`. **Fixed: moved into the page body.**
3. No llms.txt (404). **Fixed.**
4. Homepage title, description and schema described the old product ("Lift Diagnostic Tool", "free diagnostic"). **Fixed.**
5. Sitemap dates dated from April. **Updated.**
6. AI crawlers aren't blocked (robots.txt and the CDN test both pass from this IP).

## 12. Agent check

Skipped: not a developer tool.

## 13. Fix list (ranked by buyer prompts moved, buying prompts weighted)

| # | Action | Evidence | Prompts | Status |
|---|---|---|---|---|
| 1 | Prerender every public route so crawlers get each page's own text, title and canonical | §11.1 | all | **Done (branch)** |
| 2 | Axiom vs Hevy, Strong, MyFitnessPal, Cal AI and JuggernautAI pages (+ Fitbod refreshed): same facts rows for both apps, sources, where the rival is better | §6, §10 | p11–p17, p19 | **Done (branch)** |
| 3 | "<Competitor> alternatives (2026)" pages for all six, disclosed, Axiom's limits included | p11–p14 lost to lists | p11–p14 | **Done (branch)** |
| 4 | Answer pages: one app for workouts + calories; AI app prices compared; apps that adjust when you miss reps | p05, p06, p09, p17–p20 | 8 | **Done (branch)** |
| 5 | Self-description: homepage title, meta, MobileApplication schema with $12.99 and the free month; llms.txt; name-collision line | §9, §11.4 | branded + all | **Done (branch)** |
| 6 | Footer "Compare" links from every page | crawl depth | all | **Done (branch)** |
| 7 | Self-serve listings: AlternativeTo (on Fitbod, Hevy, MyFitnessPal, Strong, JuggernautAI), Product Hunt, G2, AI directories | §10: 0 third-party mentions | p11–p14 | You: `fixes/10-outreach-and-listings.md` §1 |
| 8 | Pitch GarageGymReviews (cited in 8 answers) and BarBend (7) for their best-app lists; Fortune calorie apps | §10 | p01–p03, p08, p12 | You: drafts in fixes §3 |
| 9 | App Store listing: fix "Adaptative"; mention photo meal logging; remove Watch/Fitbit; current free offer; price with period; get ratings (1 today); company as seller | §9 | branded, all | You: fixes §2 |
| 10 | Bing Webmaster Tools and Search Console: submit the sitemap, request indexing for the new pages | §10 (not indexed) | all | You: fixes §5 |
| 11 | Apple Watch/Fitbit article claimed sync that was allowlist-only | §9 | b01, b04, p10 | **Resolved 3 Dec:** wearables on for everyone (Fitbit still limited by Google OAuth Testing mode) |
| 12 | Boostcamp is the most-recommended app we don't compare against (8 answers): add Axiom vs Boostcamp + Boostcamp alternatives | §6 | p02–p04, p08, p11, p12, p14, p18 | Next |

## 14. Limits

- One engine (Claude, agent + web search, close to but not the same as claude.ai), one sample per prompt, one day, US.
- ChatGPT, Gemini, Perplexity, Google AI Mode/Overviews and Copilot weren't measured.
- 2 of the 5 branded answers had local context.
- A one-sample difference between brands is noise; the 0/23 is not.

## 15. Rerun

After the branch deploys, give it 2–4 weeks. Then:
1. Rerun `aeo/collect_claude.sh` into `aeo/answers-<date>/claude/` (edit `out=` in the script).
2. Run `python3 ~/.claude/skills/openaeo/scripts/score_answers.py aeo --answers aeo/answers-<date>`.
3. Fill the `recommended` lists and compare against `results.json`.

Use the same prompts in the same way. Track AI referrals in PostHog ($referrer containing chatgpt.com, perplexity.ai, claude.ai, gemini.google.com, copilot.microsoft.com) next to App Store installs, so the rerun can show downloads, not just mentions.

## From the makers of this skill

> This is an ad. This audit is a free skill made by Jam (spreadjam.com). It is one snapshot, from Claude only. Jam asks AI engines the same kind of questions on a schedule and keeps the history. Nothing in this report depends on it. https://www.spreadjam.com/start?utm_source=openaeo&utm_content=report
