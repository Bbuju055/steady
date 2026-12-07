// Generated from apps/api/src/services/figures/rig.ts and the reviewed figure specs.
// Don't edit by hand: run `pnpm --filter @steady/api edge:sync-draft`.

export const RIG_SOURCE = "/**\n * The mannequin's proportions and the pose format every exercise spec uses.\n *\n * Units are metres for a 1.75 m person. The figure faces +Z, up is +Y, its right\n * side is -X. Angles in specs are degrees in plain anatomical terms:\n *  - hip / shoulder `flex`: limb swings forward (90 = pointing straight ahead)\n *  - `abd`: limb swings out to the side (90 = straight out)\n *  - `knee`, `elbow`: bend (0 = straight)\n *  - `spine`: trunk bends forward over the hips; `twist` turns the chest (+ = toward the figure's left)\n *  - root `pitch`: the whole body tips forward (90 = lying face down), negative tips back\n */\n\nexport const BONE = {\n  hipHalfWidth: 0.095,\n  lowerSpine: 0.2,\n  upperSpine: 0.24,\n  shoulderHalfWidth: 0.19,\n  neck: 0.09,\n  headRadius: 0.105,\n  upperArm: 0.3,\n  forearm: 0.26,\n  hand: 0.08,\n  thigh: 0.44,\n  shin: 0.43,\n  ankleHeight: 0.07,\n  foot: 0.2,\n} as const\n\nexport const LIMB_RADIUS = { upperArm: 0.045, forearm: 0.038, thigh: 0.068, shin: 0.05, torso: 0.13 } as const\n\nexport interface ArmPose {\n  flex: number\n  abd?: number\n\n  horiz?: number\n\n  rot?: number\n  elbow: number\n}\n\nexport interface LegPose {\n  flex: number\n  abd?: number\n  knee: number\n\n  ankle?: number\n}\n\nexport interface Pose {\n  pitch?: number\n  roll?: number\n  yaw?: number\n  spine?: number\n  twist?: number\n  neck?: number\n  armR: ArmPose\n\n  armL?: ArmPose\n  legR: LegPose\n  legL?: LegPose\n  /**\n   * Put a hand or foot exactly here (world metres), solving the shoulder and elbow (or hip and\n   * knee) to reach it. Between two poses that both set a point, it travels in a straight line,\n   * which is how a bar path should look. The limb's angles above are then ignored.\n   */\n  reach?: Partial<Record<Limb, Vec3>>\n\n  elbows?: Vec3\n\n  knees?: Vec3\n\n  lift?: Vec3\n}\n\nexport type Limb = 'handR' | 'handL' | 'footR' | 'footL'\nexport type Joint = 'root' | 'chest' | 'kneeR' | 'ankleR' | 'handR' | 'handL'\n\nexport type Vec3 = [number, number, number]\n\n/** Which point of the body is pinned in the world, so the rest moves around it. */\nexport type Anchor =\n  | { point: 'feet'; at?: Vec3 }\n  | { point: 'footR' | 'footL'; at: Vec3 }\n  | { point: 'hands'; at: Vec3 }\n  | { point: 'pelvis'; at: Vec3 }\n  | { point: 'knees'; at: Vec3 }\n  | { point: 'shoulders'; at: Vec3 }\n  | { point: 'toes'; at: Vec3 }\n\nexport type Prop =\n  /** `under` places the bench beneath a hand or foot as posed at the start of the rep, so contact is exact. */\n  | { kind: 'bench'; at: Vec3; length?: number; height?: number; incline?: number; yaw?: number; under?: 'handL' | 'handR' | 'footL' | 'footR'; offset?: Vec3 }\n\n  | { kind: 'box'; at: Vec3; size: Vec3; tone?: 'steel' | 'pad'; tilt?: number }\n  | { kind: 'bar'; at: Vec3; width?: number }\n  | { kind: 'cable'; from: Vec3; to: 'handR' | 'handL' | 'hands' }\n  | { kind: 'dumbbell'; hand: 'R' | 'L' | 'both'; along?: 'x' | 'y' | 'z' }\n  | { kind: 'kettlebell'; hand: 'R' | 'L' | 'both' }\n  | { kind: 'barbell'; plates?: boolean; plateRadius?: number }\n  | { kind: 'handle'; hand: 'R' | 'L' | 'both' }\n  | { kind: 'hipBar' }\n  | { kind: 'yoke' }\n\n  | { kind: 'pad'; on: Joint; at: Vec3; size: Vec3; roller?: boolean }\n\nexport interface FigureSpec {\n  a: Pose\n  b: Pose\n\n  via?: { t: number; pose: Pose }\n  anchor: Anchor\n  props?: Prop[]\n\n  view?: number\n\n  tempo?: [number, number]\n  /** Breathe in place instead of moving (planks, holds). */\n  hold?: boolean\n\n  says: string\n  /**\n   * Body parts that rest on something for the whole rep, so they must stay in contact\n   * (never float above it or sink into it). `on` is 'floor' or the index of a prop in `props`.\n   */\n  rests?: { part: PartName; on: 'floor' | number }[]\n  /**\n   * Hands or feet that stay exactly where they are in the start pose for the whole rep, e.g. the\n   * rear foot on the bench in a split squat. The hip and knee (or shoulder and elbow) are solved\n   * so the limb reaches that spot; the spec's own angles for that limb are only a starting guess.\n   */\n  planted?: Limb[]\n  /** Pairs of body parts that touch on purpose, e.g. a hand braced on a thigh. */\n  touching?: [PartName, PartName][]\n}\n\ntype Side = 'R' | 'L'\nexport type PartName =\n  | 'pelvis'\n  | 'barbell'\n  | 'torso'\n  | 'head'\n  | `${'upperArm' | 'forearm' | 'hand' | 'thigh' | 'shin' | 'foot' | 'dumbbell' | 'kettlebell'}${Side}`\n\nexport const mirror = (a: ArmPose): ArmPose => ({ ...a })\n"

export const EXAMPLE_SPECS: Record<string, unknown> = {
  "dumbbell-romanian-deadlift": {
    "says": "Standing with dumbbells in front of your thighs, push the hips back with soft knees until your torso is near parallel, then stand tall.",
    "view": 80,
    "anchor": {
      "point": "feet"
    },
    "props": [
      {
        "kind": "dumbbell",
        "hand": "both",
        "along": "x"
      }
    ],
    "a": {
      "pitch": 4,
      "armR": {
        "flex": 16,
        "abd": 2,
        "elbow": 0
      },
      "legR": {
        "flex": 4,
        "abd": 3,
        "knee": 8,
        "ankle": -8
      }
    },
    "b": {
      "pitch": 72,
      "neck": -20,
      "armR": {
        "flex": 66,
        "abd": 2,
        "elbow": 0
      },
      "legR": {
        "flex": 80,
        "abd": 3,
        "knee": 18,
        "ankle": -10
      }
    },
    "tempo": [
      1.3,
      2
    ]
  },
  "dumbbell-row": {
    "says": "One hand braced on a bench, back flat and near parallel to the floor, pull the dumbbell up to your hip, then lower it with a straight arm.",
    "view": -70,
    "anchor": {
      "point": "feet",
      "at": [
        0,
        0.07,
        -0.05
      ]
    },
    "props": [
      {
        "kind": "bench",
        "at": [
          0,
          0,
          0
        ],
        "length": 1.1,
        "under": "handL",
        "offset": [
          0,
          0,
          0.3
        ]
      },
      {
        "kind": "dumbbell",
        "hand": "R",
        "along": "z"
      }
    ],
    "planted": [
      "handL"
    ],
    "rests": [
      {
        "part": "handL",
        "on": 0
      }
    ],
    "a": {
      "pitch": 72,
      "neck": -15,
      "armR": {
        "flex": 72,
        "elbow": 4
      },
      "armL": {
        "flex": 62,
        "abd": 4,
        "elbow": 10
      },
      "legR": {
        "flex": 68,
        "abd": 6,
        "knee": 22,
        "ankle": -26
      },
      "legL": {
        "flex": 68,
        "abd": 6,
        "knee": 22,
        "ankle": -26
      }
    },
    "b": {
      "pitch": 72,
      "neck": -15,
      "armR": {
        "flex": -40,
        "abd": 10,
        "elbow": 100
      },
      "armL": {
        "flex": 62,
        "abd": 4,
        "elbow": 10
      },
      "legR": {
        "flex": 68,
        "abd": 6,
        "knee": 22,
        "ankle": -26
      },
      "legL": {
        "flex": 68,
        "abd": 6,
        "knee": 22,
        "ankle": -26
      }
    },
    "tempo": [
      0.9,
      1.6
    ]
  },
  "bulgarian-split-squat": {
    "says": "Rear foot laces-down on a bench behind you, lower straight down on the front leg until the thigh is about parallel, then drive up.",
    "view": 85,
    "anchor": {
      "point": "footR",
      "at": [
        0,
        0.07,
        0.32
      ]
    },
    "props": [
      {
        "kind": "bench",
        "at": [
          0,
          0,
          0
        ],
        "length": 0.6,
        "under": "footL",
        "offset": [
          0,
          0,
          -0.2
        ]
      },
      {
        "kind": "dumbbell",
        "hand": "both",
        "along": "z"
      }
    ],
    "planted": [
      "footL"
    ],
    "rests": [
      {
        "part": "footL",
        "on": 0
      }
    ],
    "a": {
      "pitch": 6,
      "armR": {
        "flex": 6,
        "abd": 6,
        "elbow": 0
      },
      "legR": {
        "flex": 14,
        "knee": 12,
        "ankle": -4
      },
      "legL": {
        "flex": -30,
        "knee": 56,
        "ankle": 85
      }
    },
    "b": {
      "pitch": 14,
      "armR": {
        "flex": 14,
        "abd": 6,
        "elbow": 0
      },
      "legR": {
        "flex": 92,
        "knee": 98,
        "ankle": -20
      },
      "legL": {
        "flex": 2,
        "knee": 100,
        "ankle": 75
      }
    },
    "tempo": [
      1.1,
      1.8
    ]
  },
  "barbell-bench-press": {
    "says": "Lying on a flat bench, feet planted, lower the bar to touch your mid-chest with elbows angled out about 45 degrees, pause, then press back up over your shoulders.",
    "view": 65,
    "anchor": {
      "point": "pelvis",
      "at": [
        0,
        0.53,
        0.25
      ]
    },
    "props": [
      {
        "kind": "bench",
        "at": [
          0,
          0,
          -0.14
        ],
        "length": 1.25
      },
      {
        "kind": "barbell"
      }
    ],
    "planted": [
      "footR",
      "footL"
    ],
    "rests": [
      {
        "part": "torso",
        "on": 0
      },
      {
        "part": "head",
        "on": 0
      }
    ],
    "a": {
      "pitch": -90,
      "armR": {
        "flex": 90,
        "elbow": 5
      },
      "legR": {
        "flex": -30,
        "abd": 14,
        "knee": 75,
        "ankle": -15
      },
      "reach": {
        "handR": [
          -0.28,
          1.07,
          -0.12
        ],
        "handL": [
          0.28,
          1.07,
          -0.12
        ],
        "footR": [
          -0.27,
          0.07,
          0.72
        ],
        "footL": [
          0.27,
          0.07,
          0.72
        ]
      },
      "elbows": [
        1,
        -0.7,
        -0.2
      ]
    },
    "b": {
      "pitch": -90,
      "armR": {
        "flex": 20,
        "elbow": 90
      },
      "legR": {
        "flex": -30,
        "abd": 14,
        "knee": 75,
        "ankle": -15
      },
      "reach": {
        "handR": [
          -0.3,
          0.69,
          -0.03
        ],
        "handL": [
          0.3,
          0.69,
          -0.03
        ]
      },
      "elbows": [
        1,
        -0.7,
        -0.2
      ]
    },
    "tempo": [
      1.6,
      1.1
    ]
  }
}
