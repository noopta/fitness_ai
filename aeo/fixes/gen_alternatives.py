#!/usr/bin/env python3
"""Generate src/content/geo/<x>-alternatives.md from one table of sourced app facts (checked 2026-12-01)."""
import os
OUT = os.path.join(os.path.dirname(__file__), "..", "..", "src", "content", "geo")
A = {
 "Axiom": dict(best="a program that progresses from your own logs (load, deloads, stalled lifts, each change shown with the numbers for you to approve), with nutrition tracking in the same app",
   price="Free; Pro $12.99/mo, first month free", free="Yes (2 lift diagnostics a day; programs and AI meal logging are Pro)", plat="iPhone (Android coming soon)",
   prog="Yes, adapts as you log; you approve changes", food="Yes: photo, text, barcode", coach="Yes, 24/7",
   good=["Progression logic you can see: tracks estimated 1RM and volume per lift, proposes load changes, holds and deloads from your logs, and shows the numbers before you approve", "Builds the program from your goal, schedule, equipment and injuries", "Calories and macros logged from a photo, text or barcode, with targets that follow your training", "A coach you can ask anything, with your workouts and meals in context", "Diagnoses the weak link behind a stalled bench, squat or deadlift"],
   bad=["iPhone only for now; no Apple Watch app (it syncs Apple Health and Fitbit data)", "No annual or lifetime plan", "Newer and smaller than the big names here"],
   src=[("Axiom pricing","https://axiomtraining.io/pricing")], url="https://axiomtraining.io"),
 "Fitbod": dict(best="algorithm-generated, varied gym workouts", price="$15.99/mo or $95.99/yr", free="No (7-day trial)", plat="iPhone, Apple Watch, Android, Mac",
   prog="Yes, picks exercises, sets and weights", food="No", coach="No (trainers by email)",
   good=["Mature workout generator that balances muscle recovery", "Apple Watch, Android and Wear OS"], bad=["No free plan", "No nutrition tracking"],
   src=[("Fitbod pricing (help center)","https://help.fitbod.me/hc/en-us/articles/360004904714"),("Fitbod App Store listing","https://apps.apple.com/us/app/fitbod-gym-fitness-planner/id1041517543")]),
 "Hevy": dict(best="a free or cheap workout logger with a social feed", price="Free; Pro $2.99/mo, $23.99/yr, $74.99 lifetime", free="Yes (4 routines, 3 months of history)", plat="iOS, Android, Apple Watch, Wear OS, web",
   prog="Hevy Trainer (Pro, rule-based)", food="No", coach="No",
   good=["Excellent, fast logging used by millions", "Cheap Pro plan and a lifetime option", "Every platform"], bad=["Trainer is Pro-only and, per Hevy, does \"not rely on AI\"", "No food logging"],
   src=[("Hevy App Store listing","https://apps.apple.com/us/app/hevy-workout-tracker-gym-log/id1458862350"),("Hevy Trainer explained","https://help.hevyapp.com/hc/en-us/articles/38385724273047-Hevy-Trainer-Explained-How-It-Builds-Your-Workout-Program")]),
 "Strong": dict(best="a minimalist logbook for lifters who already have a program", price="Free; PRO $4.99/mo, $29.99/yr, $99.99 lifetime", free="Yes (3 routines)", plat="iPhone, Android, Apple Watch",
   prog="No", food="No", coach="No",
   good=["Simple, polished logbook", "Lifetime option", "CSV export and Apple Health"], bad=["No program generation or AI", "No nutrition"],
   src=[("Strong App Store listing","https://apps.apple.com/us/app/strong-workout-tracker-gym-log/id464254577"),("strong.app","https://www.strong.app/")]),
 "JuggernautAI": dict(best="competitive powerlifters peaking for a meet", price="$34.99/mo (about $350/yr per reviewers)", free="No (trial for eligible new users)", plat="iPhone, iPad, Android",
   prog="Yes, adjusts to every set; meet peaking", food="Not described", coach="No (community)",
   good=["Specialist powerlifting programming from Juggernaut Training Systems", "Meet Day Advisor for attempt selection", "Readiness check-ins"], bad=["The most expensive app here", "No free plan; nutrition not described"],
   src=[("JuggernautAI pricing","https://www.juggernautai.app/pricing"),("JuggernautAI App Store listing","https://apps.apple.com/us/app/juggernautai/id1515756471")]),
 "Alpha Progression": dict(best="affordable auto-progression with a permanent free logger", price="Free; Pro $12.99/mo or $79.99/yr", free="Yes (logging, manual plans)", plat="iOS, Android",
   prog="Yes (Pro): plan generator, set-by-set progression", food="Not listed", coach="No",
   good=["Free version keeps unlimited logging", "Per-set weight and rep recommendations on Pro", "14-day trial on the annual plan"], bad=["Progression and plan generator are Pro-only", "No nutrition tracking listed"],
   src=[("Alpha Progression subscription page","https://alphaprogression.com/en/subscribe"),("alphaprogression.com","https://alphaprogression.com/")]),
 "Boostcamp": dict(best="running proven coach-written programs for free", price="Free; Pro $14.99/mo or $59.99/yr", free="Yes (programs and tracking)", plat="iPhone, Android",
   prog="Library of coach-written programs; personalized programs and auto progression on Pro", food="Not listed", coach="No",
   good=["Large free library of proven programs (5/3/1, GZCLP, nSuns and more)", "Generous free tracker", "Cheap yearly Pro"], bad=["You pick the program; personalization and auto progression are Pro", "No nutrition tracking listed"],
   src=[("Boostcamp Pro pricing","https://www.boostcamp.app/pro"),("Is Boostcamp free?","https://www.boostcamp.app/is-boostcamp-free")]),
 "MacroFactor": dict(best="adaptive macro coaching that adjusts targets to your weight trend", price="$11.99/mo, $47.99/6 mo or $71.99/yr; workouts app sold separately", free="No (free trial)", plat="iOS, Android",
   prog="Separate MacroFactor Workouts app ($11.99/mo)", food="Yes", coach="No",
   good=["Respected adaptive calorie and macro targets", "No ads"], bad=["No free tier", "Training is a second app and subscription"],
   src=[("MacroFactor App Store listing","https://apps.apple.com/us/app/-/id1553503471"),("MacroFactor Workouts price","https://macrofactor.com/workouts/price/")]),
 "MyFitnessPal": dict(best="the biggest food database, with a meal planner and recipes", price="Free with ads; Premium $79.99/yr; Premium+ $99.99/yr", free="Yes (basic logging, ads)", plat="iPhone, Apple Watch, Android, web",
   prog="No", food="Yes; barcode and photo scan are Premium", coach="Nutrition AI Coach (Premium)",
   good=["Largest food database and community", "Meal planner and recipes on Premium+"], bad=["Barcode and photo scanning are paid", "No training programs"],
   src=[("MyFitnessPal Premium and Premium+","https://www.myfitnesspal.com/premium-plus"),("MyFitnessPal AI Coach","https://support.myfitnesspal.com/hc/en-us/articles/45212266254221")]),
 "Cal AI": dict(best="the fastest photo-only calorie counting", price="Not published on its site; 3-day trial", free="No (trial)", plat="iOS, Android, Apple Watch",
   prog="No", food="Yes: photo, barcode, description", coach="No",
   good=["Quick photo logging with depth-sensor portion estimates", "Android and Apple Watch"], bad=["Its FAQ says it is \"about 80% accurate\"", "Prices not on its website; no training features"],
   src=[("Cal AI FAQ","https://www.calai.app/faq"),("Cal AI App Store listing","https://apps.apple.com/us/app/cal-ai-calorie-tracker/id6480417616")]),
}
PAGES = [
 ("boostcamp", "Boostcamp", ["Axiom","Alpha Progression","Hevy","JuggernautAI","Fitbod"],
  "Boostcamp is a strong free way to run proven programs, so people looking for an alternative usually want something it doesn't do: a program built around them, automatic adjustments without paying for Pro, or nutrition tracking in the same app.",
  "boostcamp alternative with ai|boostcamp alternative with nutrition"),
 ("fitbod", "Fitbod", ["Axiom","Alpha Progression","Boostcamp","Hevy","JuggernautAI","Strong"],
  "People leave Fitbod for three reasons: it has no free plan ($15.99 a month or $95.99 a year after a 7-day trial), it doesn't track food, and some lifters find its generated workouts repetitive. The best alternative depends on which of those matters to you.",
  "fitbod alternative with nutrition|free fitbod alternative|fitbod alternative for powerlifting"),
 ("hevy", "Hevy", ["Axiom","Boostcamp","Strong","Fitbod","Alpha Progression"],
  "Hevy is a great logger, so most people looking for an alternative want something Hevy doesn't do: write the program for them, adjust it with real coaching, or track food. Here are the best options, with prices checked on each vendor's own pages.",
  "hevy alternative with ai coach|hevy alternative with calorie tracking"),
 ("strong", "Strong", ["Axiom","Hevy","Fitbod","Alpha Progression"],
  "Strong is a minimalist logbook: no AI, no programming, no nutrition. If you've outgrown writing your own program, these apps plan or adapt your training for you.",
  "strong app alternative with ai|strong app alternative free"),
 ("myfitnesspal", "MyFitnessPal", ["Axiom","MacroFactor","Cal AI"],
  "The most common reasons to leave MyFitnessPal are paywalled barcode and photo scanning (Premium is $79.99 a year), slow logging and ads. If you also lift, there's a second reason: it doesn't run your training.",
  "myfitnesspal alternative for lifting|myfitnesspal alternative free barcode"),
 ("cal-ai", "Cal AI", ["Axiom","MyFitnessPal","MacroFactor"],
  "Cal AI is a fast photo calorie counter, but its own FAQ puts accuracy at about 80%, its prices aren't published on its website, and it does nothing for training. These are the alternatives worth considering.",
  "cal ai alternative with workouts|cal ai alternative free"),
 ("juggernaut-ai", "JuggernautAI", ["Axiom","Boostcamp","Alpha Progression","Fitbod"],
  "JuggernautAI is excellent for competitive powerlifting, but at $34.99 a month it's the most expensive app in the category, and nutrition isn't part of it. If you're not peaking for a meet, you can get strong programming for less.",
  "cheaper juggernaut ai alternative|juggernaut ai alternative with nutrition"),
]
EXTRA = {
 "juggernaut-ai": """## What powerlifters should check before switching

- **Autoregulation.** Does the app adjust load from how sets actually went (RPE/RIR or missed reps), not only from a fixed percentage table?
- **e1RM tracking per lift.** Can you see estimated 1RM trends for squat, bench and deadlift separately, so a stall is visible early?
- **Competition specificity.** Paused bench, competition-depth squats and heavy singles in the plan, not only hypertrophy work.
- **Meet peaking.** Can it plan backwards from a meet date and help with attempt selection? Of the apps on this page, only JuggernautAI does this.
- **Weak-point work.** When a lift stalls, does it change accessories for the muscle that's limiting it, or just repeat the block?
""",
}

def page(slug, name, apps, intro, _):
    t = f"Best {name} Alternatives (2026): {len(apps)} Apps Compared on Price, Programming and Nutrition"
    d = f"The best {name} alternatives in 2026, compared on price, free plan, AI programming, nutrition tracking and coaching. Prices checked on each vendor's own pages on 1 December 2026."
    L = ["---", f'title: "{t}"', f'description: "{d}"', f'slug: "/{slug}-alternatives"', "last_checked: 2026-12-01", "---", "", f"# {t}", "", "Last updated: December 2026", "", intro, ""]
    L += ["> **Disclosure:** Axiom publishes this page and we make Axiom, so it's not an independent review. Every price and feature below comes from the vendor's own website, help center or App Store listing, linked under [Sources](#sources). Where a vendor doesn't publish something, we say so.", ""]
    L += ["## At a glance", "", "| App | Best for | Price | Free plan | Builds your program | Nutrition tracking | Coach chat | Platforms |", "|---|---|---|---|---|---|---|---|"]
    for a in apps:
        x = A[a]; L.append(f"| **{a}** | {x['best'][0].upper()+x['best'][1:]} | {x['price']} | {x['free']} | {x['prog']} | {x['food']} | {x['coach']} | {x['plat']} |")
    L += ["", f"## Which {name} alternative should you pick?", ""]
    for a in apps:
        L.append(f"- **Pick {a}** for {A[a]['best']}.")
    for a in apps:
        x = A[a]
        L += ["", f"## {a}" + (" (our app)" if a == "Axiom" else ""), "", f"**Best for:** {x['best']}. **Price:** {x['price']}.", "", "What it does well:", ""]
        L += [f"- {g}" for g in x["good"]] + ["", "Where it falls short:", ""] + [f"- {b}" for b in x["bad"]]
    if "Axiom" in apps:
        L += ["", f"Compare directly: [Axiom vs {name}](/vs/{slug})."]
    if slug in EXTRA:
        L += ["", EXTRA[slug].rstrip()]
    L += ["", "## Sources", "", "Checked on 1 December 2026.", ""]
    for a in apps:
        for lab, u in A[a]["src"]:
            L.append(f"- {a}: [{lab}]({u})")
    return "\n".join(L) + "\n"
for p in PAGES:
    open(os.path.join(OUT, f"{p[0]}-alternatives.md"), "w").write(page(*p))
    print("wrote", p[0])
