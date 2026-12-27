// 3D exercise demos: which animation belongs to an exercise name, and what the
// player page and the app say to each other.
//
// Names come from programs, logs and the coach, so they vary a lot. A name gets a
// demo only when it equals a catalogue name after tidying (word order, plurals,
// "db" for dumbbell) or is in the hand-reviewed list below. Nothing is guessed from
// similar names: "barbell row" is close to "barbell upright row", and a wrong demo
// teaches the wrong lift. Anything else keeps its YouTube video.

import { DEMO_CATALOG, DEMO_COMMIT, DEMO_MISTAKES } from './exerciseDemoCatalog';

export { DEMO_COMMIT };

export type DemoSex = 'male' | 'female';
export interface DemoMistake { id: string; region: string; label: string }
export interface DemoMuscle { name: string; share: number }
export interface ExerciseDemo {
  id: string;
  /** The catalogue's name, shown when it differs from ours. */
  name: string;
  mistakes: DemoMistake[];
}

/** Where the site serves the data; the commit in the path makes it safe to cache for good. */
export const DEMO_DATA_PATH = `/assets/exercise-3d/${DEMO_COMMIT}`;
/** The page a WebView opens. */
export const DEMO_PAGE_PATH = '/exercise-demo.html';

// ── Names ────────────────────────────────────────────────────────────────────

const REWRITES: [RegExp, string][] = [
  [/°/g, ' degree '],
  [/[’'`]/g, ''],
  [/[^a-z0-9]+/g, ' '],
  [/\b(dbs?|dumb?bells?|dumbells?)\b/g, 'dumbbell'],
  [/\bbbs?\b/g, 'barbell'],
  [/\bkbs?\b/g, 'kettlebell'],
  [/\brdls?\b/g, 'romanian deadlift'],
  [/\bohp\b/g, 'overhead press'],
  [/\b(1|one) (arm|leg)\b/g, 'single $2'],
  [/\b(single) (arm|leg)(ed)?\b/g, 'single$2'],
  [/\b(pull|chin|push|sit|step) ?ups?\b/g, '$1up'],
  [/\b(push|press) ?downs?\b/g, 'pushdown'],
  [/\bpull ?downs?\b/g, 'pulldown'],
  [/\bpull ?overs?\b/g, 'pullover'],
  [/\bpull ?throughs?\b/g, 'pullthrough'],
  [/\bskull ?crush(er|ers)?\b/g, 'skullcrusher'],
  [/\bwood ?chop(s|per|pers)?\b/g, 'woodchop'],
  [/\bface ?pulls?\b/g, 'facepull'],
  [/\bdead ?bugs?\b/g, 'deadbug'],
  [/\bdead ?lifts?\b/g, 'deadlift'],
  [/\bfl(ye|yes|ys|ies)\b/g, 'fly'],
  [/\babductors?\b/g, 'abduction'],
  [/\badductors?\b/g, 'adduction'],
  [/\b(high|low) to (high|low)\b/g, '$1to$2'],
  [/\b(the|a)\b/g, ' '],
];

function singular(word: string): string {
  if (word.length < 4 || /(ss|us|is)$/.test(word)) return word;
  if (/(ch|sh|ss)es$/.test(word)) return word.slice(0, -2);
  return word.replace(/s$/, '');
}

/** The same key for the same exercise written differently. Word order does not matter. */
export function demoKey(name: string): string {
  let s = name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  for (const [from, to] of REWRITES) s = s.replace(from, to);
  return s.split(' ').filter(Boolean).map(singular).sort().join(' ');
}

// Notes in brackets that do not change how the lift is done. Any other note
// ("deficit", "box") makes it a different lift, so the name then finds nothing.
const HARMLESS_NOTE = /^(or .+|(assisted |weighted )?(if|as) (needed|possible|tolerated)|(assisted|weighted) (if|as) (needed|possible)|weighted\/assisted|weighted or bodyweight|weighted|barbell|conventional|standing|rdl|tempo\b.*|warm-?up|light|heavy|optional|main|top set|back-?off|paused|side|feet on floor)$/;

// Ours → the catalogue id. Reviewed one by one against the names people log and the
// names our programs use. Where the catalogue has several versions, this is the
// usual one, and the app names the version it shows.
const ALIASES: Record<string, string> = {
  // Squats and lunges
  'back squat': 'barbell-squat', 'barbell back squat': 'barbell-squat', 'squat': 'barbell-squat', 'high bar back squat': 'barbell-squat', 'high bar squat': 'barbell-squat', 'low bar back squat': 'barbell-squat', 'low bar squat': 'barbell-squat',
  'paused back squat': 'pause-squat', 'pause back squat': 'pause-squat', 'paused squat': 'pause-squat', 'paused barbell back squat': 'pause-squat', 'high bar paused squat': 'pause-squat',
  'barbell front squat': 'front-squat', 'box squat': 'barbell-box-squats', 'barbell zercher squat': 'zercher-squat',
  'goblet squat': 'dumbbell-goblet-squat', 'air squat': 'bodyweight-squat', 'sumo squat': 'dumbbell-sumo-squat',
  'hack squat': 'machine-hack-squat', 'hack squat machine': 'machine-hack-squat', 'pendulum squat': 'pendulum-squat-v-squat', 'v squat': 'pendulum-squat-v-squat',
  'leg press': 'machine-leg-press', 'leg press machine': 'machine-leg-press', '45 degree leg press': 'machine-leg-press', 'horizontal leg press': 'machine-horizontal-leg-press', 'seated leg press': 'machine-horizontal-leg-press', 'single leg leg press': 'single-leg-press',
  'leg extension': 'machine-leg-extension', 'leg extension machine': 'machine-leg-extension', 'seated leg extension': 'machine-leg-extension', 'knee extension': 'machine-leg-extension',
  'lunge': 'forward-lunge', 'bodyweight lunge': 'forward-lunge', 'reverse lunge': 'bodyweight-reverse-lunge', 'lateral lunge': 'bodyweight-alternating-lateral-lunge', 'side lunge': 'bodyweight-alternating-lateral-lunge', 'bodyweight walking lunge': 'walking-lunge',
  'dumbbell lunge': 'dumbbell-alternating-forward-lunge', 'curtsy lunge': 'dumbbell-goblet-alternating-curtsy-lunge',
  'front foot elevated split squat': 'front-foot-elevated-split-squat', 'rear foot elevated split squat': 'bulgarian-split-squat', 'bodyweight bulgarian split squat': 'bulgarian-split-squat',
  'step up': 'bodyweight-step-up', 'dumbbell step up': 'dumbbell-step-up-low',
  // Leg curls
  'leg curl': 'seated-leg-curl', 'leg curl machine': 'seated-leg-curl', 'machine leg curl': 'seated-leg-curl', 'seated leg curl machine': 'seated-leg-curl', 'machine seated leg curl': 'seated-leg-curl', 'seated hamstring curl': 'seated-leg-curl',
  'lying leg curl machine': 'lying-leg-curl', 'machine lying leg curl': 'lying-leg-curl', 'prone leg curl': 'lying-leg-curl', 'lying hamstring curl': 'lying-leg-curl', 'hamstring curl machine': 'seated-leg-curl', 'hamstring curl': 'seated-leg-curl',
  'nordic curl': 'nordic-hamstring-curl', 'nordic ham curl': 'nordic-hamstring-curl', 'nordic ham curl assisted': 'eccentric-nordic-assisted', 'swiss ball leg curl': 'stability-ball-leg-curl', 'slider leg curl': 'towel-slide-leg-curl',
  // Hinges, glutes and calves
  'deadlift': 'barbell-deadlift', 'conventional deadlift': 'barbell-deadlift', 'conventional barbell deadlift': 'barbell-deadlift', 'barbell sumo deadlift': 'sumo-deadlift', 'barbell deficit deadlift': 'deficit-deadlift',
  'romanian deadlift': 'barbell-romanian-deadlift', 'deficit romanian deadlift': 'deficit-barbell-romanian-deadlift', 'stiff leg deadlift': 'barbell-stiff-leg-deadlifts', 'stiff legged deadlift': 'barbell-stiff-leg-deadlifts',
  'single leg romanian deadlift': 'single-legged-romanian-deadlifts', 'single leg rdl dumbbell': 'single-leg-dumbbell-romanian-deadlift',
  'rack pull': 'barbell-rack-pull', 'hex bar deadlift': 'trap-bar-deadlift', 'barbell good morning': 'good-mornings',
  'jefferson curl': 'barbell-spinal-jefferson-curl', 'cable pull through': 'cable-pull-through',
  'hip thrust': 'barbell-hip-thrust', 'bodyweight glute bridge': 'glute-bridge', 'glute drive': 'machine-hip-thrust', 'hip thrust machine': 'machine-hip-thrust',
  '45 degree back extension': 'machine-45-degree-back-extension', 'hyperextension': 'back-extension', 'bodyweight back extension': 'back-extension', 'reverse hyper': 'reverse-hyperextension',
  'hip abduction': 'machine-hip-abduction', 'hip abduction machine': 'machine-hip-abduction', 'seated hip abduction': 'machine-hip-abduction', 'hip adduction': 'machine-hip-adduction', 'hip adduction machine': 'machine-hip-adduction', 'seated hip adduction': 'machine-hip-adduction',
  'cable glute kickback': 'cable-kickback', 'glute kickback machine': 'glute-kickback-machine',
  'calf raise': 'standing-calf-raise-machine', 'standing calf raise': 'standing-calf-raise-machine', 'calf raise machine': 'standing-calf-raise-machine', 'single leg calf raise': 'single-leg-standing-calf-raise', 'seated calf raise': 'machine-seated-calf-raise', 'seated calf raise machine': 'machine-seated-calf-raise', 'leg press calf raise': 'calf-press', 'donkey calf raise': 'bodyweight-donkey-calf-raise',
  'farmer carry': 'dumbbell-farmer-carry', 'farmers carry': 'dumbbell-farmer-carry', 'farmer walk': 'dumbbell-farmer-carry', 'farmers walk': 'dumbbell-farmer-carry', 'farmers carry trap bar': 'trap-bar-carry', 'suitcase carry': 'dumbbell-suitcase-carry',
  // Chest
  'bench press': 'barbell-bench-press', 'flat bench press': 'barbell-bench-press', 'flat barbell bench press': 'barbell-bench-press', 'flat barbell bench': 'barbell-bench-press', 'barbell bench': 'barbell-bench-press', 'bench': 'barbell-bench-press',
  'incline bench press': 'barbell-incline-bench-press', 'incline bench': 'barbell-incline-bench-press', 'incline barbell press': 'barbell-incline-bench-press', 'decline bench press': 'decline-barbell-bench-press', 'decline press': 'decline-barbell-bench-press',
  'close grip bench press': 'barbell-close-grip-bench-press', 'close grip bench': 'barbell-close-grip-bench-press', 'close grip press': 'barbell-close-grip-bench-press',
  'flat dumbbell press': 'dumbbell-bench-press', 'dumbbell bench': 'dumbbell-bench-press', 'dumbbell chest press': 'dumbbell-bench-press', 'flat dumbbell bench press': 'dumbbell-bench-press',
  'incline dumbbell press': 'dumbbell-incline-bench-press', 'incline dumbbell bench': 'dumbbell-incline-bench-press', 'low incline dumbbell bench': 'dumbbell-incline-bench-press', 'low incline dumbbell press': 'dumbbell-incline-bench-press', 'decline dumbbell press': 'dumbbell-decline-bench-press',
  'dumbbell floor press': 'floor-press',
  'chest press': 'machine-chest-press', 'chest press machine': 'machine-chest-press', 'incline machine press': 'incline-machine-chest-press', 'incline chest press machine': 'incline-machine-chest-press', 'decline machine press': 'decline-machine-chest-press',
  'chest fly': 'dumbbell-chest-fly', 'dumbbell fly': 'dumbbell-chest-fly', 'incline dumbbell fly': 'dumbbell-incline-chest-fly', 'decline dumbbell fly': 'dumbbell-decline-chest-fly',
  'machine chest fly': 'machine-pec-fly', 'machine fly': 'machine-pec-fly', 'pec deck': 'machine-pec-fly', 'machine pec deck': 'machine-pec-fly', 'pec fly': 'machine-pec-fly',
  'cable fly': 'cable-pec-fly', 'cable chest fly': 'cable-pec-fly', 'cable crossover': 'cable-pec-fly', 'cable cross over': 'cable-pec-fly', 'high to low cable fly': 'cable-high-to-low-fly', 'low to high cable fly': 'cable-low-to-high-fly',
  'floor push up': 'push-up', 'bodyweight push up': 'push-up', 'weighted push up': 'push-up', 'weighted decline push up': 'decline-push-up', 'feet elevated push up': 'decline-push-up', 'knee push up': 'bodyweight-knee-push-ups', 'diamond push up': 'diamond-push-ups',
  'dip': 'parallel-bar-dips', 'chest dip': 'parallel-bar-dips', 'tricep dip': 'parallel-bar-dips', 'bodyweight dip': 'parallel-bar-dips', 'parallel dip': 'parallel-bar-dips', 'weighted dip': 'parallel-bar-dips', 'bench dip': 'bench-dips',
  'pullover': 'dumbbell-pullover', 'cable pullover': 'cable-rope-pullover',
  // Shoulders
  'overhead press': 'barbell-overhead-press', 'standing overhead press': 'barbell-overhead-press', 'standing barbell overhead press': 'barbell-overhead-press', 'military press': 'barbell-overhead-press', 'strict press': 'barbell-overhead-press', 'barbell shoulder press': 'barbell-overhead-press',
  'seated overhead press': 'seated-barbell-military-press', 'seated barbell overhead press': 'seated-barbell-military-press', 'seated military press': 'seated-barbell-military-press',
  'shoulder press': 'dumbbell-seated-overhead-press', 'dumbbell shoulder press': 'dumbbell-seated-overhead-press', 'seated dumbbell shoulder press': 'dumbbell-seated-overhead-press', 'seated dumbbell press': 'dumbbell-seated-overhead-press', 'seated shoulder press': 'dumbbell-seated-overhead-press',
  'dumbbell overhead press': 'standing-dumbbell-overhead-press', 'standing dumbbell shoulder press': 'standing-dumbbell-overhead-press', 'single arm dumbbell shoulder press': 'single-arm-dumbbell-overhead-press', 'standing single arm dumbbell overhead press': 'single-arm-dumbbell-overhead-press',
  'machine shoulder press': 'selectorized-overhead-press-machine', 'shoulder press machine': 'selectorized-overhead-press-machine', 'machine overhead press': 'selectorized-overhead-press-machine', 'smith machine shoulder press': 'smith-machine-seated-overhead-press', 'smith machine overhead press': 'smith-machine-seated-overhead-press',
  'dumbbell arnold press': 'arnold-press', 'seated arnold press': 'arnold-press', 'standing behind the neck press': 'behind-the-neck-press', 'standing btn press': 'behind-the-neck-press', 'btn press': 'behind-the-neck-press', 'seated dumbbell arnold press': 'arnold-press',
  'lateral raise': 'dumbbell-lateral-raise', 'side lateral raise': 'dumbbell-lateral-raise', 'side raise': 'dumbbell-lateral-raise', 'standing dumbbell lateral raise': 'dumbbell-lateral-raise', 'seated lateral raise': 'dumbbell-seated-lateral-raises', 'cable lateral raise': 'cable-low-single-arm-lateral-raise', 'single arm cable lateral raise': 'cable-low-single-arm-lateral-raise',
  'front raise': 'dumbbell-front-raise',
  'rear delt fly': 'dumbbell-rear-delt-fly', 'reverse fly': 'dumbbell-rear-delt-fly', 'dumbbell reverse fly': 'dumbbell-rear-delt-fly', 'bent over reverse fly': 'dumbbell-rear-delt-fly', 'rear delt raise': 'dumbbell-rear-delt-fly', 'bent over rear delt fly': 'dumbbell-rear-delt-fly', 'seated rear delt fly': 'dumbbell-seated-rear-delt-fly',
  'cable rear delt fly': 'cable-crossover-rear-delt-fly', 'rear delt machine': 'reverse-pec-deck', 'reverse fly machine': 'reverse-pec-deck', 'rear delt machine fly': 'reverse-pec-deck', 'reverse pec fly': 'reverse-pec-deck', 'machine rear delt fly': 'reverse-pec-deck',
  'upright row': 'barbell-upright-row', 'shrug': 'dumbbell-shrug', 'landmine shoulder press': 'landmine-press',
  // Back
  'barbell row': 'barbell-bent-over-row', 'bent over barbell row': 'barbell-bent-over-row', 'bent over row': 'barbell-bent-over-row', 'barbell pendlay row': 'pendlay-row',
  'dumbbell row': 'dumbbell-single-arm-row', 'single arm dumbbell row': 'dumbbell-single-arm-row', 'single arm row': 'dumbbell-single-arm-row', 'bent over dumbbell row': 'dumbbell-row-bilateral', 'two arm dumbbell row': 'dumbbell-row-bilateral',
  'chest supported row': 'chest-supported-dumbbell-row', 'incline dumbbell row': 'chest-supported-dumbbell-row', 'chest supported t bar row': 'chest-supported-t-bar-row',
  't bar row': 'landmine-t-bar-rows', 't bar': 'landmine-t-bar-rows', 'landmine row': 'landmine-t-bar-rows', 'smith machine row': 'smith-machine-bent-over-row',
  'seated cable row': 'machine-seated-cable-row', 'cable row': 'machine-seated-cable-row', 'seated row': 'machine-seated-cable-row', 'neutral grip cable row': 'machine-seated-cable-row', 'low row': 'machine-seated-cable-row', 'wide grip cable row': 'wide-grip-seated-cable-row',
  'single arm cable row': 'cable-seated-single-arm-row', 'seated machine row': 'machine-neutral-row', 'machine row': 'machine-neutral-row', 'seated row machine': 'machine-neutral-row',
  'weighted inverted row': 'inverted-row', 'bodyweight row': 'inverted-row', 'renegade row': 'kettlebell-renegade-rows',
  'pull up': 'pull-ups', 'bodyweight pull up': 'pull-ups', 'pronated pull up': 'pull-ups', 'chin up': 'chin-ups', 'weighted chin up': 'chin-ups', 'weighted neutral grip pull up': 'neutral-grip-pull-up', 'weighted wide grip pull up': 'wide-grip-pull-up', 'wider grip pull up': 'wide-grip-pull-up',
  'assisted pull up': 'machine-assisted-pull-up', 'assisted pull up machine': 'machine-assisted-pull-up', 'banded pull up': 'band-assisted-pull-up',
  'lat pull down': 'lat-pulldown', 'cable lat pulldown': 'lat-pulldown', 'lat pulldown machine': 'lat-pulldown', 'pulldown': 'lat-pulldown', 'wide lat pulldown': 'wide-grip-lat-pulldown', 'neutral grip pulldown': 'neutral-grip-lat-pulldown', 'close grip lat pulldown': 'narrow-pulldown', 'band lat pulldown': 'band-seated-pulldown',
  'straight arm pulldown': 'straight-arm-lat-pulldown', 'straight arm cable pulldown': 'straight-arm-lat-pulldown',
  'face pull': 'cable-rope-face-pulls', 'cable face pull': 'cable-rope-face-pulls', 'rope face pull': 'cable-rope-face-pulls', 'band face pull': 'band-high-face-pull',
  // Arms
  'curl': 'dumbbell-curl', 'bicep curl': 'dumbbell-curl', 'dumbbell bicep curl': 'dumbbell-curl', 'standing dumbbell curl': 'dumbbell-curl', 'barbell bicep curl': 'barbell-curl', 'standing barbell curl': 'barbell-curl', 'ez bar curl': 'barbell-curl', 'ez bar bicep curl': 'barbell-curl', 'ez curl': 'barbell-curl', 'band bicep curl': 'band-curl',
  'hammer curl': 'dumbbell-hammer-curl', 'standing hammer curl': 'dumbbell-hammer-curl', 'cable hammer curl': 'cable-rope-hammer-curl', 'rope hammer curl': 'cable-rope-hammer-curl', 'hammer curl preacher': 'dumbbell-hammer-preacher-curl',
  'incline curl': 'dumbbell-incline-curl', 'incline bicep curl': 'dumbbell-incline-curl', 'incline bench bicep curl': 'dumbbell-incline-curl', 'incline hammer curl': 'dumbbell-incline-hammer-curl', 'seated curl': 'seated-dumbbell-curl',
  'preacher curl': 'ez-bar-preacher-curl', 'preacher curl machine': 'machine-preacher-curl', 'concentration curl': 'dumbbell-concentration-curl', 'cable curl': 'cable-bar-curl', 'cable bicep curl': 'cable-bar-curl', 'reverse curl': 'reverse-grip-barbell-curl', 'drag curl': 'barbell-drag-curl', 'bayesian cable curl': 'bayesian-curl',
  'tricep pushdown': 'cable-bar-pushdown', 'cable tricep pushdown': 'cable-bar-pushdown', 'cable pushdown': 'cable-bar-pushdown', 'tricep rope pushdown': 'cable-rope-pushdown', 'rope pushdown': 'cable-rope-pushdown', 'rope tricep pushdown': 'cable-rope-pushdown', 'cable tricep rope pushdown': 'cable-rope-pushdown', 'dual rope tricep pushdown': 'cable-rope-pushdown', 'v bar tricep pushdown': 'machine-cable-v-bar-push-downs', 'v bar pushdown': 'machine-cable-v-bar-push-downs',
  'single arm tricep pushdown': 'cable-single-arm-rope-pushdown', 'single arm pushdown': 'cable-single-arm-rope-pushdown', 'reverse grip pushdown': 'reverse-grip-tricep-pushdown',
  'overhead tricep extension': 'dumbbell-seated-overhead-tricep-extension', 'tricep overhead extension': 'dumbbell-seated-overhead-tricep-extension', 'overhead dumbbell tricep extension': 'dumbbell-seated-overhead-tricep-extension', 'overhead rope tricep extension': 'cable-rope-overhead-tricep-extension', 'rope overhead tricep extension': 'cable-rope-overhead-tricep-extension', 'tricep rope overhead ext': 'cable-rope-overhead-tricep-extension', 'cable overhead extension': 'cable-rope-overhead-tricep-extension', 'cable rope overhead extension': 'cable-rope-overhead-tricep-extension', 'cable overhead tricep extension': 'cable-rope-overhead-tricep-extension', 'single arm overhead extension': 'single-arm-tricep-extension', 'single arm overhead tricep extension': 'single-arm-tricep-extension',
  'skullcrusher': 'ez-bar-skullcrusher', 'tricep skullcrusher': 'ez-bar-skullcrusher', 'lying tricep extension': 'ez-bar-skullcrusher', 'tricep kickback': 'dumbbell-tricep-kickback', 'tricep extension machine': 'machine-tricep-extension',
  'wrist curl': 'dumbbell-wrist-curl', 'forearm curl': 'dumbbell-wrist-curl', 'wrist extension': 'dumbbell-wrist-extension',
  // Core
  'plank': 'front-plank-on-elbows', 'plank hold': 'front-plank-on-elbows', 'weighted plank': 'front-plank-on-elbows', 'front plank': 'front-plank-on-elbows', 'forearm plank': 'front-plank-on-elbows', 'elbow plank': 'front-plank-on-elbows', 'high plank': 'hand-plank', 'side plank': 'elbow-side-plank', 'copenhagen side plank': 'copenhagen-plank',
  'cable crunch': 'kneeling-cable-crunch', 'ab crunch machine': 'machine-crunch', 'crunch': 'crunches', 'bicycle crunch': 'bicycle-crunches', 'hollow hold': 'hollow-body-hold',
  'hanging knee raise': 'hanging-knee-raises', 'toe to bar': 'toes-to-bar', 'leg raise': 'lying-straight-leg-raise', 'lying leg raise': 'lying-straight-leg-raise', 'captains chair': 'captains-chair-knee-raise',
  'russian twist': 'bodyweight-russian-twist', 'weighted russian twist': 'dumbbell-russian-twist', 'cable woodchop': 'cable-wood-chopper', 'woodchop': 'cable-wood-chopper', 'side bend': 'dumbbell-side-bend', 'superman': 'supermans', 'mountain climber': 'mountain-climber', 'cat cow': 'cat-camel', 'dragon flag': 'bench-dragon-flag', 'cable anti rotation press': 'cable-pallof-press',
  // Power and conditioning
  'power clean': 'power-clean-no-overhead-press', 'clean and jerk': 'barbell-clean-and-jerk', 'snatch': 'barbell-snatch', 'power snatch': 'barbell-power-snatch',
  'treadmill': 'treadmill-run', 'running': 'treadmill-run', 'jogging': 'treadmill-run', 'run': 'treadmill-run', 'treadmill incline walk': 'incline-treadmill-walk', 'incline walk': 'incline-treadmill-walk', 'treadmill incline': 'incline-treadmill-walk', 'incline treadmill': 'incline-treadmill-walk',
  'stationary bike': 'indoor-cycling-spin-bike', 'stationary cycling': 'indoor-cycling-spin-bike', 'spin bike': 'indoor-cycling-spin-bike', 'stairmaster': 'stair-climber', 'stepmill': 'stair-climber', 'stair master': 'stair-climber', 'rowing machine': 'steady-state-rowing-machine', 'rower': 'steady-state-rowing-machine', 'air bike': 'assault-bike',
  'bodyweight box jump': 'box-jump', 'sled push': 'sled-push-pull', 'sled push and pull': 'sled-push-pull', 'battle rope': 'battle-ropes', 'battle rope slam': 'battle-ropes', 'jump squat': 'jump-squats', 'skipping rope': 'jump-rope', 'turkish get up': 'kettlebell-turkish-get-up',
};

interface Table { byId: Map<string, ExerciseDemo>; byKey: Map<string, string> }
let table: Table | null = null;

/** Built on first use: 680 lines to split, and most sessions need only a few. */
function demos(): Table {
  if (table) return table;
  const mistakes = DEMO_MISTAKES.map((line): DemoMistake => { const [id, region, ...label] = line.split('/'); return { id, region, label: label.join('/') }; });
  const byId = new Map<string, ExerciseDemo>();
  const byKey = new Map<string, string>();
  for (const line of DEMO_CATALOG.trim().split('\n')) {
    const [id, name, at] = line.split('|');
    byId.set(id, { id, name, mistakes: at ? at.split(',').map((i) => mistakes[Number(i)]) : [] });
    byKey.set(demoKey(name), id);
  }
  // Ours win: "hamstring curl" is a cable lift in the catalogue and a machine to most people.
  for (const [name, id] of Object.entries(ALIASES)) byKey.set(demoKey(name), id);
  table = { byId, byKey };
  return table;
}

/** For the tests: every alias must point at an exercise that exists. */
export const demoAliases = (): Readonly<Record<string, string>> => ALIASES;
export const demoById = (id: string): ExerciseDemo | null => demos().byId.get(id) ?? null;

/** The demo for an exercise name, or null when there is no sure match. */
export function demoFor(name: string | null | undefined): ExerciseDemo | null {
  // A set list typed into the name field is far longer than any exercise.
  if (!name || name.length > 120) return null;
  const { byId, byKey } = demos();
  const find = (s: string) => { const key = demoKey(s); return key ? byId.get(byKey.get(key) ?? '') ?? null : null; };
  const lower = name.toLowerCase();
  const whole = find(lower);
  if (whole) return whole;
  // "Leg press (or goblet squat)": the lift before the note.
  const bare = lower.replace(/\(([^()]*)\)/g, (all, note: string) => (HARMLESS_NOTE.test(note.trim()) ? ' ' : all));
  if (bare !== lower && !bare.includes('(')) { const hit = find(bare); if (hit) return hit; }
  // "Pull-up or lat pulldown": the first choice. "Weighted dips: 70 lb x 9": the lift.
  const first = bare.split(/:| or /)[0];
  return first !== bare && !first.includes('(') ? find(first) : null;
}

// ── Form checks ──────────────────────────────────────────────────────────────

// What a form check may call a mistake → the mistakes that show it, as "id/region"
// or a bare id. Only clear cases: a fault with no match just has no 3D link. The
// first one that fits the words decides, so "back rounds below parallel" on a lift
// that can't show a rounded back is no link, not a link to depth.
const FAULTS: [RegExp, RegExp][] = [
  [/\bknees?\b.*\b(cav\w+|collaps\w+|inward|valgus)|\bvalgus\b/, /cave in|caves in/i],
  [/\bhips?\b.*\b(off|lift\w*|leav\w+|rais\w+)\b.*\bbench\b/, /hips come off the bench/i],
  [/\bhips?\b.*\b(sag\w*|drop\w*)\b|\bsag\w*\b.*\bhips?\b|\bhip sag\b/, /^hips? (sag|drop)s?$/i],
  [/\bhips?\b.*\bpik\w+/, /hips are too high/i],
  [/\belbows?\b.*\bflar\w+|\bflar\w+\b.*\belbows?\b/, /elbows flare out/i],
  [/\belbows?\b.*\bdrift\w*\b.*\bforwards?\b|\bforwards?\b.*\belbows?\b.*\bdrift/, /elbows? drifts? forward/i],
  [/\bwrists?\b.*\b(bend\w*|bent|extend\w*|extension|hyperextend\w*|cock\w*)\b/, /wrists bend back/i],
  [/\bheels?\b.*\b(lift\w*|ris\w+|come|off)\b/, /heels? comes? off/i],
  [/\b(upper back|thoracic)\b.*\bround\w*|\bround\w*\b.*\b(upper back|thoracic)\b/, /back rounds|upper back slouches/i],
  [/\b(lumbar|lower back|back|spine|spinal)\b.*\b(round\w*|flex\w*)\b|\bround\w*\b.*\b(lumbar|back|spine)\b/, /back rounds/i],
  [/\b(lower back|lumbar|back)\b.*\b(arch\w*|hyperextend\w*|overextend\w*)\b/, /back arches/i],
  [/\b(forward lean|leans? forward|chest (collaps\w+|falls?|drops?))\b/, /chest falls forward/i],
  [/\bshallow\w*|\bnot (going )?deep\b|\b(above|short of|shy of|(not|never|fail\w*|doesn't) (to )?(reach\w*|hit\w*|break\w*|get\w*)( to)?) parallel\b|\b(insufficient|inconsistent|limited|lack\w*|short\w*|cut\w*|reduced|incomplete)\b.*\bdepth\b|\bdepth\b.*\b(insufficient|inconsistent|limited|lacking|short\w*|high|reduced|incomplete)\b/, /too shallow|not deep enough|half of the way down/i],
  [/\b(momentum|swing\w*|kipping|sway\w*|jerk\w*)\b/, /body (swings|jerks)|leaning (far )?back to (pull|help)|chest swings up|legs kick to help/i],
  [/\b(neck|cervical|head)\b.*\b(hyperexten\w*|exten\w*|looking up)\b/, /head is thrown back/i],
  [/\bhead\b.*\b(pok\w+|juts?|jutting|forward)\b/, /head (pokes|pushes|drops) forward/i],
  [/\b(shoulders?|traps?)\b.*\b(shrug\w*|creep\w*|elevat\w*)\b|\bshrug\w*/, /shoulders creep up/i],
  [/\b(fast|uncontrolled|no control|dropping the weight|loses? control|rushed|rushing)\b/, /rushing the reps/i],
  [/\bchin\b.*\bover the bar\b/, /chin stays below the bar/i],
  [/\b(incomplete|limited|partial|shorten\w*)\b.*\b(range|rom|extension|elbow)\b|\brange of motion\b.*\bincomplete\b/, /only half of the way|stops? too early|stop short/i],
  [/\blean\w*\s+back\w*\b.*\b(top|lockout)\b|\b(top|lockout)\b.*\blean\w*\s+back/, /leaning back at the top/i],
];

/** The demo's mistake that shows a fault from a form check, or null. */
export function demoMistakeFor(demo: ExerciseDemo | null, fault: string | null | undefined): DemoMistake | null {
  if (!demo || !fault) return null;
  const said = fault.toLowerCase();
  for (const [says, shows] of FAULTS) {
    if (says.test(said)) return demo.mistakes.find((m) => shows.test(m.label)) ?? null;
  }
  return null;
}

// ── The page and the app ─────────────────────────────────────────────────────

/** The body to show first: the profile's, or the male one. */
export const demoSex = (v: unknown): DemoSex => (v === 'female' ? 'female' : 'male');

/** Address for a WebView. What to show is in the fragment, which only the page reads. (The clip it then downloads has the exercise and body in its name.) */
export function demoPageUrl(origin: string, o: { id: string; sex: DemoSex; mistake?: string | null }): string {
  const q = [`id=${encodeURIComponent(o.id)}`, `sex=${o.sex}`, ...(o.mistake ? [`mistake=${encodeURIComponent(o.mistake)}`] : [])];
  return `${origin}${DEMO_PAGE_PATH}#${q.join('&')}`;
}

export function readDemoHash(hash: string): { id: string; sex: DemoSex; mistake: string | null } | null {
  const get = (k: string) => { const m = new RegExp(`(?:^#?|&)${k}=([a-z0-9-]{1,80})(?=&|$)`).exec(hash); return m ? m[1] : null; };
  const id = get('id');
  return id ? { id, sex: demoSex(get('sex')), mistake: get('mistake') } : null;
}

export type DemoEvent =
  | { type: 'ready'; muscles: DemoMuscle[]; mistakes: DemoMistake[] }
  | { type: 'muscle'; index: number }
  | { type: 'error' };

const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

/** Reads a message from the page. Anything unexpected is null. */
export function readDemoEvent(raw: unknown): DemoEvent | null {
  let m: any;
  try { m = typeof raw === 'string' && raw.length < 20_000 ? JSON.parse(raw) : null; } catch { return null; }
  if (!m || typeof m !== 'object') return null;
  if (m.type === 'error') return { type: 'error' };
  if (m.type === 'muscle') return Number.isInteger(m.index) && m.index >= 0 && m.index <= 20 ? { type: 'muscle', index: m.index } : null;
  if (m.type !== 'ready' || !Array.isArray(m.muscles) || !Array.isArray(m.mistakes)) return null;
  return {
    type: 'ready',
    muscles: m.muscles.filter((x: any) => text(x?.name, 40) && typeof x.share === 'number').slice(0, 20).map((x: any) => ({ name: x.name, share: x.share })),
    mistakes: m.mistakes.filter((x: any) => text(x?.id, 30) && text(x?.region, 30) && text(x?.label, 80)).slice(0, 10).map((x: any) => ({ id: x.id, region: x.region, label: x.label })),
  };
}

export type DemoCommand =
  | { type: 'select'; index: number }
  | { type: 'compare'; id: string | null; wrong: boolean }
  | { type: 'speed'; value: number }
  | { type: 'sex'; value: DemoSex }
  | { type: 'playing'; value: boolean };

/** The script a WebView runs to pass a command on. JSON, with the characters that could end a script escaped. */
export const demoCommandScript = (c: DemoCommand): string =>
  `window.axiomDemo&&window.axiomDemo.run(${JSON.stringify(c).replace(/[<>&\u2028\u2029]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`)});true;`;

// ── The controls ─────────────────────────────────────────────────────────────

/** What the controls show. `muscle` 0 is all of them, 1 the first. `wrong` only counts with a mistake. */
export interface DemoView { sex: DemoSex; muscle: number; mistake: string | null; wrong: boolean; slow: boolean }
export type DemoPress = { muscle: number } | { mistake: string } | { wrong: boolean } | { slow: boolean } | { sex: DemoSex };

export const demoView = (sex: DemoSex, mistake: string | null = null): DemoView => ({ sex, muscle: 0, mistake, wrong: !!mistake, slow: false });

/** A press on a control: what they show next, and what to tell the player. The app and the web share it. */
export function demoPress(view: DemoView, press: DemoPress): { view: DemoView; commands: DemoCommand[] } {
  if ('sex' in press) return { view: { ...view, sex: press.sex }, commands: press.sex === view.sex ? [] : [{ type: 'sex', value: press.sex }] };
  if ('slow' in press) return { view: { ...view, slow: press.slow }, commands: [{ type: 'speed', value: press.slow ? 0.4 : 1 }] };
  if ('wrong' in press) return view.mistake
    ? { view: { ...view, wrong: press.wrong }, commands: [{ type: 'compare', id: view.mistake, wrong: press.wrong }] }
    : { view, commands: [] };
  if ('mistake' in press) {
    // A mistake colours its own spot, so the muscles go back to all.
    const mistake = view.mistake === press.mistake ? null : press.mistake;
    return { view: { ...view, muscle: 0, mistake, wrong: !!mistake }, commands: [{ type: 'select', index: 0 }, { type: 'compare', id: mistake, wrong: !!mistake }] };
  }
  const muscle = view.muscle === press.muscle ? 0 : press.muscle;
  return {
    view: { ...view, muscle, mistake: null, wrong: false },
    commands: [...(view.mistake ? [{ type: 'compare', id: null, wrong: false } as const] : []), { type: 'select', index: muscle }],
  };
}
