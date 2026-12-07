/**
 * Steady's exercise library. Voice rules: plain English, a "why" not a muscle list,
 * exactly two cues, real swaps. `aliases` are the other ways people write the name
 * and drive import matching. `pattern` picks the tutorial animation.
 */

export type MovementPattern =
  | 'squat'
  | 'hinge'
  | 'lunge'
  | 'push_h'
  | 'push_v'
  | 'pull_h'
  | 'pull_v'
  | 'core'
  | 'arms'
  | 'calves'
  | 'carry'
  | 'isolation'

export interface LibraryExercise {
  slug: string
  name: string
  aliases: string[]
  pattern: MovementPattern
  muscles: string[]
  equipment: string[]
  difficulty: 'BEGINNER' | 'INTERMEDIATE' | 'ADVANCED'
  rationale: string
  cues: [string, string]
  swaps: string[]
}

type Row = [
  slug: string,
  name: string,
  aliases: string[],
  pattern: MovementPattern,
  muscles: string[],
  equipment: string[],
  difficulty: LibraryExercise['difficulty'],
  rationale: string,
  cues: [string, string],
  swaps: string[],
]

const B = 'BEGINNER' as const
const I = 'INTERMEDIATE' as const
const A = 'ADVANCED' as const

const rows: Row[] = [

  ['goblet-squat', 'Goblet Squat', ['db goblet squat', 'kb goblet squat'], 'squat', ['quads', 'glutes', 'core'], ['dumbbell', 'kettlebell'], B,
    'Holding the weight in front keeps you upright and makes good depth easy. The best way to learn the squat.',
    ['Chest up, elbows inside the knees', 'Sit down between your heels'], ['leg-press', 'bodyweight-squat']],
  ['bodyweight-squat', 'Bodyweight Squat', ['air squat'], 'squat', ['quads', 'glutes'], [], B,
    'Builds the squat pattern with nothing but you. Control beats speed.',
    ['Arms out front for balance', 'Heels stay down the whole time'], ['goblet-squat']],
  ['barbell-back-squat', 'Barbell Back Squat', ['back squat', 'bb squat', 'barbell squat'], 'squat', ['quads', 'glutes', 'lower back'], ['barbell', 'rack'], I,
    'The classic lower-body strength builder. It loads the spine, so earn it with good bracing first.',
    ['Big breath and brace before you descend', 'Knees track over your toes'], ['belt-squat', 'hack-squat']],
  ['belt-squat', 'Belt Squat', ['belt squat machine'], 'squat', ['quads', 'glutes'], ['machine'], B,
    'Loads the legs through a hip belt, so you can squat heavy with zero weight on your spine.',
    ['Stay tall and let the hips sink straight down', 'Drive through the whole foot'], ['hack-squat', 'leg-press']],
  ['hack-squat', 'Hack Squat', ['hack squat machine', 'machine hack squat'], 'squat', ['quads', 'glutes'], ['machine'], I,
    'The pad supports your back while your quads do the work. Deep, stable and spine-friendly.',
    ['Back flat on the pad the whole rep', 'Lower slowly, then drive up'], ['leg-press', 'belt-squat']],
  ['leg-press', 'Leg Press', ['machine leg press', '45 degree leg press'], 'squat', ['quads', 'glutes'], ['machine'], B,
    'Lets you push real weight with your back supported. Great for volume without fatigue piling up.',
    ['Lower until your knees are near your chest', "Don't lock your knees at the top"], ['hack-squat', 'goblet-squat']],
  ['front-squat', 'Front Squat', ['barbell front squat', 'bb front squat'], 'squat', ['quads', 'glutes', 'core'], ['barbell', 'rack'], A,
    'The bar in front keeps you upright and puts the quads to work. Demands mobility and a strong brace.',
    ['Elbows high, bar resting on the shoulders', 'Sit straight down, chest proud'], ['goblet-squat', 'hack-squat']],
  ['step-up', 'Step-Up', ['step ups', 'db step up', 'box step up'], 'lunge', ['quads', 'glutes'], ['dumbbell', 'box'], B,
    'A single-leg builder that is easy to learn and easy on the knees.',
    ['Whole foot on the box', 'Drive through the top leg, not the bottom one'], ['reverse-lunge']],
  ['leg-extension', 'Leg Extension', ['knee extension'], 'isolation', ['quads'], ['machine'], B,
    'Isolates the quads with no back load at all. A clean finisher.',
    ['Pause and squeeze at the top', 'Lower for a slow count of two'], ['leg-press']],

  ['bulgarian-split-squat', 'Bulgarian Split Squat', ['rear foot elevated split squat', 'rfess', 'split squat'], 'lunge', ['quads', 'glutes'], ['dumbbell', 'bench'], I,
    'One leg at a time builds strength and balance with very little spinal load. Humbling, in a good way.',
    ['Rear foot on the bench, front foot well forward', 'Stay upright and drop straight down'], ['reverse-lunge']],
  ['reverse-lunge', 'Reverse Lunge', ['db reverse lunge', 'kb front rack reverse lunge', 'front rack reverse lunge', 'step back lunge'], 'lunge', ['quads', 'glutes'], ['dumbbell', 'kettlebell'], B,
    'Stepping back is easier on the knees than stepping forward and keeps you balanced.',
    ['Step back, not forward', 'Front shin stays close to vertical'], ['bulgarian-split-squat', 'walking-lunge']],
  ['walking-lunge', 'Walking Lunge', ['db walking lunge', 'lunges'], 'lunge', ['quads', 'glutes'], ['dumbbell'], B,
    'Strength plus coordination. Each step is a rep.',
    ['Long steps, back knee kisses the floor', 'Push through the front heel'], ['reverse-lunge']],

  ['romanian-deadlift', 'Romanian Deadlift', ['rdl', 'bb rdl', 'barbell rdl', 'barbell romanian deadlift'], 'hinge', ['hamstrings', 'glutes', 'lower back'], ['barbell'], I,
    'Trains the hamstrings through a long stretch. The hinge every lifter needs.',
    ['Push your hips back like closing a door with them', 'Bar stays against your legs'], ['dumbbell-romanian-deadlift', 'leg-curl']],
  ['dumbbell-romanian-deadlift', 'Dumbbell Romanian Deadlift', ['db rdl', 'dumbbell rdl', 'romanian deadlift db', 'db romanian deadlift'], 'hinge', ['hamstrings', 'glutes'], ['dumbbell'], B,
    'Same hamstring stretch as the barbell version with a lighter, friendlier load on the back.',
    ['Soft knees, hips travel back', 'Stop when your back wants to round'], ['romanian-deadlift', 'leg-curl']],
  ['trap-bar-deadlift', 'Trap Bar Deadlift', ['hex bar deadlift', 'trap bar dl'], 'hinge', ['glutes', 'quads', 'hamstrings', 'lower back'], ['trap bar'], I,
    'The most forgiving way to deadlift heavy. Still loads the spine, so build up to it.',
    ['Brace hard before the bar leaves the floor', 'Push the floor away'], ['hip-thrust', 'dumbbell-romanian-deadlift']],
  ['deadlift', 'Deadlift', ['conventional deadlift', 'barbell deadlift', 'bb deadlift'], 'hinge', ['glutes', 'hamstrings', 'lower back', 'upper back'], ['barbell'], A,
    'Lifting a heavy bar off the floor builds total-body strength. It loads the spine, so technique comes first.',
    ['Bar over mid-foot, shins touch it', 'Push the floor away, hips and shoulders rise together'], ['trap-bar-deadlift', 'romanian-deadlift']],
  ['sumo-deadlift', 'Sumo Deadlift', ['sumo dl'], 'hinge', ['glutes', 'adductors', 'hamstrings'], ['barbell'], A,
    'A wide stance keeps your torso more upright, shifting work to the hips.',
    ['Knees pushed out over the toes', 'Chest up before the bar moves'], ['deadlift', 'trap-bar-deadlift']],
  ['kettlebell-swing', 'Kettlebell Swing', ['kb swing', 'russian swing', 'swings'], 'hinge', ['glutes', 'hamstrings'], ['kettlebell'], I,
    'An explosive hinge that builds power and conditioning at once.',
    ['Hike the bell back like a football snap', 'Snap the hips, let the arms float'], ['hip-thrust']],
  ['hip-thrust', 'Hip Thrust', ['barbell hip thrust', 'bb hip thrust', 'machine hip thrust', 'glute drive'], 'hinge', ['glutes', 'hamstrings'], ['barbell', 'machine', 'bench'], B,
    'The most direct glute builder there is, with your spine unloaded.',
    ['Chin tucked, ribs down', 'Pause one second at the top and squeeze'], ['glute-bridge']],
  ['glute-bridge', 'Glute Bridge', ['bridge', 'floor bridge'], 'hinge', ['glutes'], [], B,
    'A floor version of the hip thrust. Wakes the glutes up before leg work.',
    ['Drive through your heels', 'Squeeze at the top, not your lower back'], ['hip-thrust']],
  ['leg-curl', 'Leg Curl', ['hamstring curl', 'machine leg curl', 'lying leg curl', 'seated leg curl', 'leg curl machine'], 'isolation', ['hamstrings'], ['machine'], B,
    'Works the hamstrings at the knee, which hinges miss. Slow lowering is where it pays.',
    ['Hips pinned to the pad', 'Three seconds on the way down'], ['dumbbell-romanian-deadlift']],
  ['back-extension', 'Back Extension', ['45 degree back extension', 'hyperextension', 'back extension 45 bench', 'roman chair back extension'], 'hinge', ['lower back', 'glutes', 'hamstrings'], ['bench'], B,
    'Builds the endurance in your lower back that heavy lifting depends on. Start with bodyweight.',
    ['Hinge at the hips, keep the spine long', 'Stop at a straight line, no arching'], ['bird-dog']],

  ['standing-calf-raise', 'Standing Calf Raise', ['calf raise', 'machine calf raise', 'smith calf raise'], 'calves', ['calves'], ['machine'], B,
    'Calves respond to full range and patience. Stretch deep at the bottom.',
    ['Pause in the stretch at the bottom', 'Rise all the way onto the big toe'], ['seated-calf-raise']],
  ['seated-calf-raise', 'Seated Calf Raise', ['seated calf'], 'calves', ['calves'], ['machine'], B,
    'Bent knees shift the work to the deeper calf muscle that standing raises miss.',
    ['Slow and full range', 'No bouncing out of the bottom'], ['standing-calf-raise']],

  ['barbell-bench-press', 'Barbell Bench Press', ['bench press', 'flat bench press', 'flat barbell bench press', 'bb bench'], 'push_h', ['chest', 'triceps', 'shoulders'], ['barbell', 'bench'], I,
    'The benchmark upper-body press. Full range and a brief pause build real strength.',
    ['Shoulder blades pinned back and down', 'Touch the chest, pause, press'], ['dumbbell-bench-press', 'push-up']],
  ['dumbbell-bench-press', 'Dumbbell Bench Press', ['db bench press', 'flat dumbbell press', 'db press'], 'push_h', ['chest', 'triceps', 'shoulders'], ['dumbbell', 'bench'], B,
    'Each arm works on its own, so imbalances show up and get fixed.',
    ['Lower to chest level with elbows at 45°', 'Press up and slightly in'], ['barbell-bench-press', 'push-up']],
  ['incline-dumbbell-press', 'Incline Dumbbell Press', ['incline db press', 'incline dumbbell bench press', 'incline press'], 'push_h', ['upper chest', 'shoulders', 'triceps'], ['dumbbell', 'bench'], B,
    'The incline shifts the work to your upper chest. Best done first while you are fresh.',
    ['Bench at about 30°', 'Control the lowering, two counts'], ['dumbbell-bench-press']],
  ['incline-barbell-bench-press', 'Incline Barbell Bench Press', ['incline bench press', 'incline bb bench', 'incline barbell press'], 'push_h', ['upper chest', 'shoulders', 'triceps'], ['barbell', 'bench'], I,
    'The barbell version of the incline press. More load, same upper-chest focus.',
    ['Bench at about 30°', 'Touch high on the chest, then press'], ['incline-dumbbell-press']],
  ['dip', 'Dip', ['dips', 'parallel bar dip', 'chest dip', 'tricep dip'], 'push_v', ['chest', 'triceps', 'shoulders'], ['dip bars'], I,
    'A bodyweight press that builds chest and triceps together.',
    ['Lean forward slightly, elbows back', 'Lower until shoulders are level with elbows'], ['close-grip-bench-press', 'push-up']],
  ['close-grip-bench-press', 'Close-Grip Bench Press', ['close grip bench', 'cgbp'], 'push_h', ['triceps', 'chest'], ['barbell', 'bench'], I,
    'A narrower grip turns the bench into a heavy triceps builder.',
    ['Hands just inside shoulder width', 'Elbows stay close to your sides'], ['cable-pushdown']],
  ['push-up', 'Push-Up', ['pushup', 'press up'], 'push_h', ['chest', 'triceps', 'core'], [], B,
    'A moving plank that builds pressing strength anywhere.',
    ['Body in one straight line', 'Chest to the floor, then push it away'], ['dumbbell-bench-press']],
  ['cable-fly', 'Cable Fly', ['cable fly low to high', 'cable crossover', 'low to high cable fly', 'cable flye'], 'isolation', ['chest'], ['cable'], B,
    'Constant tension through the whole arc. Light weight, big squeeze.',
    ['Slight bend in the elbows, locked in', 'Bring your hands together and squeeze'], ['pec-deck']],
  ['pec-deck', 'Pec Deck', ['machine fly', 'chest fly machine'], 'isolation', ['chest'], ['machine'], B,
    'A guided fly that lets you focus purely on the squeeze.',
    ['Shoulders down and back', 'Hold the squeeze for a second'], ['cable-fly']],

  ['overhead-press', 'Overhead Press', ['ohp', 'military press', 'standing press', 'shoulder press', 'bb overhead press', 'db overhead press'], 'push_v', ['shoulders', 'triceps', 'core'], ['barbell', 'dumbbell'], I,
    'Pressing overhead builds strong shoulders and a stable trunk.',
    ['Squeeze glutes so you do not lean back', 'Head through once the bar passes your face'], ['seated-dumbbell-press', 'landmine-press']],
  ['seated-dumbbell-press', 'Seated Dumbbell Press', ['seated db shoulder press', 'seated shoulder press'], 'push_v', ['shoulders', 'triceps'], ['dumbbell', 'bench'], B,
    'Back support takes the balance out so the shoulders get all the work.',
    ['Start at ear height, palms forward', 'Press up without clanking the bells'], ['overhead-press']],
  ['half-kneeling-dumbbell-press', 'Half-Kneeling Dumbbell Press', ['half kneeling db press', 'half-kneeling press', 'half kneeling shoulder press'], 'push_v', ['shoulders', 'core'], ['dumbbell'], I,
    'Kneeling on one knee locks your hips, so your core has to keep you from leaning.',
    ['Squeeze the glute of the down knee', 'Press straight up, no side lean'], ['landmine-press', 'seated-dumbbell-press']],
  ['landmine-press', 'Landmine Press', ['single arm landmine press', 'angled press'], 'push_v', ['shoulders', 'upper chest'], ['barbell', 'landmine'], B,
    'The angled path is kind to cranky shoulders while still building pressing strength.',
    ['Press up and slightly forward', 'Ribs stay down'], ['half-kneeling-dumbbell-press']],
  ['arnold-press', 'Arnold Press', ['arnold dumbbell press'], 'push_v', ['shoulders', 'triceps'], ['dumbbell'], I,
    'A pressing twist that works the front and side of the shoulder through a longer path.',
    ['Start palms facing you at chin height', 'Rotate as you press, palms forward at the top'], ['seated-dumbbell-press']],
  ['lateral-raise', 'Lateral Raise', ['lateral raises', 'side raise', 'db lateral raise', 'side lateral raise'], 'isolation', ['side delts'], ['dumbbell', 'cable'], B,
    'Builds the side of the shoulder for width. Light and strict wins.',
    ['Lead with the elbows', 'Slow on the way down, no swinging'], ['cable-lateral-raise']],
  ['cable-lateral-raise', 'Cable Lateral Raise', ['cable side raise'], 'isolation', ['side delts'], ['cable'], B,
    'The cable keeps tension at the bottom where dumbbells go slack.',
    ['Stand side-on to the stack', 'Raise to shoulder height, not higher'], ['lateral-raise']],
  ['reverse-pec-deck', 'Reverse Pec Deck', ['reverse fly machine', 'rear delt fly', 'reverse fly'], 'isolation', ['rear delts', 'upper back'], ['machine'], B,
    'Balances all the pressing by training the back of the shoulders.',
    ['Arms long, sweep wide', 'Squeeze one second at the back'], ['face-pull']],
  ['face-pull', 'Face Pull', ['cable face pull', 'rope face pull'], 'pull_h', ['rear delts', 'upper back'], ['cable'], B,
    'Keeps shoulders healthy and posture upright.',
    ['Pull the rope apart toward your eyes', 'Finish with thumbs pointing back'], ['reverse-pec-deck', 'band-pull-apart']],
  ['band-pull-apart', 'Band Pull-Apart', ['band pull apart', 'pull aparts'], 'pull_h', ['rear delts', 'upper back'], ['band'], B,
    'A quick shoulder warm-up that wakes up the upper back.',
    ['Arms straight, pull the band to your chest', 'Control it back together'], ['face-pull']],

  ['cable-pushdown', 'Cable Pushdown', ['tricep pushdown', 'triceps pushdown', 'rope pushdown', 'cable tricep pushdown'], 'arms', ['triceps'], ['cable'], B,
    'Simple, joint-friendly triceps work you can push close to failure.',
    ['Elbows pinned to your sides', 'Lock out fully and squeeze'], ['overhead-triceps-extension']],
  ['skull-crusher', 'Skull Crusher', ['skull crushers', 'lying triceps extension', 'ez bar skull crusher'], 'arms', ['triceps'], ['ez bar', 'dumbbell'], I,
    'Lying extensions stretch and load the triceps hard.',
    ['Lower the bar toward your forehead, elbows still', 'Extend fully without flaring'], ['overhead-triceps-extension', 'cable-pushdown']],
  ['overhead-triceps-extension', 'Overhead Triceps Extension', ['overhead tricep extension', 'cable overhead extension'], 'arms', ['triceps'], ['cable', 'dumbbell'], B,
    'Arms overhead stretch the long head of the triceps for more growth.',
    ['Elbows point forward, not out', 'Full stretch behind your head'], ['cable-pushdown']],

  ['pull-up', 'Pull-Up', ['pull-ups', 'pullup', 'pullups', 'pull ups'], 'pull_v', ['lats', 'biceps', 'upper back'], ['pull-up bar'], I,
    'The best bodyweight back builder. Every rep from a dead hang counts.',
    ['Start from a full hang', 'Pull your elbows down to your ribs'], ['lat-pulldown', 'chin-up']],
  ['chin-up', 'Chin-Up', ['chin-ups', 'chinup', 'chin ups', 'underhand pull-up'], 'pull_v', ['lats', 'biceps'], ['pull-up bar'], I,
    'Palms facing you brings the biceps in and makes it a little easier than a pull-up.',
    ['Full dead hang at the bottom', 'Chest to the bar, not chin poking'], ['pull-up', 'lat-pulldown']],
  ['lat-pulldown', 'Lat Pulldown', ['pulldown', 'wide grip lat pulldown', 'cable pulldown'], 'pull_v', ['lats', 'biceps'], ['cable'], B,
    'The pull-up pattern with adjustable weight. Builds back width.',
    ['Lean back slightly, chest up', 'Drive your elbows to your hips'], ['pull-up', 'neutral-grip-lat-pulldown']],
  ['neutral-grip-lat-pulldown', 'Neutral-Grip Lat Pulldown', ['neutral grip pulldown', 'close grip pulldown', 'v-bar pulldown', 'neutral grip lat pulldown'], 'pull_v', ['lats', 'biceps'], ['cable'], B,
    'Palms facing each other is easy on the shoulders and lets you pull a bit heavier.',
    ['Chest up to meet the handle', 'Drive elbows to your hips'], ['lat-pulldown']],

  ['dumbbell-row', 'Dumbbell Row', ['single arm db row', 'single-arm dumbbell row', 'one arm dumbbell row', 'db row', 'single-arm db row'], 'pull_h', ['lats', 'upper back', 'biceps'], ['dumbbell', 'bench'], B,
    'One arm at a time with the bench as support. Big back, no lower-back strain.',
    ['Brace on the bench, back flat', 'Pull the dumbbell to your hip pocket'], ['seated-cable-row', 'chest-supported-row']],
  ['seated-cable-row', 'Seated Cable Row', ['cable row', 'seated row', 'low row'], 'pull_h', ['upper back', 'lats', 'biceps'], ['cable'], B,
    'Steady tension for the mid-back. Great for posture.',
    ['Chest up, no rocking', 'Squeeze your shoulder blades together'], ['dumbbell-row', 'chest-supported-row']],
  ['chest-supported-row', 'Chest-Supported Row', ['incline db row', 'seal row', 't-bar row machine'], 'pull_h', ['upper back', 'lats'], ['dumbbell', 'bench', 'machine'], B,
    'The pad holds your torso so your back does the work and your spine rests.',
    ['Chest stays glued to the pad', 'Pull elbows past your ribs'], ['seated-cable-row']],
  ['barbell-row', 'Barbell Row', ['bent over row', 'bb row', 'pendlay row'], 'pull_h', ['upper back', 'lats', 'lower back'], ['barbell'], I,
    'A heavy back builder that also challenges your hinge position.',
    ['Torso at about 45°, back flat', 'Pull the bar to your belly button'], ['chest-supported-row']],

  ['ez-bar-curl', 'EZ-Bar Curl', ['ez bar curl', 'ez curl', 'barbell curl'], 'arms', ['biceps'], ['ez bar'], B,
    'The angled grip is easier on the wrists than a straight bar.',
    ['Elbows stay at your sides', 'No swinging, control the lowering'], ['dumbbell-curl']],
  ['dumbbell-curl', 'Dumbbell Curl', ['db curl', 'bicep curl', 'dumbbell bicep curl'], 'arms', ['biceps'], ['dumbbell'], B,
    'Classic biceps work. Each arm pulls its own weight.',
    ['Turn the pinky up as you curl', 'Lower for two counts'], ['ez-bar-curl', 'hammer-curl']],
  ['spider-curl', 'Spider Curl', ['db spider curl', 'incline spider curl'], 'arms', ['biceps'], ['dumbbell', 'bench'], I,
    'Lying face down on an incline removes all cheating. Pure biceps.',
    ['Chest on the bench, arms hang straight', 'Squeeze hard at the top'], ['dumbbell-curl']],
  ['preacher-curl', 'Preacher Curl', ['ez preacher curl', 'machine preacher curl'], 'arms', ['biceps'], ['ez bar', 'dumbbell', 'machine'], B,
    'The pad locks your arms in place so the biceps do all the lifting.',
    ['Armpits snug to the top of the pad', 'Lower all the way, slowly'], ['spider-curl', 'ez-bar-curl']],
  ['hammer-curl', 'Hammer Curl', ['db hammer curl', 'neutral grip curl'], 'arms', ['brachialis', 'forearms', 'biceps'], ['dumbbell'], B,
    'Thumbs-up grip hits the brachialis and forearms that make arms look thick.',
    ['Thumbs point up the whole rep', 'Elbows stay still'], ['dumbbell-curl']],

  ['bird-dog', 'Bird Dog', ['bird dogs', 'birddog'], 'core', ['core', 'lower back', 'glutes'], [], B,
    'Teaches your trunk to stay still while your limbs move. Core training for a healthy back.',
    ['Reach opposite arm and leg long', 'Hold two seconds without the hips tipping'], ['dead-bug']],
  ['mcgill-curl-up', 'McGill Curl-Up', ['mcgill curl up', 'curl-up', 'curl up'], 'core', ['abs'], [], B,
    'An ab exercise designed to keep the spine neutral. Bracing, not crunching.',
    ['One knee bent, hands under your low back', 'Lift head and shoulders as one unit'], ['dead-bug', 'plank']],
  ['dead-bug', 'Dead Bug', ['dead bugs', 'deadbug'], 'core', ['abs', 'core'], [], B,
    'Trains your abs to keep your lower back flat while arms and legs move.',
    ['Low back glued to the floor', 'Move slowly, breathe out as you reach'], ['bird-dog', 'plank']],
  ['plank', 'Plank', ['front plank', 'forearm plank'], 'core', ['core'], [], B,
    'Builds the bracing you use in every big lift.',
    ['Squeeze glutes and quads', 'Ribs down, straight line head to heel'], ['dead-bug']],
  ['side-plank', 'Side Plank', ['side bridge'], 'core', ['obliques', 'core'], [], B,
    'Strengthens the sides of your trunk that protect your spine.',
    ['Hips high and stacked', 'Push the floor away with your forearm'], ['plank']],
  ['hanging-knee-raise', 'Hanging Knee Raise', ['hanging knee raises', 'knee raise'], 'core', ['abs', 'hip flexors'], ['pull-up bar'], B,
    'Curling the pelvis up trains the lower abs. Legs just come along for the ride.',
    ['Curl your pelvis toward your ribs', "Don't swing, control the way down"], ['dead-bug']],
  ['hanging-leg-raise', 'Hanging Leg Raise', ['hanging leg raises', 'leg raise', 'hanging straight leg raise'], 'core', ['abs', 'hip flexors'], ['pull-up bar'], I,
    'A harder knee raise with straight legs. Control is everything.',
    ['Kill the swing before each rep', 'Lift with your abs, not momentum'], ['hanging-knee-raise']],
  ['cable-woodchop', 'Cable Woodchop', ['woodchop', 'woodchops', 'cable wood chop', 'cable chop'], 'core', ['obliques', 'core'], ['cable'], B,
    'Rotation with control. Your trunk learns to turn and resist turning.',
    ['Pivot the back foot, arms stay long', 'Turn from the torso, not the arms'], ['pallof-press']],
  ['pallof-press', 'Pallof Press', ['anti rotation press'], 'core', ['obliques', 'core'], ['cable', 'band'], B,
    'Anti-rotation: the cable tries to twist you and you refuse.',
    ['Press straight out from your chest', 'Hold two seconds, no twisting'], ['cable-woodchop']],
  ['farmer-carry', 'Farmer Carry', ["farmer's walk", 'farmers carry', 'farmer walk'], 'carry', ['grip', 'core', 'traps'], ['dumbbell', 'kettlebell'], B,
    'Pick up heavy things and walk. Grip, posture and core in one move.',
    ['Stand tall, shoulders down', 'Short, quick steps'], ['plank']],
]

export const EXERCISE_LIBRARY: LibraryExercise[] = rows.map(
  ([slug, name, aliases, pattern, muscles, equipment, difficulty, rationale, cues, swaps]) => ({
    slug,
    name,
    aliases,
    pattern,
    muscles,
    equipment,
    difficulty,
    rationale,
    cues,
    swaps,
  })
)
