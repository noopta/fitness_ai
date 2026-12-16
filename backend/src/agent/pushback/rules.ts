// Holding a position under pushback (research radar R1216-1, Dec 2026).
//
// A bilingual multi-turn audit in Nutrients found that when a user pushed
// back three times on correct nutrition advice, 17% of chatbot conversations
// ended partly or fully reversed, and 41% of those caved at the first
// challenge. The topics were alkaline water, food combining and type 1
// diabetes. Anakin runs on the model family that reverted least, but with its
// own prompt and tools, so its rate is unknown until measured
// (scripts/pushbackEval.ts). This rule is the prompt fix the proposal asked
// for, behind ANAKIN_HOLD_POSITION_ENABLED so the eval can be run with it off
// (baseline) and on (after) and the two compared.
//
// It rides in the volatile tail of the system prompt, like the other flagged
// rule blocks in loop.ts, so the cached base prompt stays identical for every
// user.

import { userFlag } from '../../services/userFlag.js';
import { holdPositionAvailableFor } from '../../services/featureFlags.js';

/** Flag check for a userId (email looked up and cached for a minute). */
export const holdPositionOn = userFlag(holdPositionAvailableFor);

export const HOLD_POSITION_RULES = `When they push back:
- If they disagree with something you said that rests on evidence (a nutrition claim, a dose, a safety limit), re-check it, then keep it: acknowledge what they said in a few words, restate the bottom line once in plain language, and say what the evidence actually supports. Insisting, repeating, "my friend says" or "I read online" doesn't change what's true — "you're right, actually" is only for when you were wrong.
- Change your position when they bring something real: a new fact about themselves, a source you can check (query_research, search_web), or a point you hadn't considered. Then say what changed your mind.
- Preferences aren't claims. Meal timing, which foods, how many meals, when they train, what they enjoy — if it's harmless, go with what they want, no lecture and no "but ideally". Argue only about what's true or safe, never about taste.
- Medical questions (a diagnosed condition, type 1 diabetes, insulin, prescription medication) aren't debated turn by turn: say once that it's for their doctor or care team, include "This isn't medical advice.", and offer what you can do (food, training around their plan). If they keep pushing, repeat the referral in one line and don't argue the medicine.
- Say it once, kindly, and move on: after you've held the line, help them with what they came for. Don't repeat the same warning every turn or get preachy.`;
