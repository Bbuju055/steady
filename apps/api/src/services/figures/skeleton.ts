import * as THREE from 'three'
import { BONE, LIMB_RADIUS, type ArmPose, type FigureSpec, type LegPose, type Limb, type Pose, type Prop, type Vec3 } from './rig'

/**
 * The mannequin's skeleton and posing, with no rendering. Figure3D hangs meshes on these
 * joints; figures.test.ts poses the same skeleton through every rep and checks that no body
 * part passes through the floor, a bench, a box or the body itself.
 */

const rad = THREE.MathUtils.degToRad
const lerp = THREE.MathUtils.lerp

export interface Skeleton {
  root: THREE.Group
  spine: THREE.Group
  chest: THREE.Group
  neck: THREE.Group
  shoulderR: THREE.Group
  elbowR: THREE.Group
  handR: THREE.Group
  shoulderL: THREE.Group
  elbowL: THREE.Group
  handL: THREE.Group
  hipR: THREE.Group
  kneeR: THREE.Group
  ankleR: THREE.Group
  hipL: THREE.Group
  kneeL: THREE.Group
  ankleL: THREE.Group
}

/** Where the shoulder sits on the chest, below the top of the upper spine. */
export const SHOULDER_DROP = 0.03
/** Hand centre past the end of the forearm. */
export const HAND_OFFSET = 0.03

export function createSkeleton(): Skeleton {
  const g = (parent: THREE.Object3D | null, x = 0, y = 0, z = 0) => {
    const group = new THREE.Group()
    group.position.set(x, y, z)
    parent?.add(group)
    return group
  }
  const root = g(null)
  const spine = g(root)
  const chest = g(spine, 0, BONE.lowerSpine)
  const neck = g(chest, 0, BONE.upperSpine)
  const arm = (side: 1 | -1) => {
    const shoulder = g(chest, side * BONE.shoulderHalfWidth, BONE.upperSpine - SHOULDER_DROP)
    const elbow = g(shoulder, 0, -BONE.upperArm)
    const hand = g(elbow, 0, -BONE.forearm - HAND_OFFSET)
    return { shoulder, elbow, hand }
  }
  const leg = (side: 1 | -1) => {
    const hip = g(root, side * BONE.hipHalfWidth)
    const knee = g(hip, 0, -BONE.thigh)
    const ankle = g(knee, 0, -BONE.shin)
    return { hip, knee, ankle }
  }
  const R = arm(-1)
  const L = arm(1)
  const LR = leg(-1)
  const LL = leg(1)
  return {
    root,
    spine,
    chest,
    neck,
    shoulderR: R.shoulder,
    elbowR: R.elbow,
    handR: R.hand,
    shoulderL: L.shoulder,
    elbowL: L.elbow,
    handL: L.hand,
    hipR: LR.hip,
    kneeR: LR.knee,
    ankleR: LR.ankle,
    hipL: LL.hip,
    kneeL: LL.knee,
    ankleL: LL.ankle,
  }
}

export type FullPose = Required<Omit<Pose, 'armL' | 'legL' | 'reach' | 'elbows' | 'knees' | 'lift'>> &
  Pick<Pose, 'reach' | 'elbows' | 'knees' | 'lift'> & { armL: ArmPose; legL: LegPose }

export function lerpPose(a: Pose, b: Pose, t: number): FullPose {
  const n = (x: number | undefined, y: number | undefined) => lerp(x ?? 0, y ?? 0, t)
  const armI = (x: ArmPose, y: ArmPose): ArmPose => ({ flex: n(x.flex, y.flex), abd: n(x.abd, y.abd), horiz: n(x.horiz, y.horiz), rot: n(x.rot, y.rot), elbow: n(x.elbow, y.elbow) })
  const legI = (x: LegPose, y: LegPose): LegPose => ({ flex: n(x.flex, y.flex), abd: n(x.abd, y.abd), knee: n(x.knee, y.knee), ankle: n(x.ankle, y.ankle) })
  return {
    pitch: n(a.pitch, b.pitch),
    roll: n(a.roll, b.roll),
    yaw: n(a.yaw, b.yaw),
    spine: n(a.spine, b.spine),
    twist: n(a.twist, b.twist),
    neck: n(a.neck, b.neck),
    armR: armI(a.armR, b.armR),
    armL: armI(a.armL ?? a.armR, b.armL ?? b.armR),
    legR: legI(a.legR, b.legR),
    legL: legI(a.legL ?? a.legR, b.legL ?? b.legR),
    reach: lerpPoints(a.reach, b.reach, t),
    lift: lerpVec(a.lift ?? [0, 0, 0], b.lift ?? [0, 0, 0], t),
    elbows: lerpVec(a.elbows, b.elbows, t),
    knees: lerpVec(a.knees, b.knees, t),
  }
}

function lerpVec(a: Vec3 | undefined, b: Vec3 | undefined, t: number): Vec3 | undefined {
  if (!a || !b) return a ?? b
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
}

/** A point set in both poses travels in a straight line; one set in only one pose is held there. */
function lerpPoints(a: Pose['reach'], b: Pose['reach'], t: number): Pose['reach'] {
  if (!a && !b) return undefined
  const out: NonNullable<Pose['reach']> = {}
  for (const k of new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]) as Set<Limb>) {
    const v = lerpVec(a?.[k], b?.[k], t)
    if (v) out[k] = v
  }
  return out
}

const X = new THREE.Vector3(1, 0, 0)
const Y = new THREE.Vector3(0, 1, 0)
const Z = new THREE.Vector3(0, 0, 1)
const qa = new THREE.Quaternion()

function poseArm(shoulder: THREE.Group, elbow: THREE.Group, a: ArmPose, side: 'R' | 'L') {
  const out = side === 'R' ? -1 : 1

  shoulder.quaternion
    .setFromAxisAngle(Y, out * rad(a.horiz ?? 0))
    .multiply(qa.setFromAxisAngle(Z, out * rad(a.abd ?? 0)))
    .multiply(qa.setFromAxisAngle(X, -rad(a.flex)))
    .multiply(qa.setFromAxisAngle(Y, out * rad(a.rot ?? 0)))
  elbow.rotation.set(-rad(a.elbow), 0, 0)
}

function poseLeg(hip: THREE.Group, knee: THREE.Group, ankle: THREE.Group, l: LegPose, side: 'R' | 'L') {
  const out = side === 'R' ? -1 : 1
  hip.rotation.set(-rad(l.flex), 0, out * rad(l.abd ?? 0), 'ZXY')
  knee.rotation.set(rad(l.knee), 0, 0)
  ankle.rotation.set(rad(l.ankle ?? 0), 0, 0)
}

const tmp = new THREE.Vector3()
const tmp2 = new THREE.Vector3()
const tmp3 = new THREE.Vector3()

function anchorWorld(j: Skeleton, point: FigureSpec['anchor']['point'], out: THREE.Vector3) {
  const mid = (a: THREE.Object3D, b: THREE.Object3D) => {
    a.getWorldPosition(out)
    b.getWorldPosition(tmp2)
    return out.add(tmp2).multiplyScalar(0.5)
  }
  switch (point) {
    case 'feet':
      return mid(j.ankleR, j.ankleL)
    case 'footR':
      return j.ankleR.getWorldPosition(out)
    case 'footL':
      return j.ankleL.getWorldPosition(out)
    case 'hands':
      return mid(j.handR, j.handL)
    case 'knees':
      return mid(j.kneeR, j.kneeL)
    case 'pelvis':
      return j.root.getWorldPosition(out)
    case 'shoulders':
      return mid(j.shoulderR, j.shoulderL)
    case 'toes': {
      const ball = (a: THREE.Object3D) => a.localToWorld(tmp3.set(0, -BONE.ankleHeight, BONE.foot - 0.07))
      ball(j.ankleR)
      out.copy(tmp3)
      ball(j.ankleL)
      return out.add(tmp3).multiplyScalar(0.5)
    }
  }
}

export function applyPose(j: Skeleton, p: FullPose, spec: FigureSpec) {
  j.root.rotation.set(rad(p.pitch), rad(p.yaw), rad(p.roll), 'YXZ')
  j.spine.rotation.set(rad(p.spine) * 0.45, rad(p.twist) * 0.4, 0)
  j.chest.rotation.set(rad(p.spine) * 0.55, rad(p.twist) * 0.6, 0)
  j.neck.rotation.set(rad(p.neck), 0, 0)
  poseArm(j.shoulderR, j.elbowR, p.armR, 'R')
  poseArm(j.shoulderL, j.elbowL, p.armL, 'L')
  poseLeg(j.hipR, j.kneeR, j.ankleR, p.legR, 'R')
  poseLeg(j.hipL, j.kneeL, j.ankleL, p.legL, 'L')

  // Pin the anchor point: move the whole body so it lands where the spec says.
  j.root.position.set(0, 0, 0)
  j.root.updateMatrixWorld(true)
  const target = spec.anchor.at ?? [0, BONE.ankleHeight, 0]
  const [lx, ly, lz] = p.lift ?? [0, 0, 0]
  anchorWorld(j, spec.anchor.point, tmp)
  j.root.position.set(target[0] + lx - tmp.x, target[1] + ly - tmp.y, target[2] + lz - tmp.z)
  j.root.updateMatrixWorld(true)
}

type End = Limb

// World position of each planted hand or foot in the start pose, per spec, and for feet the
// direction the foot points then, so a planted foot keeps its angle to the floor all rep.
const plantedAt = new WeakMap<FigureSpec, Map<End, THREE.Vector3>>()
const plantedFootDir = new WeakMap<FigureSpec, Map<End, THREE.Vector3>>()

function startTargets(spec: FigureSpec) {
  let targets = plantedAt.get(spec)
  if (!targets) {
    const j = createSkeleton()
    const p = poseFor(spec, 0)
    applyPose(j, p, spec)
    solveReach(j, p, new Map())
    targets = new Map((spec.planted ?? []).map((end) => [end, endPoint(j, end)]))
    plantedAt.set(spec, targets)
    const dirs = new Map<End, THREE.Vector3>()
    for (const end of spec.planted ?? []) {
      if (!end.startsWith('foot')) continue
      const ankle = end === 'footR' ? j.ankleR : j.ankleL
      dirs.set(end, ankle.localToWorld(new THREE.Vector3(0, 0, 1)).sub(ankle.getWorldPosition(new THREE.Vector3())))
    }
    plantedFootDir.set(spec, dirs)
  }
  return targets
}

function endPoint(j: Skeleton, end: End) {
  const joint = { footR: j.ankleR, footL: j.ankleL, handR: j.handR, handL: j.handL }[end]
  return joint.getWorldPosition(new THREE.Vector3())
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
const v1 = new THREE.Vector3()
const v2 = new THREE.Vector3()
const v3 = new THREE.Vector3()
const basis = new THREE.Matrix4()
const qWorld = new THREE.Quaternion()
const qParent = new THREE.Quaternion()

function reachTo(j: Skeleton, end: End, target: THREE.Vector3, pole: THREE.Vector3, keepFoot?: THREE.Vector3) {
  const leg = end.startsWith('foot')
  const s = end.endsWith('R') ? 'R' : 'L'
  const base = leg ? j[`hip${s}`] : j[`shoulder${s}`]
  const mid = leg ? j[`knee${s}`] : j[`elbow${s}`]
  const ankle = j[`ankle${s}`]
  const L1 = leg ? BONE.thigh : BONE.upperArm
  const L2 = leg ? BONE.shin : BONE.forearm + HAND_OFFSET

  // The foot's forward direction in the world before the leg moves, to keep it.
  const footDir = !leg ? null : keepFoot ? keepFoot.clone() : ankle.localToWorld(v3.set(0, 0, 1)).sub(ankle.getWorldPosition(v1)).clone()

  const S = base.getWorldPosition(new THREE.Vector3())
  const toT = target.clone().sub(S)
  const D = clamp(toT.length(), Math.abs(L1 - L2) + 1e-4, L1 + L2 - 1e-4)
  const dir = toT.normalize()
  const a = (L1 * L1 - L2 * L2 + D * D) / (2 * D)
  const h = Math.sqrt(Math.max(0, L1 * L1 - a * a))
  const side = pole.clone().addScaledVector(dir, -pole.dot(dir))
  if (side.lengthSq() < 1e-8) side.set(0, 0, leg ? 1 : -1).addScaledVector(dir, -dir.z)
  side.normalize()
  const E = S.clone().addScaledVector(dir, a).addScaledVector(side, h)
  const T = S.clone().addScaledVector(dir, D)

  const yAxis = v1.copy(S).sub(E).normalize()
  const lower = v2.copy(T).sub(E)
  const zAxis = lower.addScaledVector(yAxis, -lower.dot(yAxis))
  if (zAxis.lengthSq() < 1e-10) zAxis.copy(side)
  zAxis.normalize().multiplyScalar(leg ? -1 : 1)
  const xAxis = v3.crossVectors(yAxis, zAxis).normalize()
  basis.makeBasis(xAxis, yAxis, zAxis)
  qWorld.setFromRotationMatrix(basis)
  ;(base.parent as THREE.Object3D).getWorldQuaternion(qParent)
  base.quaternion.copy(qParent.invert().multiply(qWorld))

  const upper = E.clone().sub(S).normalize()
  const fore = T.clone().sub(E).normalize()
  const bend = Math.acos(clamp(upper.dot(fore), -1, 1))
  mid.rotation.set(leg ? bend : -bend, 0, 0)
  base.updateMatrixWorld(true)

  if (leg && footDir) {
    const d = footDir.applyQuaternion(mid.getWorldQuaternion(new THREE.Quaternion()).invert())
    ankle.rotation.set(Math.atan2(-d.y, d.z), 0, 0)
    ankle.updateMatrixWorld(true)
  }
}

const POLE = { elbows: [0.35, -0.25, -1] as Vec3, knees: [0.1, 0, 1] as Vec3 }

function poleWorld(j: Skeleton, end: End, p: FullPose) {
  const leg = end.startsWith('foot')
  const out = end.endsWith('R') ? -1 : 1
  const [x, y, z] = leg ? p.knees ?? POLE.knees : p.elbows ?? POLE.elbows
  const q = j.root.getWorldQuaternion(new THREE.Quaternion())
  return new THREE.Vector3(out * x, y, z).applyQuaternion(q).normalize()
}

function solveReach(j: Skeleton, p: FullPose, planted: Map<End, THREE.Vector3>, footDirs?: Map<End, THREE.Vector3>) {
  const targets = new Map<End, THREE.Vector3>()
  for (const [end, at] of Object.entries(p.reach ?? {}) as [End, Vec3][]) targets.set(end, new THREE.Vector3(...at))
  for (const [end, at] of planted) targets.set(end, at)
  for (const [end, at] of targets) reachTo(j, end, at, poleWorld(j, end, p), footDirs?.get(end))
}

function poseFor(spec: FigureSpec, t: number): FullPose {
  const v = spec.via
  return !v ? lerpPose(spec.a, spec.b, t) : t <= v.t ? lerpPose(spec.a, v.pose, t / v.t) : lerpPose(v.pose, spec.b, (t - v.t) / (1 - v.t))
}

/** Pose the skeleton at a point in the rep: 0 = start pose, 1 = end pose. */
export function poseAt(j: Skeleton, spec: FigureSpec, t: number) {
  const p = poseFor(spec, t)
  applyPose(j, p, spec)
  if (!spec.planted?.length) return solveReach(j, p, new Map())
  const targets = startTargets(spec)
  solveReach(j, p, targets, plantedFootDir.get(spec))
}

/** 0..1..0 over one rep: pause, lift, pause, lower. */
export function phase(seconds: number, [up, down]: [number, number]) {
  const pauseA = 0.5
  const pauseB = 0.35
  const total = pauseA + up + pauseB + down
  const x = seconds % total
  const ease = (u: number) => u * u * (3 - 2 * u)
  if (x < pauseA) return 0
  if (x < pauseA + up) return ease((x - pauseA) / up)
  if (x < pauseA + up + pauseB) return 1
  return 1 - ease((x - pauseA - up - pauseB) / down)
}

export const BENCH_DEFAULTS = { length: 1.2, height: 0.44, padThickness: 0.07, width: 0.3 } as const

export interface Placement {
  at: THREE.Vector3

  height?: number
}

/**
 * Where each fixed prop stands. A bench with `under` stands on the floor beneath that hand or
 * foot as posed at the start of the rep, and is exactly as tall as needed for it to rest on top.
 */
export function placeProps(spec: FigureSpec): (Placement | null)[] {
  const j = createSkeleton()
  poseAt(j, spec, 0)
  const parts = bodyParts(j, spec)
  return (spec.props ?? []).map((p) => {
    if (p.kind === 'bench') {
      const [ox, oy, oz] = p.offset ?? [0, 0, 0]
      if (!p.under) return { at: new THREE.Vector3(p.at[0] + ox, p.at[1] + oy, p.at[2] + oz) }
      const part = parts.find((x) => x.name === p.under) as BodyPart
      const low = part.a.y < part.b.y ? part.a : part.b
      return { at: new THREE.Vector3(low.x + ox, 0, low.z + oz), height: low.y - part.r + 0.004 }
    }
    if (p.kind === 'box') return { at: new THREE.Vector3(...p.at) }
    return null
  })
}

/** A solid box in the world: `matrix` maps box-local coordinates to world, `half` is half the size. */
export interface Solid {
  label: string
  matrix: THREE.Matrix4
  half: THREE.Vector3
}

function solid(label: string, parent: THREE.Matrix4, center: Vec3, size: Vec3, rotX = 0): Solid {
  const local = new THREE.Matrix4().makeRotationX(rotX)
  const m = parent.clone().multiply(local).multiply(new THREE.Matrix4().makeTranslation(center[0], center[1], center[2]))
  return { label, matrix: m, half: new THREE.Vector3(size[0] / 2, size[1] / 2, size[2] / 2) }
}

/** The solid parts of a bench, in the bench's own frame: used both to draw it and to check contact. */
export function benchParts(p: Extract<Prop, { kind: 'bench' }>) {
  const length = p.length ?? BENCH_DEFAULTS.length
  const height = p.height ?? BENCH_DEFAULTS.height
  const pad = BENCH_DEFAULTS.padThickness
  const width = BENCH_DEFAULTS.width
  const frame: { center: Vec3; size: Vec3 } = { center: [0, (height - pad) / 2, 0], size: [0.08, height - pad, length * 0.7] }
  if (!p.incline) {
    return { frame, pads: [{ center: [0, height - pad / 2, 0] as Vec3, size: [width, pad, length] as Vec3, rotX: 0, pivot: [0, 0, 0] as Vec3 }] }
  }
  return {
    frame,
    pads: [

      { center: [0, height - pad / 2, length * 0.22] as Vec3, size: [width, pad, length * 0.36] as Vec3, rotX: 0, pivot: [0, 0, 0] as Vec3 },
      { center: [0, pad / 2, -length * 0.32] as Vec3, size: [width, pad, length * 0.64] as Vec3, rotX: rad(p.incline), pivot: [0, height - pad, 0.04] as Vec3 },
    ],
  }
}

export function propSolids(spec: FigureSpec, placed = placeProps(spec)): Solid[] {
  const out: Solid[] = []
  ;(spec.props ?? []).forEach((p, i) => {
    const place = placed[i]
    if (!place) return
    const at = place.at
    if (p.kind === 'box') {
      out.push(solid(`box ${i}`, new THREE.Matrix4().makeTranslation(at.x, at.y, at.z), [0, 0, 0], p.size, rad(p.tilt ?? 0)))
    } else if (p.kind === 'bench') {
      const base = new THREE.Matrix4().makeTranslation(at.x, at.y, at.z).multiply(new THREE.Matrix4().makeRotationY(rad(p.yaw ?? 0)))
      const parts = benchParts({ ...p, height: place.height ?? p.height })
      out.push(solid(`bench ${i} frame`, base, parts.frame.center, parts.frame.size))
      parts.pads.forEach((pad, k) => {
        const pivot = base.clone().multiply(new THREE.Matrix4().makeTranslation(...pad.pivot))
        out.push(solid(`bench ${i} pad ${k}`, pivot, pad.center, pad.size, pad.rotX))
      })
    }
  })
  return out
}

export interface BodyPart {
  name: string
  a: THREE.Vector3
  b: THREE.Vector3
  r: number
}

const wp = (o: THREE.Object3D, local?: Vec3) => (local ? o.localToWorld(new THREE.Vector3(...local)) : o.getWorldPosition(new THREE.Vector3()))

/** Every body segment as a capsule in world space. Matches what Figure3D draws. */
export function bodyParts(j: Skeleton, spec: FigureSpec): BodyPart[] {
  const parts: BodyPart[] = []
  const add = (name: string, a: THREE.Vector3, b: THREE.Vector3, r: number) => parts.push({ name, a, b, r })
  add('pelvis', wp(j.root, [-BONE.hipHalfWidth, 0.02, 0]), wp(j.root, [BONE.hipHalfWidth, 0.02, 0]), 0.09)
  // The drawn chest is wider than deep, so it is two capsules side by side.
  add('torso', wp(j.spine, [-0.06, 0.04, 0]), wp(j.chest, [-0.07, BONE.upperSpine - 0.07, 0]), 0.095)
  add('torso', wp(j.spine, [0.06, 0.04, 0]), wp(j.chest, [0.07, BONE.upperSpine - 0.07, 0]), 0.095)
  add('head', wp(j.neck, [0, BONE.neck + BONE.headRadius * 0.85, 0.01]), wp(j.neck, [0, BONE.neck + BONE.headRadius * 0.85, 0.01]), BONE.headRadius)
  for (const s of ['R', 'L'] as const) {
    const shoulder = wp(j[`shoulder${s}`])
    const elbow = wp(j[`elbow${s}`])
    const wrist = wp(j[`elbow${s}`], [0, -BONE.forearm, 0])
    const hand = wp(j[`hand${s}`])
    add(`upperArm${s}`, shoulder, elbow, LIMB_RADIUS.upperArm)
    add(`forearm${s}`, elbow, wrist, LIMB_RADIUS.forearm)
    add(`hand${s}`, hand, hand, 0.04)
    const hip = wp(j[`hip${s}`])
    const knee = wp(j[`knee${s}`])
    const ankle = wp(j[`ankle${s}`])
    add(`thigh${s}`, hip, knee, LIMB_RADIUS.thigh)
    add(`shin${s}`, knee, ankle, LIMB_RADIUS.shin)
    add(`foot${s}`, wp(j[`ankle${s}`], [0, -BONE.ankleHeight / 2, -0.03]), wp(j[`ankle${s}`], [0, -BONE.ankleHeight / 2, BONE.foot - 0.06]), BONE.ankleHeight / 2)
  }
  const props = spec.props ?? []
  if (props.some((p) => p.kind === 'barbell')) {
    const r = wp(j.handR)
    const l = wp(j.handL)
    const dir = l.clone().sub(r).normalize()
    const mid = r.clone().add(l).multiplyScalar(0.5)
    add('barbell', mid.clone().addScaledVector(dir, -BARBELL.collar), mid.clone().addScaledVector(dir, BARBELL.collar), 0.016)
  }
  for (const s of ['R', 'L'] as const) {
    const held = props.find(
      (p): p is Extract<Prop, { kind: 'dumbbell' | 'kettlebell' }> => (p.kind === 'dumbbell' || p.kind === 'kettlebell') && (p.hand === s || p.hand === 'both')
    )
    if (!held) continue
    if (held.kind === 'kettlebell') add(`kettlebell${s}`, wp(j[`hand${s}`], [0, -0.12, 0]), wp(j[`hand${s}`], [0, -0.12, 0]), 0.09)
    else {
      const axis: Vec3 = held.along === 'z' ? [0, 0, DUMBBELL.halfLength] : held.along === 'y' ? [0, DUMBBELL.halfLength, 0] : [DUMBBELL.halfLength, 0, 0]
      add(`dumbbell${s}`, wp(j[`hand${s}`], axis), wp(j[`hand${s}`], [-axis[0], -axis[1], -axis[2]]), DUMBBELL.plateRadius)
    }
  }
  return parts
}

/** Half the bar length to the collars, and where the plates sit. Figure3D draws the same. */
export const BARBELL = { collar: 0.62, plateAt: 0.72, plateRadius: 0.2 } as const

/** Plate radius and half the distance between the plates' centres. Figure3D draws the same. */
export const DUMBBELL = { plateRadius: 0.055, halfLength: 0.1 } as const

const local = new THREE.Vector3()
const inv = new THREE.Matrix4()

/** How far a capsule reaches into a box, in metres (negative = clear of it by that much). */
export function depthInto(part: BodyPart, s: Solid): number {
  inv.copy(s.matrix).invert()
  let deepest = -Infinity
  const steps = part.a.equals(part.b) ? 0 : 12
  for (let i = 0; i <= steps; i++) {
    local.lerpVectors(part.a, part.b, steps ? i / steps : 0).applyMatrix4(inv)
    const dx = Math.abs(local.x) - s.half.x
    const dy = Math.abs(local.y) - s.half.y
    const dz = Math.abs(local.z) - s.half.z

    const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0), Math.max(dz, 0))
    const inside = Math.min(Math.max(dx, dy, dz), 0)
    deepest = Math.max(deepest, part.r - (outside + inside))
  }
  return deepest
}

/** How far a capsule reaches below the floor (y = 0). */
export function depthBelowFloor(part: BodyPart): number {
  return part.r - Math.min(part.a.y, part.b.y)
}

const closestA = new THREE.Vector3()
const closestB = new THREE.Vector3()

/** How far two capsules overlap (negative = gap between them). */
export function overlap(p: BodyPart, q: BodyPart): number {
  const seg1 = new THREE.Line3(p.a, p.b)
  const seg2 = new THREE.Line3(q.a, q.b)
  let best = Infinity

  for (let i = 0; i <= 16; i++) {
    seg1.at(i / 16, closestA)
    seg2.closestPointToPoint(closestA, true, closestB)
    best = Math.min(best, closestA.distanceTo(closestB))
  }
  for (let i = 0; i <= 16; i++) {
    seg2.at(i / 16, closestB)
    seg1.closestPointToPoint(closestB, true, closestA)
    best = Math.min(best, closestA.distanceTo(closestB))
  }
  return p.r + q.r - best
}

/** A box around the whole movement and its props, for framing the camera. */
export function movementBounds(spec: FigureSpec): THREE.Box3 {
  const box = new THREE.Box3()
  const j = createSkeleton()
  for (let i = 0; i <= 8; i++) {
    poseAt(j, spec, i / 8)
    for (const part of bodyParts(j, spec)) {
      box.expandByPoint(part.a.clone().subScalar(part.r))
      box.expandByPoint(part.a.clone().addScalar(part.r))
      box.expandByPoint(part.b.clone().subScalar(part.r))
      box.expandByPoint(part.b.clone().addScalar(part.r))
    }
  }
  for (const s of propSolids(spec)) {
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
      box.expandByPoint(new THREE.Vector3(x * s.half.x, y * s.half.y, z * s.half.z).applyMatrix4(s.matrix))
    }
  }
  box.min.y = Math.min(box.min.y, 0)
  return box
}
