/**
 * The mannequin's proportions and the pose format every exercise spec uses.
 *
 * Units are metres for a 1.75 m person. The figure faces +Z, up is +Y, its right
 * side is -X. Angles in specs are degrees in plain anatomical terms:
 *  - hip / shoulder `flex`: limb swings forward (90 = pointing straight ahead)
 *  - `abd`: limb swings out to the side (90 = straight out)
 *  - `knee`, `elbow`: bend (0 = straight)
 *  - `spine`: trunk bends forward over the hips; `twist` turns the chest (+ = toward the figure's left)
 *  - root `pitch`: the whole body tips forward (90 = lying face down), negative tips back
 */

export const BONE = {
  hipHalfWidth: 0.095,
  lowerSpine: 0.2,
  upperSpine: 0.24,
  shoulderHalfWidth: 0.19,
  neck: 0.09,
  headRadius: 0.105,
  upperArm: 0.3,
  forearm: 0.26,
  hand: 0.08,
  thigh: 0.44,
  shin: 0.43,
  ankleHeight: 0.07,
  foot: 0.2,
} as const

export const LIMB_RADIUS = { upperArm: 0.045, forearm: 0.038, thigh: 0.068, shin: 0.05, torso: 0.13 } as const

export interface ArmPose {
  flex: number
  abd?: number

  horiz?: number

  rot?: number
  elbow: number
}

export interface LegPose {
  flex: number
  abd?: number
  knee: number

  ankle?: number
}

export interface Pose {
  pitch?: number
  roll?: number
  yaw?: number
  spine?: number
  twist?: number
  neck?: number
  armR: ArmPose

  armL?: ArmPose
  legR: LegPose
  legL?: LegPose
  /**
   * Put a hand or foot exactly here (world metres), solving the shoulder and elbow (or hip and
   * knee) to reach it. Between two poses that both set a point, it travels in a straight line,
   * which is how a bar path should look. The limb's angles above are then ignored.
   */
  reach?: Partial<Record<Limb, Vec3>>

  elbows?: Vec3

  knees?: Vec3

  lift?: Vec3
}

export type Limb = 'handR' | 'handL' | 'footR' | 'footL'
export type Joint = 'root' | 'chest' | 'kneeR' | 'ankleR' | 'handR' | 'handL'

export type Vec3 = [number, number, number]

/** Which point of the body is pinned in the world, so the rest moves around it. */
export type Anchor =
  | { point: 'feet'; at?: Vec3 }
  | { point: 'footR' | 'footL'; at: Vec3 }
  | { point: 'hands'; at: Vec3 }
  | { point: 'pelvis'; at: Vec3 }
  | { point: 'knees'; at: Vec3 }
  | { point: 'shoulders'; at: Vec3 }
  | { point: 'toes'; at: Vec3 }

export type Prop =
  /** `under` places the bench beneath a hand or foot as posed at the start of the rep, so contact is exact. */
  | { kind: 'bench'; at: Vec3; length?: number; height?: number; incline?: number; yaw?: number; under?: 'handL' | 'handR' | 'footL' | 'footR'; offset?: Vec3 }

  | { kind: 'box'; at: Vec3; size: Vec3; tone?: 'steel' | 'pad'; tilt?: number }
  | { kind: 'bar'; at: Vec3; width?: number }
  | { kind: 'cable'; from: Vec3; to: 'handR' | 'handL' | 'hands' }
  | { kind: 'dumbbell'; hand: 'R' | 'L' | 'both'; along?: 'x' | 'y' | 'z' }
  | { kind: 'kettlebell'; hand: 'R' | 'L' | 'both' }
  | { kind: 'barbell'; plates?: boolean; plateRadius?: number }
  | { kind: 'handle'; hand: 'R' | 'L' | 'both' }
  | { kind: 'hipBar' }
  | { kind: 'yoke' }

  | { kind: 'pad'; on: Joint; at: Vec3; size: Vec3; roller?: boolean }

export interface FigureSpec {
  a: Pose
  b: Pose

  via?: { t: number; pose: Pose }
  anchor: Anchor
  props?: Prop[]

  view?: number

  tempo?: [number, number]
  /** Breathe in place instead of moving (planks, holds). */
  hold?: boolean

  says: string
  /**
   * Body parts that rest on something for the whole rep, so they must stay in contact
   * (never float above it or sink into it). `on` is 'floor' or the index of a prop in `props`.
   */
  rests?: { part: PartName; on: 'floor' | number }[]
  /**
   * Hands or feet that stay exactly where they are in the start pose for the whole rep, e.g. the
   * rear foot on the bench in a split squat. The hip and knee (or shoulder and elbow) are solved
   * so the limb reaches that spot; the spec's own angles for that limb are only a starting guess.
   */
  planted?: Limb[]
  /** Pairs of body parts that touch on purpose, e.g. a hand braced on a thigh. */
  touching?: [PartName, PartName][]
}

type Side = 'R' | 'L'
export type PartName =
  | 'pelvis'
  | 'barbell'
  | 'torso'
  | 'head'
  | `${'upperArm' | 'forearm' | 'hand' | 'thigh' | 'shin' | 'foot' | 'dumbbell' | 'kettlebell'}${Side}`

export const mirror = (a: ArmPose): ArmPose => ({ ...a })
