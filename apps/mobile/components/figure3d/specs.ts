import type { FigureSpec } from './rig'

/**
 * Per-exercise figure specs, keyed by exercise slug. Each one is reviewed by eye on the
 * Exercise demos screen before it ships. An exercise without a reviewed spec shows its
 * name and cues instead of a guess.
 *
 * Reading the numbers: a limb's angle in the world is the body's pitch minus the hip or
 * shoulder flex (0 = hanging straight down). Feet stay flat when ankle = -(pitch - hip flex + knee).
 */
export const FIGURE_SPECS: Record<string, FigureSpec> = {
  'lateral-raise': {
    says: 'Standing, dumbbells at your sides, raise both arms out to shoulder height with a slight bend in the elbows.',
    view: 0,
    anchor: { point: 'feet' },
    props: [{ kind: 'dumbbell', hand: 'both', along: 'z' }],
    a: { armR: { flex: 0, abd: 8, elbow: 12 }, legR: { flex: 0, abd: 4, knee: 4, ankle: -4 } },
    b: { armR: { flex: 8, abd: 85, elbow: 15 }, legR: { flex: 0, abd: 4, knee: 4, ankle: -4 } },
    tempo: [1.1, 1.8],
  },

  'dumbbell-romanian-deadlift': {
    says: 'Standing with dumbbells in front of your thighs, push the hips back with soft knees until your torso is near parallel, then stand tall.',
    view: 80,
    anchor: { point: 'feet' },
    props: [{ kind: 'dumbbell', hand: 'both', along: 'x' }],
    a: { pitch: 4, armR: { flex: 16, abd: 2, elbow: 0 }, legR: { flex: 4, abd: 3, knee: 8, ankle: -8 } },
    b: { pitch: 72, neck: -20, armR: { flex: 66, abd: 2, elbow: 0 }, legR: { flex: 80, abd: 3, knee: 18, ankle: -10 } },
    tempo: [1.3, 2],
  },

  'dumbbell-row': {
    says: 'One hand braced on a bench, back flat and near parallel to the floor, pull the dumbbell up to your hip, then lower it with a straight arm.',
    view: -70,
    anchor: { point: 'feet', at: [0, 0.07, -0.05] },
    props: [
      { kind: 'bench', at: [0, 0, 0], length: 1.1, under: 'handL', offset: [0, 0, 0.3] },
      { kind: 'dumbbell', hand: 'R', along: 'z' },
    ],
    planted: ['handL'],
    rests: [{ part: 'handL', on: 0 }],
    a: {
      pitch: 72,
      neck: -15,
      armR: { flex: 72, elbow: 4 },
      armL: { flex: 62, abd: 4, elbow: 10 },
      legR: { flex: 68, abd: 6, knee: 22, ankle: -26 },
      legL: { flex: 68, abd: 6, knee: 22, ankle: -26 },
    },
    b: {
      pitch: 72,
      neck: -15,
      armR: { flex: -40, abd: 10, elbow: 100 },
      armL: { flex: 62, abd: 4, elbow: 10 },
      legR: { flex: 68, abd: 6, knee: 22, ankle: -26 },
      legL: { flex: 68, abd: 6, knee: 22, ankle: -26 },
    },
    tempo: [0.9, 1.6],
  },

  'bulgarian-split-squat': {
    says: 'Rear foot laces-down on a bench behind you, lower straight down on the front leg until the thigh is about parallel, then drive up.',
    view: 85,
    anchor: { point: 'footR', at: [0, 0.07, 0.32] },
    props: [
      { kind: 'bench', at: [0, 0, 0], length: 0.6, under: 'footL', offset: [0, 0, -0.2] },
      { kind: 'dumbbell', hand: 'both', along: 'z' },
    ],
    planted: ['footL'],
    rests: [{ part: 'footL', on: 0 }],
    a: {
      pitch: 6,
      armR: { flex: 6, abd: 6, elbow: 0 },
      legR: { flex: 14, knee: 12, ankle: -4 },
      legL: { flex: -30, knee: 56, ankle: 85 },
    },
    b: {
      pitch: 14,
      armR: { flex: 14, abd: 6, elbow: 0 },
      legR: { flex: 92, knee: 98, ankle: -20 },
      legL: { flex: 2, knee: 100, ankle: 75 },
    },
    tempo: [1.1, 1.8],
  },

  'incline-dumbbell-press': {
    says: 'Lying back on a bench set to about 30 degrees, press the dumbbells up over your upper chest, then lower them to the sides of your chest.',
    view: 70,
    anchor: { point: 'pelvis', at: [0, 0.58, 0.1] },
    props: [
      { kind: 'bench', at: [0, 0, 0], length: 1.25, incline: 30 },
      { kind: 'dumbbell', hand: 'both', along: 'x' },
    ],
    a: {
      pitch: -60,
      armR: { flex: 0, abd: 60, elbow: 90 },
      legR: { flex: 32, abd: 14, knee: 95, ankle: -7 },
      reach: { handR: [-0.37, 0.82, -0.14], handL: [0.37, 0.82, -0.14] },
      elbows: [1, -0.45, -0.2],
    },
    b: {
      pitch: -60,
      armR: { flex: 90, abd: 8, elbow: 4 },
      legR: { flex: 32, abd: 14, knee: 95, ankle: -7 },
      reach: { handR: [-0.16, 1.26, 0.03], handL: [0.16, 1.26, 0.03] },
      elbows: [1, -0.45, -0.2],
    },
    tempo: [1, 2],
  },

  'neutral-grip-lat-pulldown': {
    says: 'Seated with thighs under the pad, lean back slightly and pull the handle down to your upper chest, elbows driving down toward your sides.',
    view: 60,
    anchor: { point: 'pelvis', at: [0, 0.6, 0] },
    props: [
      { kind: 'box', at: [0, 0.27, 0.05], size: [0.4, 0.5, 0.4], tone: 'steel' },
      { kind: 'box', at: [0, 0.72, 0.36], size: [0.36, 0.08, 0.12], tone: 'pad' },
      { kind: 'handle', hand: 'both' },
      { kind: 'cable', from: [0, 2.3, 0.12], to: 'hands' },
    ],
    a: {
      pitch: -6,
      armR: { flex: 168, abd: 12, elbow: 10 },
      legR: { flex: 84, abd: 8, knee: 90, ankle: 0 },
    },
    b: {
      pitch: -22,
      neck: 8,
      armR: { flex: 2, abd: 16, elbow: 112 },
      legR: { flex: 68, abd: 8, knee: 90, ankle: 0 },
    },
    tempo: [1, 1.8],
  },

  'cable-pushdown': {
    says: 'Standing tall at a high cable, elbows pinned to your sides, push the handle down until your arms are straight, then let it rise to just above 90 degrees.',
    view: 75,
    anchor: { point: 'feet' },
    props: [
      { kind: 'handle', hand: 'both' },
      { kind: 'cable', from: [0, 2.05, 0.5], to: 'hands' },
    ],
    a: { pitch: 8, armR: { flex: 8, abd: 4, elbow: 105 }, legR: { flex: 8, abd: 4, knee: 10, ankle: -10 } },
    b: { pitch: 8, armR: { flex: 10, abd: 4, elbow: 4 }, legR: { flex: 8, abd: 4, knee: 10, ankle: -10 } },
    tempo: [0.9, 1.6],
  },

  'ez-bar-curl': {
    says: 'Standing with the bar at arm’s length, curl it up to your upper chest keeping your elbows at your sides, then lower it all the way.',
    view: 75,
    anchor: { point: 'feet' },
    props: [{ kind: 'barbell', plateRadius: 0.12 }],
    a: { armR: { flex: 6, abd: 10, elbow: 4 }, legR: { flex: 0, abd: 4, knee: 4, ankle: -4 } },
    b: { armR: { flex: 12, abd: 10, elbow: 135 }, legR: { flex: 0, abd: 4, knee: 4, ankle: -4 } },
    tempo: [1, 2],
  },

  'hammer-curl': {
    says: 'Standing, dumbbells at your sides with thumbs pointing forward, curl them up keeping the thumbs up and elbows still, then lower slowly.',
    view: 70,
    anchor: { point: 'feet' },
    props: [{ kind: 'dumbbell', hand: 'both', along: 'z' }],
    a: { armR: { flex: 2, abd: 12, elbow: 4 }, legR: { flex: 0, abd: 4, knee: 4, ankle: -4 } },
    b: { armR: { flex: 8, abd: 12, elbow: 130 }, legR: { flex: 0, abd: 4, knee: 4, ankle: -4 } },
    tempo: [1, 2],
  },

  'overhead-press': {
    says: 'Standing with the bar resting at the front of your shoulders, press it straight up until your arms lock out overhead, head moving back as the bar passes your face and through once it clears.',
    view: 75,
    anchor: { point: 'feet' },
    props: [{ kind: 'barbell', plateRadius: 0.17 }],
    a: {
      neck: 0,
      armR: { flex: 30, elbow: 130 },
      legR: { flex: 0, abd: 5, knee: 3, ankle: -3 },
      reach: { handR: [-0.25, 1.33, 0.14], handL: [0.25, 1.33, 0.14] },
      elbows: [0.35, -0.6, 0.75],
    },
    via: {
      t: 0.45,
      pose: {
        pitch: -3,
        neck: -16,
        armR: { flex: 90, elbow: 70 },
        legR: { flex: -3, abd: 5, knee: 3, ankle: 0 },
        reach: { handR: [-0.25, 1.64, 0.15], handL: [0.25, 1.64, 0.15] },
        elbows: [0.8, -0.3, 0.4],
      },
    },
    b: {
      neck: 4,
      armR: { flex: 170, elbow: 5 },
      legR: { flex: 0, abd: 5, knee: 3, ankle: -3 },
      reach: { handR: [-0.25, 1.9, 0.05], handL: [0.25, 1.9, 0.05] },
      elbows: [1, 0, 0],
    },
    tempo: [1.1, 1.8],
  },

  'standing-calf-raise': {
    says: 'Shoulders under the pads and the balls of your feet on the step, lower your heels into a stretch, then rise as high as you can onto your toes.',
    view: 80,
    anchor: { point: 'toes', at: [0, 0.152, 0.12] },
    props: [
      { kind: 'box', at: [0, 0.075, 0.2], size: [0.6, 0.15, 0.24], tone: 'steel' },
      { kind: 'yoke' },
    ],
    rests: [{ part: 'footR', on: 0 }],
    a: { armR: { flex: 20, abd: 30, elbow: 120 }, legR: { flex: 0, abd: 4, knee: 2, ankle: -18 }, reach: { handR: [-0.27, 1.32, 0.16], handL: [0.27, 1.32, 0.16] }, elbows: [0.4, -1, 0.2] },
    b: { armR: { flex: 20, abd: 30, elbow: 120 }, legR: { flex: 0, abd: 4, knee: 0, ankle: 32 }, reach: { handR: [-0.27, 1.6, 0.16], handL: [0.27, 1.6, 0.16] }, elbows: [0.4, -1, 0.2] },
    tempo: [0.8, 1.8],
  },

  'reverse-lunge': {
    says: 'Standing with dumbbells at your sides, step one foot back and lower until the back knee nearly touches the floor, front shin close to vertical, then drive back up.',
    view: 85,
    anchor: { point: 'footL', at: [0.1, 0.07, 0.2] },
    props: [{ kind: 'dumbbell', hand: 'both', along: 'z' }],
    a: { armR: { flex: 2, abd: 7, elbow: 4 }, legL: { flex: 0, abd: 3, knee: 2, ankle: -2 }, legR: { flex: 0, abd: 3, knee: 2, ankle: -2 }, reach: { footR: [-0.18, 0.07, 0.2] } },

    via: { t: 0.3, pose: { pitch: 3, armR: { flex: 4, abd: 7, elbow: 4 }, legL: { flex: 4, abd: 3, knee: 6, ankle: -2 }, legR: { flex: -12, abd: 3, knee: 55, ankle: -30 }, reach: { footR: [-0.17, 0.2, -0.12] }, knees: [0, -0.4, 1] } },
    b: {
      pitch: 6,
      armR: { flex: 8, abd: 7, elbow: 4 },
      legL: { flex: 96, abd: 3, knee: 92, ankle: -10 },
      legR: { flex: -14, abd: 3, knee: 80, ankle: -50 },
      reach: { footR: [-0.15, 0.17, -0.56] },
      knees: [0, -1, 0.15],
    },
    tempo: [1.3, 1.6],
  },

  'cable-fly': {
    says: 'Standing between two low pulleys, arms out and down with a slight bend at the elbows, sweep your hands up and together in front of your upper chest.',
    view: 30,
    anchor: { point: 'feet' },
    props: [
      { kind: 'handle', hand: 'both' },
      { kind: 'cable', from: [-0.95, 0.15, 0.05], to: 'handR' },
      { kind: 'cable', from: [0.95, 0.15, 0.05], to: 'handL' },
    ],
    a: { pitch: 6, armR: { flex: 14, abd: 42, elbow: 16 }, legR: { flex: 6, abd: 8, knee: 8, ankle: -8 }, reach: { handR: [-0.58, 0.88, 0.12], handL: [0.58, 0.88, 0.12] }, elbows: [0.2, 0.4, -1] },
    b: { pitch: 6, armR: { flex: 80, abd: 0, horiz: -12, elbow: 16 }, legR: { flex: 6, abd: 8, knee: 8, ankle: -8 }, reach: { handR: [-0.05, 1.3, 0.5], handL: [0.05, 1.3, 0.5] }, elbows: [1, -0.3, -0.3] },
    tempo: [1.1, 1.8],
  },

  'half-kneeling-dumbbell-press': {
    says: 'Half kneeling, one knee down and the other foot forward, press the dumbbell from the shoulder straight up overhead on the down-knee side, without leaning.',
    view: 30,
    anchor: { point: 'footL', at: [0.12, 0.07, 0.42] },
    props: [{ kind: 'dumbbell', hand: 'R', along: 'x' }],
    rests: [{ part: 'shinR', on: 'floor' }],
    a: {
      armR: { flex: 12, abd: 78, elbow: 100 },
      armL: { flex: 4, abd: 14, elbow: 20 },
      legL: { flex: 90, abd: 6, knee: 90, ankle: 0 },
      legR: { flex: 0, abd: 6, knee: 90, ankle: 70 },
      reach: { handR: [-0.31, 0.97, 0.07] },
      elbows: [0.6, -1, 0.15],
    },
    b: {
      armR: { flex: 10, abd: 168, elbow: 6 },
      armL: { flex: 4, abd: 14, elbow: 20 },
      legL: { flex: 90, abd: 6, knee: 90, ankle: 0 },
      legR: { flex: 0, abd: 6, knee: 90, ankle: 70 },
      reach: { handR: [-0.23, 1.48, 0.01] },
      elbows: [1, -0.2, 0.1],
    },
    tempo: [1, 1.8],
  },

  'barbell-bench-press': {
    says: 'Lying on a flat bench, feet planted, lower the bar to touch your mid-chest with elbows angled out about 45 degrees, pause, then press back up over your shoulders.',
    view: 65,
    anchor: { point: 'pelvis', at: [0, 0.53, 0.25] },
    props: [{ kind: 'bench', at: [0, 0, -0.14], length: 1.25 }, { kind: 'barbell' }],
    planted: ['footR', 'footL'],
    rests: [{ part: 'torso', on: 0 }, { part: 'head', on: 0 }],
    a: {
      pitch: -90,
      armR: { flex: 90, elbow: 5 },
      legR: { flex: -30, abd: 14, knee: 75, ankle: -15 },
      reach: { handR: [-0.28, 1.07, -0.12], handL: [0.28, 1.07, -0.12], footR: [-0.27, 0.07, 0.72], footL: [0.27, 0.07, 0.72] },
      elbows: [1, -0.7, -0.2],
    },
    b: {
      pitch: -90,
      armR: { flex: 20, elbow: 90 },
      legR: { flex: -30, abd: 14, knee: 75, ankle: -15 },
      reach: { handR: [-0.3, 0.69, -0.03], handL: [0.3, 0.69, -0.03] },
      elbows: [1, -0.7, -0.2],
    },
    tempo: [1.6, 1.1],
  },

  'close-grip-bench-press': {
    says: 'Lying on a flat bench with hands just inside shoulder width, lower the bar to your lower chest keeping your elbows close to your sides, then press back up.',
    view: 65,
    anchor: { point: 'pelvis', at: [0, 0.53, 0.25] },
    props: [{ kind: 'bench', at: [0, 0, -0.14], length: 1.25 }, { kind: 'barbell' }],
    planted: ['footR', 'footL'],
    rests: [{ part: 'torso', on: 0 }, { part: 'head', on: 0 }],
    a: {
      pitch: -90,
      armR: { flex: 90, elbow: 5 },
      legR: { flex: -30, abd: 14, knee: 75, ankle: -15 },
      reach: { handR: [-0.16, 1.07, -0.1], handL: [0.16, 1.07, -0.1], footR: [-0.27, 0.07, 0.72], footL: [0.27, 0.07, 0.72] },
      elbows: [0.35, -1, 0],
    },
    b: {
      pitch: -90,
      armR: { flex: 20, elbow: 100 },
      legR: { flex: -30, abd: 14, knee: 75, ankle: -15 },
      reach: { handR: [-0.16, 0.69, 0.02], handL: [0.16, 0.69, 0.02] },
      elbows: [0.35, -1, 0],
    },
    tempo: [1.6, 1.1],
  },

  'belt-squat': {
    says: 'Standing on the platform with the belt around your hips and hands on the rail, sit straight down until your thighs are about parallel, staying tall, then drive up through your whole foot.',
    view: 80,
    anchor: { point: 'feet', at: [0, 0.27, 0] },
    props: [
      { kind: 'box', at: [-0.24, 0.1, 0.02], size: [0.34, 0.2, 0.5], tone: 'steel' },
      { kind: 'box', at: [0.24, 0.1, 0.02], size: [0.34, 0.2, 0.5], tone: 'steel' },
      { kind: 'box', at: [0, 0.98, 0.44], size: [0.9, 0.05, 0.05], tone: 'steel' },
      { kind: 'pad', on: 'root', at: [0, 0.02, 0], size: [0.42, 0.1, 0.28] },
    ],
    rests: [{ part: 'footR', on: 0 }, { part: 'footL', on: 1 }],
    a: { pitch: 4, armR: { flex: 40, elbow: 30 }, legR: { flex: 4, abd: 12, knee: 6, ankle: -6 }, reach: { handR: [-0.24, 1.045, 0.44], handL: [0.24, 1.045, 0.44] }, elbows: [0.4, -1, -0.3] },
    b: { pitch: 16, armR: { flex: 60, elbow: 20 }, legR: { flex: 104, abd: 14, knee: 112, ankle: -24 }, reach: { handR: [-0.24, 1.045, 0.44], handL: [0.24, 1.045, 0.44] }, elbows: [0.4, -1, -0.3] },
    tempo: [1.6, 1.2],
  },

  'leg-curl': {
    says: 'Lying face down with the pad just above your heels and hips pressed into the bench, curl your heels toward your glutes, then lower over three seconds.',
    view: 85,
    anchor: { point: 'pelvis', at: [0, 0.63, 0] },
    props: [
      { kind: 'box', at: [0, 0.27, 0.45], size: [0.12, 0.54, 0.5], tone: 'steel' },
      { kind: 'box', at: [0, 0.505, 0.38], size: [0.36, 0.07, 1.0], tone: 'pad' },
      { kind: 'pad', on: 'ankleR', at: [0.095, 0.05, -0.06], size: [0.4, 0.09, 0.09], roller: true },
    ],
    rests: [{ part: 'pelvis', on: 1 }, { part: 'torso', on: 1 }],
    a: { pitch: 90, neck: -35, armR: { flex: 170, abd: 20, elbow: 60 }, legR: { flex: 0, abd: 4, knee: 0, ankle: 10 } },
    b: { pitch: 90, neck: -35, armR: { flex: 170, abd: 20, elbow: 60 }, legR: { flex: 0, abd: 4, knee: 115, ankle: 0 } },
    tempo: [1, 3],
  },

  'seated-calf-raise': {
    says: 'Seated with the pad on your lower thighs and the balls of your feet on the block, let your heels sink into a full stretch, then press up as high as you can.',
    view: 80,
    anchor: { point: 'pelvis', at: [0, 0.556, -0.02] },
    props: [
      { kind: 'box', at: [0, 0.075, 0.6], size: [0.5, 0.15, 0.2], tone: 'steel' },
      { kind: 'box', at: [0, 0.24, 0.02], size: [0.42, 0.48, 0.38], tone: 'steel' },
      { kind: 'pad', on: 'kneeR', at: [0.095, 0.11, 0.1], size: [0.42, 0.08, 0.16] },
    ],
    rests: [{ part: 'pelvis', on: 1 }],
    // The balls of the feet stay on the block; the ankles rise as the heels lift.
    a: { armR: { flex: 50, abd: 10, elbow: 50 }, legR: { flex: 90, abd: 8, knee: 92, ankle: -16 }, reach: { footR: [-0.15, 0.204, 0.425], footL: [0.15, 0.204, 0.425] } },
    b: { armR: { flex: 50, abd: 10, elbow: 50 }, legR: { flex: 90, abd: 8, knee: 92, ankle: 28 }, reach: { footR: [-0.15, 0.3, 0.435], footL: [0.15, 0.3, 0.435] } },
    tempo: [0.9, 1.8],
  },

  'chin-up': {
    says: 'Hanging from the bar with palms facing you, hands shoulder-width, pull your chest up toward the bar with elbows driving down in front of you, then lower to a full hang.',
    view: 70,
    anchor: { point: 'shoulders', at: [0, 1.66, 0.04] },
    props: [{ kind: 'bar', at: [0, 2.25, 0.05], width: 1.1 }],
    a: { armR: { flex: 175, elbow: 5 }, legR: { flex: 4, abd: 4, knee: 35, ankle: 20 }, reach: { handR: [-0.2, 2.23, 0.05], handL: [0.2, 2.23, 0.05] }, elbows: [0.2, -0.3, 1] },
    b: { pitch: -8, armR: { flex: 30, elbow: 140 }, legR: { flex: 12, abd: 4, knee: 40, ankle: 20 }, lift: [0, 0.45, -0.07], reach: { handR: [-0.2, 2.23, 0.05], handL: [0.2, 2.23, 0.05] }, elbows: [0.2, -1, 0.7] },
    tempo: [1.2, 2],
  },

  'pull-up': {
    says: 'Hanging from the bar with palms facing away, hands wider than your shoulders, pull your elbows down to your ribs until your chin clears the bar, then lower to a full hang.',
    view: 20,
    anchor: { point: 'shoulders', at: [0, 1.67, 0.03] },
    props: [{ kind: 'bar', at: [0, 2.25, 0.05], width: 1.3 }],
    a: { armR: { flex: 170, abd: 20, elbow: 5 }, legR: { flex: 4, abd: 4, knee: 35, ankle: 20 }, reach: { handR: [-0.36, 2.23, 0.05], handL: [0.36, 2.23, 0.05] }, elbows: [1, -0.2, 0] },
    b: { pitch: -6, armR: { flex: 20, abd: 70, elbow: 110 }, legR: { flex: 10, abd: 4, knee: 40, ankle: 20 }, lift: [0, 0.42, -0.04], reach: { handR: [-0.36, 2.23, 0.05], handL: [0.36, 2.23, 0.05] }, elbows: [1, -0.6, -0.1] },
    tempo: [1.2, 2],
  },

  'hanging-knee-raise': {
    says: 'Hanging from the bar with straight arms and no swing, curl your knees up toward your chest by tilting your pelvis, then lower them under control.',
    view: 80,
    anchor: { point: 'hands', at: [0, 2.23, 0.05] },
    props: [{ kind: 'bar', at: [0, 2.25, 0.05], width: 1.2 }],
    a: { armR: { flex: 175, abd: 10, elbow: 4 }, legR: { flex: 2, abd: 4, knee: 12, ankle: 20 } },
    b: { pitch: -12, armR: { flex: 163, abd: 10, elbow: 4 }, legR: { flex: 110, abd: 6, knee: 115, ankle: 20 } },
    tempo: [1.2, 1.8],
  },

  'hanging-leg-raise': {
    says: 'Hanging from the bar with no swing, lift your legs straight up to hip height or higher using your abs, then lower them slowly.',
    view: 80,
    anchor: { point: 'hands', at: [0, 2.23, 0.05] },
    props: [{ kind: 'bar', at: [0, 2.25, 0.05], width: 1.2 }],
    a: { armR: { flex: 175, abd: 10, elbow: 4 }, legR: { flex: 2, abd: 4, knee: 4, ankle: 25 } },
    b: { pitch: -14, armR: { flex: 161, abd: 10, elbow: 4 }, legR: { flex: 100, abd: 4, knee: 6, ankle: 25 } },
    tempo: [1.3, 2],
  },

  'dead-bug': {
    says: 'Lying on your back, arms straight up and knees over hips bent to 90 degrees, slowly lower one arm overhead and the opposite leg toward the floor while your low back stays down, then return.',
    view: 70,
    anchor: { point: 'pelvis', at: [0, 0.095, 0] },
    rests: [{ part: 'torso', on: 'floor' }, { part: 'pelvis', on: 'floor' }],
    a: { pitch: -90, armR: { flex: 90, abd: 6, elbow: 2 }, armL: { flex: 90, abd: 6, elbow: 2 }, legR: { flex: 90, abd: 6, knee: 90, ankle: 0 }, legL: { flex: 90, abd: 6, knee: 90, ankle: 0 } },
    b: { pitch: -90, armR: { flex: 168, abd: 8, elbow: 4 }, armL: { flex: 90, abd: 6, elbow: 2 }, legR: { flex: 90, abd: 6, knee: 90, ankle: 0 }, legL: { flex: 16, abd: 6, knee: 6, ankle: -10 } },
    tempo: [2, 1.6],
  },

  'mcgill-curl-up': {
    says: 'Lying on your back with one knee bent and hands under your low back, lift your head and shoulders a few centimetres as one unit, hold, then lower.',
    view: 75,
    anchor: { point: 'pelvis', at: [0, 0.095, 0] },
    rests: [{ part: 'pelvis', on: 'floor' }],
    a: { pitch: -90, armR: { flex: 0, abd: 14, elbow: 15 }, legR: { flex: 50, abd: 6, knee: 100, ankle: 5 }, legL: { flex: 0, abd: 4, knee: 2, ankle: -10 } },
    b: { pitch: -90, spine: 14, armR: { flex: -4, abd: 14, elbow: 15 }, legR: { flex: 50, abd: 6, knee: 100, ankle: 5 }, legL: { flex: 0, abd: 4, knee: 2, ankle: -10 } },
    tempo: [1.2, 1.5],
  },

  'bird-dog': {
    says: 'On hands and knees with a flat back, reach one arm forward and the opposite leg back until both are level with your body, hold, then return without the hips tipping.',
    view: 70,
    anchor: { point: 'pelvis', at: [0, 0.508, 0] },
    rests: [{ part: 'handL', on: 'floor' }, { part: 'shinR', on: 'floor' }],
    a: { pitch: 70, armR: { flex: 70, abd: 4, elbow: 0 }, armL: { flex: 70, abd: 4, elbow: 0 }, legR: { flex: 70, abd: 4, knee: 90, ankle: 95 }, legL: { flex: 70, abd: 4, knee: 90, ankle: 95 } },
    b: { pitch: 70, armR: { flex: 160, abd: 4, elbow: 0 }, armL: { flex: 70, abd: 4, elbow: 0 }, legR: { flex: 70, abd: 4, knee: 90, ankle: 95 }, legL: { flex: -20, abd: 4, knee: 0, ankle: 45 } },
    tempo: [1.4, 1.4],
  },

  'seated-cable-row': {
    says: 'Seated tall with feet on the platform and knees soft, pull the handle to your lower ribs while squeezing your shoulder blades together, then let your arms straighten without rocking.',
    view: 80,
    anchor: { point: 'pelvis', at: [0, 0.474, 0] },
    props: [
      { kind: 'box', at: [0, 0.2, -0.02], size: [0.34, 0.4, 0.6], tone: 'pad' },
      { kind: 'box', at: [0, 0.22, 1.02], size: [0.6, 0.4, 0.05], tone: 'steel' },
      { kind: 'handle', hand: 'both' },
      { kind: 'cable', from: [0, 0.42, 1.25], to: 'hands' },
    ],
    planted: ['footR', 'footL'],
    rests: [{ part: 'pelvis', on: 0 }],
    a: {
      pitch: 4,
      armR: { flex: 85, elbow: 5 },
      legR: { flex: 84, abd: 8, knee: 30, ankle: -40 },
      reach: { handR: [-0.07, 0.83, 0.62], handL: [0.07, 0.83, 0.62], footR: [-0.15, 0.3, 0.78], footL: [0.15, 0.3, 0.78] },
      elbows: [0.2, -1, 0],
    },
    b: {
      pitch: -2,
      armR: { flex: -20, elbow: 100 },
      legR: { flex: 84, abd: 8, knee: 30, ankle: -40 },
      reach: { handR: [-0.07, 0.8, 0.3], handL: [0.07, 0.8, 0.3] },
      elbows: [1, -0.3, -0.8],
    },
    tempo: [1, 1.8],
  },

  'reverse-pec-deck': {
    says: 'Seated facing the pad with arms straight out in front at shoulder height, sweep your arms wide and back until they line up with your shoulders, squeeze, then return.',
    view: 20,
    anchor: { point: 'pelvis', at: [0, 0.554, 0] },
    props: [
      { kind: 'box', at: [0, 0.24, 0.02], size: [0.4, 0.48, 0.4], tone: 'steel' },
      { kind: 'box', at: [0, 0.78, 0.14], size: [0.24, 0.24, 0.06], tone: 'pad' },
      { kind: 'handle', hand: 'both' },
    ],
    rests: [{ part: 'pelvis', on: 0 }],
    a: { armR: { flex: 90, horiz: 0, elbow: 8 }, legR: { flex: 90, abd: 10, knee: 92, ankle: 2 } },
    b: { armR: { flex: 90, horiz: 92, elbow: 8 }, legR: { flex: 90, abd: 10, knee: 92, ankle: 2 } },
    tempo: [1, 1.8],
  },

  'cable-woodchop': {
    says: 'Standing side-on to a high cable with arms long, turn from your torso to pull the handle diagonally down across your body to the opposite hip, pivoting the back foot, then return slowly.',
    view: 10,
    anchor: { point: 'feet' },
    props: [
      { kind: 'handle', hand: 'both' },
      { kind: 'cable', from: [-1.15, 2.0, 0.25], to: 'hands' },
    ],
    touching: [['forearmR', 'forearmL'], ['handR', 'handL']],
    a: { twist: -38, spine: 4, armR: { flex: 110, elbow: 8 }, legR: { flex: 0, abd: 12, knee: 10, ankle: -10 }, reach: { handR: [-0.58, 1.62, 0.45], handL: [-0.5, 1.6, 0.47] }, elbows: [0.3, -0.6, 1] },
    via: { t: 0.5, pose: { twist: 4, spine: 6, armR: { flex: 80, elbow: 8 }, legR: { flex: 0, abd: 12, knee: 12, ankle: -12 }, reach: { handR: [-0.02, 1.3, 0.62], handL: [0.06, 1.3, 0.62] }, elbows: [0.3, -0.6, 1] } },
    b: { twist: 50, spine: 10, armR: { flex: 40, elbow: 8 }, legR: { flex: 0, abd: 12, knee: 14, ankle: -14 }, reach: { handR: [0.5, 1.0, 0.6], handL: [0.58, 1.02, 0.56] }, elbows: [0.3, -0.6, 1] },
    tempo: [1.1, 1.8],
  },

  'spider-curl': {
    says: 'Chest down on an incline bench with your arms hanging straight below the top of the pad, curl the weights up toward your shoulders, squeeze hard, then lower all the way.',
    view: 50,
    anchor: { point: 'shoulders', at: [0, 0.95, 0.36] },
    props: [
      { kind: 'box', at: [0, 0.682, 0.276], size: [0.3, 0.07, 0.42], tone: 'pad', tilt: -45 },
      { kind: 'box', at: [0, 0.27, 0.3], size: [0.08, 0.54, 0.08], tone: 'steel' },
      { kind: 'dumbbell', hand: 'both', along: 'x' },
    ],
    planted: ['footR', 'footL'],
    rests: [{ part: 'torso', on: 0 }],
    a: { pitch: 45, armR: { flex: 45, abd: 8, elbow: 4 }, legR: { flex: 45, abd: 6, knee: 10, ankle: -35 }, reach: { footR: [-0.15, 0.07, -0.5], footL: [0.15, 0.07, -0.5] } },
    b: { pitch: 45, armR: { flex: 50, abd: 8, elbow: 130 }, legR: { flex: 45, abd: 6, knee: 10, ankle: -35 } },
    tempo: [1, 2],
  },

  'hip-thrust': {
    says: 'Upper back on the edge of a bench and the bar across your hips, drive through your heels to lift your hips until your body is flat from shoulders to knees, chin tucked, pause, then lower.',
    view: 80,
    anchor: { point: 'shoulders', at: [0, 0.56, 0] },
    props: [{ kind: 'bench', at: [0, 0, -0.16], length: 1.1, yaw: 90 }, { kind: 'hipBar' }],
    planted: ['footR', 'footL'],
    rests: [{ part: 'torso', on: 0 }],
    a: {
      pitch: -40,
      neck: 30,
      armR: { flex: 20, abd: 70, elbow: 20 },
      legR: { flex: 20, abd: 10, knee: 100, ankle: -40 },
      reach: { footR: [-0.2, 0.07, 0.82], footL: [0.2, 0.07, 0.82] },
    },
    b: { pitch: -90, neck: 40, lift: [0, -0.025, 0], armR: { flex: 20, abd: 70, elbow: 20 }, legR: { flex: 0, abd: 10, knee: 90, ankle: 0 } },
    tempo: [1, 1.6],
  },

  'hack-squat': {
    says: 'Back flat against the sled pad with shoulders under the pads and feet on the platform, lower slowly until your thighs are about parallel, then drive the sled back up.',
    view: 80,
    anchor: { point: 'shoulders', at: [0, 1.3, -0.2] },
    props: [
      { kind: 'box', at: [0, 0.12, 0.5], size: [0.7, 0.24, 0.55], tone: 'steel' },
      { kind: 'box', at: [0, 0.99, -0.3], size: [0.5, 0.05, 1.4], tone: 'steel', tilt: 55 },
      { kind: 'pad', on: 'chest', at: [0, 0.1, -0.14], size: [0.42, 0.55, 0.06] },
      { kind: 'pad', on: 'chest', at: [-0.17, 0.25, -0.02], size: [0.14, 0.05, 0.16] },
      { kind: 'pad', on: 'chest', at: [0.17, 0.25, -0.02], size: [0.14, 0.05, 0.16] },
    ],
    planted: ['footR', 'footL'],
    rests: [{ part: 'footR', on: 0 }],
    a: { pitch: -35, armR: { flex: 40, abd: 30, elbow: 125 }, legR: { flex: 30, abd: 10, knee: 20, ankle: 25 }, reach: { footR: [-0.16, 0.31, 0.45], footL: [0.16, 0.31, 0.45] } },
    b: { pitch: -35, armR: { flex: 40, abd: 30, elbow: 125 }, legR: { flex: 30, abd: 10, knee: 20, ankle: 25 }, lift: [0, -0.37, 0.26] },
    tempo: [1.8, 1.2],
  },

  'leg-press': {
    says: 'Seated with your back on the pad and feet flat on the platform, lower it until your knees come toward your chest, then press it away without locking your knees.',
    view: 82,
    anchor: { point: 'pelvis', at: [0, 0.47, 0] },
    props: [
      { kind: 'box', at: [0, 0.18, 0.05], size: [0.45, 0.36, 0.45], tone: 'steel' },
      { kind: 'box', at: [0, 0.5, -0.29], size: [0.45, 0.08, 0.65], tone: 'pad', tilt: 35 },
      { kind: 'box', at: [0, 0.83, 0.8], size: [0.7, 0.04, 1.0], tone: 'steel', tilt: -45 },
      { kind: 'pad', on: 'ankleR', at: [0.15, -0.085, 0.06], size: [0.75, 0.03, 0.4] },
    ],
    rests: [{ part: 'torso', on: 1 }],
    a: { pitch: -55, armR: { flex: 10, abd: 25, elbow: 40 }, legR: { flex: 110, abd: 12, knee: 120, ankle: -10 }, reach: { footR: [-0.15, 0.75, 0.45], footL: [0.15, 0.75, 0.45] } },
    b: { pitch: -55, armR: { flex: 10, abd: 25, elbow: 40 }, legR: { flex: 110, abd: 12, knee: 120, ankle: -10 }, reach: { footR: [-0.15, 0.96, 0.66], footL: [0.15, 0.96, 0.66] } },
    tempo: [1.2, 1.8],
  },

  'back-extension': {
    says: 'Hips on the pad and heels under the rollers, body in a straight line, hinge at the hips to lower your torso, then lift back to a straight line without arching.',
    view: 85,
    anchor: { point: 'pelvis', at: [0, 1.0, 0] },
    props: [
      { kind: 'box', at: [0, 0.778, -0.062], size: [0.4, 0.07, 0.28], tone: 'pad', tilt: -50 },
      { kind: 'box', at: [0, 0.38, -0.12], size: [0.08, 0.76, 0.08], tone: 'steel' },
      { kind: 'box', at: [0, 0.13, -0.6], size: [0.5, 0.26, 0.34], tone: 'steel' },
    ],
    planted: ['footR', 'footL'],
    rests: [{ part: 'pelvis', on: 0 }],
    a: { pitch: 40, armR: { flex: 40, abd: 10, horiz: -40, elbow: 140 }, legR: { flex: 0, abd: 5, knee: 4, ankle: -44 } },
    b: { pitch: 112, neck: 10, armR: { flex: 40, abd: 10, horiz: -40, elbow: 140 }, legR: { flex: 0, abd: 5, knee: 4, ankle: -44 } },
    tempo: [1.4, 1.6],
  },
}

export function figureSpecFor(slug: string | null | undefined): FigureSpec | null {
  return slug ? FIGURE_SPECS[slug] ?? null : null
}
