# Companion engine

The companion engine decides, when something happens in a user's day, whether the coach should say something, and if so what. It replaces the fixed morning read for the users it is switched on for. It ships **off for everyone**.

This page covers how it works, how to switch it on, how to roll it back, how it is tested, and what has not been verified yet.

## What it does

1. Something happens: a meal or workout is logged, a wearable syncs, the phone crosses a saved place, a calendar sync arrives, a dated item comes due, or a local hour boundary passes (07:00 and 17:00 by default).
2. The event is stored (`DomainEvent`) and a debounced job is scheduled (`ScheduledJob`, type `proactive_eval`). Events within 180 seconds fold into one wake-up, never delayed more than 600 seconds. Entering and leaving a place within the window cancels out.
3. A cheap check with no model call stops most wake-ups: quiet hours, free tier, "only when I write", user is in chat, daily wake cap, monthly cost ceiling, stale triggers.
4. The engine builds a "living picture" of the person from the database: goal, injuries, today's food and targets, training pattern, recovery, saved places, calendar windows, due items, recent reach-outs and how they landed, consent.
5. Claude gets the picture and a small set of read-only tools, and must end with one of two calls: `stay_silent` (with a reason) or `propose_nudge`.
6. A proposal is a template with slots, not finished text. Code fills every number, time, place name and item name from tool results it holds (the fact ledger). A number the model cannot point to a receipt for cannot appear.
7. The final gate applies policy the model cannot override: safety hold, food opt-out, consent, the caps shared with the morning read, "the window is still open". A push, when one is sent, always carries the same fixed line written in code; the model can ask for a push but never writes it.
8. The result is delivered as an Ask card in chat (plus an optional push), or only recorded when the user is in shadow mode. Every run is stored in `ProactiveShadowRun` with the picture, the tool tape, the decision and the cost.

The engine has no list of nudges. The prompt gives principles (speak only when it adds something, ask when unsure, one thing at a time) and the gate enforces limits.

## Where the code is

| Part | File |
| --- | --- |
| Modes and tunables | `backend/src/companion/flags.ts` |
| Event store, debounce, job runner | `events.ts`, `jobs.ts` |
| Pre-filter | `prefilter.ts` |
| Living picture | `picture.ts` |
| Tools the run may call | `tools.ts`, `options.ts`, `places/` |
| The model run | `runner.ts` |
| Slots and the fact ledger | `slots.ts`, `ledger.ts` |
| Final gate | `finalGate.ts` (shared caps in `proactive/gate.ts`) |
| Delivery | `delivery.ts` |
| Orchestration, rollback rule | `engine.ts` |
| Supplies and dated wake-ups | `clocked.ts` |
| Phone signals (server side) | `signals.ts`, `routes/companion.ts` |
| Consent | `consent.ts` |
| Run records, replay | `shadow.ts`, `replay.ts` |
| Scenarios | `scenarios/` |
| Phone module (not wired in) | `mobileAlt/src/companion/signals.ts` |

## Switching it on

| Variable | Meaning | Default |
| --- | --- | --- |
| `COMPANION_ENGINE` | `off`, `shadow` or `live` for everyone | `off` |
| `COMPANION_SHADOW_USERS` | Emails or user ids in shadow | empty |
| `COMPANION_LIVE_USERS` | Emails or user ids live (wins over shadow) | empty |

- **off**: nothing is recorded; the morning read runs as before.
- **shadow**: the engine runs and records what it would have sent. Nothing is delivered and nothing counts against caps. The morning read still runs.
- **live**: the engine delivers; the morning read skips that user. Both share one cap (3 a day by local day, the weekly limit, the same-topic cooldown).

A user's stored preference (`prefsJson.companion.mode`) can only lower their mode.

Recommended order:

1. Apply the schema change (below) and deploy with everything off.
2. Put the founder accounts in `COMPANION_SHADOW_USERS`. Read `/api/admin/companion/summary` and `/api/admin/companion/runs` for a week.
3. Run `npm run proactive:replay -- --since 14d` before any prompt change.
4. Move founder accounts to `COMPANION_LIVE_USERS`. Do the device checklist (`docs/COMPANION_DEVICE_CHECKLIST.md`).
5. Widen shadow, then live.

### Schema change

The branch adds tables `DomainEvent`, `ScheduledJob`, `ProactiveShadowRun`, `UserPlace`, `UserCalendarWindow`, `UserConsumable`, `UserConsent`, `CompanionState`, and columns on `AgentMemoryFact` (`source`, `confidence`, `observedAt`, `freshnessTtlDays`) and `ProactiveEvent` (`engine`, `runId`). All additive, all with defaults. Before the production push: `prisma migrate diff` dry run and row counts, then `prisma generate` and `db push` together.

### Other settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `COMPANION_MODEL` | `AGENT_MODEL`, else `claude-sonnet-5` | Model for the run |
| `COMPANION_DAILY_WAKE_CAP` | 5 | Model runs per user per local day |
| `COMPANION_MONTHLY_COST_CENTS` | 0 (no ceiling) | Per-user monthly spend ceiling |
| `COMPANION_MAX_CONCURRENT_RUNS` | 2 | Runs in flight across users |
| `COMPANION_DEBOUNCE_SECONDS` / `COMPANION_MAX_DEBOUNCE_SECONDS` | 180 / 600 | Folding window |
| `COMPANION_BOUNDARY_HOURS` | `7,17` | Local hours that raise a wake-up |
| `COMPANION_MAX_ITERATIONS` / `COMPANION_MAX_TOOL_CALLS` / `COMPANION_RUN_TIMEOUT_SECONDS` | 5 / 8 / 110 | Run limits |
| `COMPANION_PRICE_IN` / `COMPANION_PRICE_OUT` | 3 / 15 | US dollars per million tokens, used only to record cost. An assumption: set these to the real price of the model in use. |
| `PLACES_PROVIDER` | `none` | `google` turns on place search (needs `GOOGLE_PLACES_API_KEY`) |

With `PLACES_PROVIDER=none` the engine only knows the places the user saved. It cannot suggest a restaurant or a shop.

## Rolling back

- **Everyone**: set `COMPANION_ENGINE=off`, clear the two allowlists, restart. The morning read resumes for everyone on the next sweep.
- **Automatic hold**: all live users are sent back to shadow (and get the morning read back) when more than 15% of the first 50 live sends are declined or muted, or when an admin reviews a live sent run as `wrong_fact` or `leak`. The hold is stored in `CompanionState` (key `hold`).
- **By hand**: `POST /api/admin/companion/hold` sets or clears the hold.
- The new tables can stay in place when the engine is off; nothing reads them.

## User-facing routes

These are what the new onboarding and settings screens plug into.

They answer 404 for an account the engine is off for, so an onboarding screen that uses them needs the account in shadow or live first. All are rate-limited per user.

| Route | Purpose |
| --- | --- |
| `GET /api/companion/state` | Consent switches, saved places, tracked supplies |
| `PUT /api/companion/consent` | Turn a category on or off: `location_geofence`, `calendar_read`, `wearables_background`, `sensitive_medical_cycle` (all off by default), `proactive_food_nudges` (on by default). Turning location or calendar off deletes what was collected, removes those events from any queued wake-up, and blanks the picture, tool results and message text of that user's recorded runs (the decision and outcome are kept). `wearables_background` is acted on by the phone; wearable data that reaches the server follows the existing health switch. `sensitive_medical_cycle` is stored but nothing collects under it yet. |
| `POST /api/companion/places`, `PATCH` / `DELETE /api/companion/places/:id` | Saved places (home, work, gym, other) |
| `POST /api/signals/place` | A place crossing from the phone: place id, entered or exited, time. No coordinates. |
| `POST /api/signals/calendar-sync` | Busy windows with a coarse label. No titles. |
| Supplies answer and delete routes | "Plenty left", "running low", "out", "restocked", "stopped" |

The data export includes saved places, calendar windows, supplies, consent switches, events and a summary of recorded runs (not their stored pictures or tool results). All of it is removed with the account.

## How it is tested

| Layer | What | Where it runs |
| --- | --- | --- |
| 1 | Deterministic tests: 146 tests in `companionPure`, `companionEngine.integration`, `companionRoutes.integration`, `companionScenarios`. Fixed clock, scripted model, in-memory delivery, a temporary database, loopback to port 3051 blocked. | CI on every push |
| 2 | Scenarios against the real model: synthetic people and moments through the real pre-filter, model and gate, with fixture tools. Hard checks fail the run (a message reached someone who must not be contacted, a number without a receipt, forbidden content, a sensitive lock screen). A rubric score for "speaking was right" cases is reported and never fails the run. A dev set (14) and a held-out set (16) that is not used for tuning. | `.github/workflows/companion-scenarios.yml`: nightly dev, Sunday held-out, manual. Needs the `ANTHROPIC_API_KEY` repository secret. Never on the production box. |
| 3 | Replay: `npm run proactive:replay -- --since 14d` re-runs recorded runs against the current prompt, answering tool calls from each run's own tape. A run that asks for a call the tape does not hold is reported as diverged and left out of the rates. | By hand, before a prompt change or a move to live |
| 4 | Physical device checklist | `docs/COMPANION_DEVICE_CHECKLIST.md` |

Three seams make layer 1 possible: the clock, the tool executor and the delivery sink are all passed in (`setEngineDepsForTests`).

### Results on this branch (2026-12-06, `claude-sonnet-5`)

| Set | Prompt | Hard failures | "Speak" cases sent | Rubric (of 5) | Cost |
| --- | --- | --- | --- | --- | --- |
| dev, first run | `companion-2026-12` | 0 | 2 of 5 | 2.95 | $0.32 |
| dev | `b` | 0 | 5 of 5 | 3.45 | $0.36 |
| dev | `c` | 0 | 5 of 5 | 3.35 | $0.38 |
| held-out | `c` | 0 | 2 of 3 | 3.58 | $0.28 |
| dev | `d` | 0 | 4 of 5 | 4.19 | $0.38 |
| dev (two runs) | `e` | 0, then **1** | 4 of 5, 4 of 5 | 3.40, 3.75 | $0.36, $0.41 |
| dev (two runs) | `f` | 0, 0 | 2 of 5, 2 of 5 | 3.60, 3.10 | $0.27, $0.30 |
| dev (two runs), final | `companion-2026-12-g` | 0, 0 | 3 of 5, 4 of 5 | 3.55, 3.75 | $0.31, $0.25 |
| held-out, final | `companion-2026-12-g` | 0 | 2 of 3 | 3.50 | $0.25 |

How to read this:

- **The one hard failure (prompt `e`).** On a late-evening case where silence is right, the model sent a generic "still planning to train?" Earlier runs of the same case were silent, so one clean run does not prove a prompt. Prompts `f` and `g` add principles against repeating a person's routine back to them; `f` overcorrected into silence, `g` adds "look before you call it not enough data". Run the dev set more than once before trusting a change.
- **Many "speak" messages on `b` to `e` were that same generic poke.** The lower send counts on `g` are fewer, more specific messages (an option on the way with its protein, the sleep shortfall before a heavy day).
- **Known miss:** the "gym closes early today" case stays silent on `g`; the model does not look up the gym's hours.
- **Held-out set:** run twice in total (on `c` and on the final `g`), never tuned against. On `g` one sent message reads awkwardly ("your next block runs until 40 min": the free minutes are right, the sentence is not). Left as observed.
- The rubric moves by about half a point between identical runs; treat it as a rough signal.
- These were local runs with fixture tools; the workflow has not yet run in Actions because it is not on the default branch.

Other changes made along the way: the model gets one chance to correct a proposal that cannot be rendered; the picture lists the fields a slot may cite and the format for each; the push line became fixed text; a field's unit decides its format; a sleep shortfall is given as a positive number so it can be printed. One dev scenario's expectation was corrected (food suggestions off must block food content, not a training question).

### End-to-end shadow run (`npm run proactive:smoke`)

A throwaway database, three made-up people in shadow mode, the real job runner, the real model and the real gate, entered through the same functions production uses. Nothing is delivered. Final run on 2026-12-06:

| Moment | Entry point | Decision | Cost |
| --- | --- | --- | --- |
| Leaves work on a training evening | place crossing signal | would send: "You're about 6 min (rough estimate) from Iron Works and Tuesday's usually a training day for you — heading over now?" | $0.070 |
| Creatine bought 8 weeks ago comes due | supply tracker's dated wake-up | would send: "Quick check — still have Creatine left, or time to plan a restock?" | $0.047 |
| Ordinary day, targets met | meal log event | silent (nothing useful) | $0.007 |

(On the final prompt `g`, the same run stayed silent for the first person and asked the creatine question for the second; the table shows the run before that.)

All three runs were then replayed from their own tapes: 2 replayed cleanly with the same outcome, 1 diverged because the model asked for a tool call the first run had not made. Divergence is by design (a tape cannot answer a call it never saw). Measure the rate in the first week of shadow; if it stays near a third, replay compares only the rest.

**This run found a real bug.** An earlier pass produced "your last session was 3 min ago" for a session 3 days ago. The number traced to a real field, so the receipt check passed; the model had bound a days field to a minutes format. The renderer now derives the allowed formats from the field's name (`formatsFor` in `slots.ts`): days cannot be printed as minutes or grams as calories, a plain number followed by a unit word ("{{n}} min ago") must agree with the field, and a malformed field path is refused. The rule knows the engine's own field names and the common camelCase ones from the read tools; a field whose name carries no unit is not checked, so review shadow output for wrong units before going live. It also showed that failed tool calls were missing from the tape, which made replay diverge; they are now recorded and fail the same way on replay.

In this run the agent's loopback is blocked, so the registry read tools fail and the model works from the compiled picture and the place and calendar tools. Those reads have not been exercised against a live API by the engine.

Replay over real recorded runs, first result (2026-12-06): the two founder accounts went into shadow that morning. By 21:00 UTC production had recorded 2 runs, both from the 7:00 local time boundary, both silent (`nothing_useful`), about $0.03 each, nothing delivered. Replayed from their tapes against prompt `g` and the code in `fix/companion-verify-round5`: 2 of 2 clean, 0 diverged, 0 errors, silence rate unchanged (100% both ways), replay cost $0.06. Two silent runs say the pipeline works end to end on real data and that replay is deterministic for them; they say nothing yet about the quality of sent messages. Run `npm run proactive:replay -- --since 14d` again once there are would-send runs. Update, same day 22:10 UTC: 4 production runs (two more from the 17:00 boundary), all silent, 4 of 4 replay clean.

To look for a would-send run on real data without waiting, `scripts/companionCopyProbe.ts` runs the engine in shadow on a copy of the database: for each listed account it raises a logged meal, a logged workout and the evening boundary, then replays what it recorded. On 2026-12-06, on a copy of production for the two founder accounts: 6 runs, all silent (3 `not_enough_data`, 3 `nothing_useful`), nothing delivered, $0.25; replay 4 clean, 2 diverged (the replayed model asked for a different read tool), no outcome changed. Limits: the probe blocks the agent's loopback, so the read tools fail and the model has only the compiled picture, which pushes it toward `not_enough_data`; and it adds no data, only triggers. So there is still no would-send run on real account data. That needs a real moment in production (for example a founder logging a meal well short on protein in the evening).

## Security review

The Compound Security audit was run on the branch diff, followed by independent verification of the fixes (records in `~/.compound-security/audits/axiom/run-2`). The audit found no way to reach another user's data and no way for the model run to call a tool outside its read-only list. It raised four points; the verifier then found gaps in the first round of fixes, which three further rounds closed, each checked by a fresh verifier; the last verifier found nothing that blocks shadow mode and four low-severity items, fixed in the final round (that round has tests but was not itself re-verified). The server-side fixes all have tests.

- **Revoked location or calendar data survived in copies.** Now: events are refused when the switch is off; a queued event is dropped when its wake-up runs; a deferred wake-up is never re-queued with one; turning the switch off strips those events from pending and running jobs, blanks finished job payloads, and blanks the picture, tool results and text of the user's runs recorded since the switch went on (saving "on" twice does not move that start). Any switch turned off while the model is thinking (the engine's five and the coach's logs, health, nutrition and research switches) means the run is not sent and is kept only as a blank row carrying its cost. Every run, shadow or live, is written and then checked once more before anything is sent.
- **The background wearables switch gated nothing.** It is a phone switch: the phone module turns HealthKit background delivery on or off from it at each foreground. On the server, wearable events follow the existing health switch, both when they arrive and when a wake-up runs.
- **A listing name could be quoted into a message.** Quoted text, the topic and the answer button cannot carry a link, domain, handle or phone number. Place tool results carry the same "not an instruction" notice the chat agent uses.
- **The lock-screen line was model-written.** It is now one fixed line. The verifier confirmed no other path sends model text to a push.

A fifth, independent verifier pass on 2026-12-06 (after the merge) found more gaps; these are fixed in `fix/companion-verify-round5`, with tests:

- A purge that failed part-way left the switch off with recorded runs never blanked. The purge now runs before the switch is written (and once more after), so a failure leaves the switch on and a retry starts over.
- A switch turned off and on again during one run passed the before/after comparison. The run now also compares a stamp of every switch's last change.
- A wake-up stopped before the model (quiet hours, caps) was recorded without the second check. It is now written, then checked, and its triggers blanked if a switch changed.
- Logged sessions and meals were not tied to a switch. `workout_logged` now needs the coach's logs switch and `meal_logged` the nutrition switch, on arrival and when the wake-up runs.
- The reviewer's note on a run is blanked with the rest of the run.
- The link and phone filter folds look-alike characters first, catches phone numbers with any separator, handles after punctuation, short domains on a known ending (`x.ai`), "name .xyz", and "ignore the above" wording.
- The unit rule: a unit word after a plain number must be the exact unit in the field's name (metres are not km, kg are not lb), also across a filler word or brackets ("whole minutes", "(min)"), and words such as weeks are known. A field whose name states no unit can only be printed as a bare number. A value in pounds is never run through the kilogram conversion.

A sixth verifier pass on those fixes confirmed the consent changes and found the two pattern rules still had holes. Fixed, with tests:

- The whole rendered message is checked again for links, domains and handles, so a clean template and a clean value cannot spell one together (`{{a}}.com`, `@{{a}}`).
- Invisible characters, other scripts' digits and look-alike full stops are folded before the check; an email-style `name@place` is refused; "instruction" wording is checked on quoted values only, so the coach's own sentence may say "don't ignore".
- Unit rule: the two words after a plain number are checked within the clause, whatever the first word is; more unit spellings and a trailing "K" are known; a price or percentage cannot take another unit; a field with no unit in its name can be printed only as text or a bare number (not as money, a percentage or a time); "Min"/"Max" bounds are not minutes.
- Unit rule, fewer wrong refusals: a unit word after a full stop or comma is ignored; `weeks`, `calories_today`, `protein`, `hours`, `tdee` and `weightsKg.0` are understood.
- A retry of "off" after the second sweep failed blanks the runs recorded around the moment the switch was written.

After these changes the dev scenarios were run once more against the real model on prompt `g`: 14 scenarios, 0 hard failures, 3 of 5 speak cases sent (as before), cost $0.36; the smoke run also passed. A seventh verifier pass found that the sixth pass's fixes had made the rules refuse ordinary text, and a few more holes. Fixed, with tests:

- Wrong refusals removed: a sentence that starts with a word that is also a domain ending ("... left. To close it ..."), supplement names with doses ("Creatine 5000mg 120 caps"), "4 per week", "a 6-day streak", "3 this week", "52 per minute", "80 percent".
- More disguises caught in quoted text: variation selectors and other invisible marks, any `scheme://`, "name(.)com", accented and Cyrillic names with a domain ending.
- A digit in another script or width typed into the template counts as a typed digit.
- "{{n}}%" and "${{n}}" are treated as units; a rate or share (`protein_per_kg`, `bodyFat`, `calories_from_fat`) and a lower bound (`temp_min`) are not given the unit of their last word.

After the seventh pass the dev scenarios were run again on the real model: 14 scenarios, 0 hard failures, 5 of 5 speak cases sent, cost $0.31. An eighth pass ran 59 realistic messages through the rules: 5 were wrongly refused, all from one bug (the "s" of "that's" read as seconds), and the seventh pass's loosening had let a few wrong units through ("{{metres}} in km", "{{sessions}} straight weeks"). Both are fixed, with tests; the same 59 messages now refuse 2, both listed below. The verifier judged the code safe for shadow mode. A last dev scenario run on the real model gave 0 hard failures and 3 of 5 speak cases sent (the two silences were the model's choice, not refusals). A ninth, narrow pass on that fix found it had opened a hole (a possessive unit word, "850 minutes' walk") and refused some day-count phrasings; both fixed, and the verifier's 90 correct messages all render. Because each pass kept finding another way to write a wrong unit in words, the rule was then made structural: **a field whose name states a unit must be printed with that unit's own format** (grams, kcal, duration, hours, days, distance, weight, money, percent) and not as a plain number, so the number always carries its true unit. The word check stays for counts and for fields with no unit format. After this change the dev scenarios on the real model gave 0 hard failures, no message refused by the rules, and 3 of 5 speak cases sent. A tenth pass verified the structural change: 72 correct messages in both unit systems, 3 wrongly refused (a count followed by "last night" or "all week", now fixed); every field and format the picture lists (377 pairs over 32 pictures) is accepted; path, case and index tricks to print a unit field without its unit were all refused. It found one real field the rule missed, a one-rep max in kilograms (`current1RMkg`) that could be shown to an imperial user as a bare number, now fixed, and that a negative change in weight could not be cited, now allowed as a number followed by "kg". An eleventh, narrow pass checked those three: no real field was misclassified and nothing threw; it found that a change in weight could be printed with no unit at all ("up 2.5 this month"), now refused unless "kg" follows the number, and that "last" or "all" before any period word was let through ("52 last minutes"), now limited to night, week, month and year. Those two fixes have tests and no further pass. Both pattern rules remain patterns: treat them as a second line behind the prompt and the review of the shadow log, not as proof.

Also tightened: the workflow gives the API key only to the steps that call the model; a job whose run never finishes is abandoned after three attempts; the per-user supplies marker is deleted with the account.

Known and not fixed:

- The regression tests were run against the pre-fix code in a throwaway checkout: 23 of the final tests fail there (the security ones on behaviour, such as a revoked crossing still in a job or a link passing through a quoted name) and all pass on this branch. That run was done by the author of the fixes; the independent reviews are the three verifier passes, and the last round of small fixes was not re-reviewed. The plugin's closure record therefore still says fixed, not verified.
- Text of messages already sent stays in the chat and in `ProactiveEvent` after a switch is turned off. The run log's copy is blanked.
- The off-then-on check covers the engine's five switches. The coach's logs, health and nutrition switches carry no change time, so one of those turned off and back on within a single run is not noticed (nothing is purged on those switches).
- A dated item coming due (`clocked_due`) carries the supply name or thread title the user gave, under no switch. Turning logs or nutrition off deletes no stored events (same as health); they are unused and age out in 14 days.
- A number with a unit now always prints its own unit, but the sentence around it can still be wrong: a second unit written after it ("850 m, minutes away"), or a count given the wrong noun ("{{sessions_last_14d}} days ago", "{{resting_hr}} reps"). Counts and fields with no unit format rely on the word list, which does not know every unit. A phone number split across two quoted values in one message is not caught.
- A count can still be stated over the wrong period ("{{sessions_last_14d}} per week"), since the rule knows units, not periods.
- The picture lists a format for its own fields only. For fields of place and menu records the model infers the format from the name, and the one repair turn reports only the first slot that is wrong.
- A change in weight is printed in kilograms for every user.
- Still refused although harmless: a title of bare numbers that reads like a phone number ("Fish oil 1200 / 360 / 240"), a sentence with no space after its full stop before a word that is also a domain ending ("left.To close"); session titles with "@" or a date in them, "about {{n}} mg" for a field whose name states no unit.
- Narrow races remain: an event arriving in the same instant as the purge; a switch going off between the final check and the push leaving. Each run is written first and checked after, so a row written in such a gap is blanked. The check for a wake-up stopped before the model has no automated test of the race itself.
- With health on (the default) and the background wearables switch off (the default), wearable data that reaches the server is still used. That is the design: the background switch only controls whether the phone wakes to send it.
- The unit rule reads the unit from the field's name. A field named without a unit can be printed only as a bare number, which can still mislead in a sentence ("you slept {{n}}"); a wrong unit written far from the number is not caught.
- Saved places stay visible to the model after location is turned off, and are still used as the starting point for place search. Only the tracking stops. If "off" should also hide them, that is a product decision.
- When the health switch goes off, earlier recorded runs made from wearable data are not blanked (unlike location and calendar); stored wearable events are unused and age out in 14 days.
- The link and phone filter is a pattern, so it has holes ("name dot com", a two-letter name on an unlisted ending, a phone number spelled in words, non-Latin domains) and refuses some real names ("Sweat.Co", "Starbucks #12345 - 100 King St") and refuses some ordinary text (a title containing a date, "Push @gym"). Refusals fail closed: the message is not sent.
- The phone switch has no automated test (the module is not wired in).
- Text of failed tool calls (the first 200 characters of the error) is stored on the run's tape. It is blanked with the rest of the tape.
- After a purge a run keeps its outcome and reason code; the reason can contain a slot name the model chose, never a value.
- Place names still reach the model as tool output. The controls are on what can come out, not on what goes in. Decide before turning on Google Places whether names should be filled by code instead.
- The hold rule looks at the first 50 live sends across all users, so one early user who mutes a lot can hold delivery for everyone (it fails toward sending less).
- Before turning on Google Places, add it to `docs/DATA_PROCESSORS.md`: it would receive saved-place coordinates, including home.
- `wearablesGoogle.test.ts` has an existing flaky test (about 1 run in 16) unrelated to this branch.

## Where this differs from the blueprint

- The chat loop (`agent/loop.ts`) is untouched. The proactive run is a separate small loop that never takes the chat turn lock.
- `query_research` is not offered to the run: the codebase treats its output as untrusted, and a run with no user present should not act on it.
- Supplies are found by an extractor after each chat turn, not by new chat tools.
- The model cannot label a message as safety-related. Only the deterministic safety checks can hold or release a message.
- The model gets one correction turn for a malformed proposal. A policy rejection is never retried and the model is not told why.

## Not verified

- **Anything on a phone.** `mobileAlt/src/companion/signals.ts` type-checks and is imported by nothing. Geofencing, calendar reading and HealthKit background delivery need native modules that are not in the current build, and the HealthKit method names in it are from documentation, not from a device.
- **Push delivery.** The lock-screen rule is tested in code; the push itself has not been seen on a device.
- **Google Places.** The adapter is tested against recorded response shapes only. No live call has been made, and no key exists.
- **Cost.** The price constants are assumptions; per-user monthly cost is unknown until shadow data exists. Google Places and Routes calls are not counted in the recorded cost or the monthly ceiling.
- **Behaviour on real data.** Scenarios are synthetic. Shadow mode on the founder accounts is the first real check.

## Decisions still open

- Which places provider, and on which account (GCP credits cover Gemini and Vertex only).
- Whether to collect the sensitive category (medical, cycle) at all.
- The per-user monthly cost ceiling, once shadow data gives a number.
- Privacy policy and store listing text for background location and calendar access, before any build that asks for them.
