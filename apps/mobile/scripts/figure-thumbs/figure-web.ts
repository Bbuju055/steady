// A browser build of Figure3D (plain three.js, same rig, skeleton and specs) that renders still thumbnails for the library. Run by render.mjs.
import * as THREE from 'three'
import { BONE, LIMB_RADIUS, type FigureSpec, type Prop, type Vec3 } from '../../components/figure3d/rig'
import { benchParts, createSkeleton, DUMBBELL, movementBounds, placeProps, poseAt, type Skeleton } from '../../components/figure3d/skeleton'
import { FIGURE_SPECS } from '../../components/figure3d/specs'

const rad = THREE.MathUtils.degToRad
const M = () => ({
  skin: new THREE.MeshStandardMaterial({ color: '#E9E6DF', roughness: 0.55, metalness: 0.02 }),
  joint: new THREE.MeshStandardMaterial({ color: '#D6D2CA', roughness: 0.55 }),
  steel: new THREE.MeshStandardMaterial({ color: '#2B2B30', metalness: 0.8, roughness: 0.34 }),
  chrome: new THREE.MeshStandardMaterial({ color: '#A29E97', metalness: 1, roughness: 0.3 }),
  pad: new THREE.MeshStandardMaterial({ color: '#232327', roughness: 0.85 }),
  floor: new THREE.MeshStandardMaterial({ color: '#141416', roughness: 1 }),
  cable: new THREE.LineBasicMaterial({ color: '#8D8A84' }),
})
type Mats = ReturnType<typeof M>

function mesh(geo: THREE.BufferGeometry, m: THREE.Material, pos: Vec3 = [0, 0, 0], rot?: Vec3, scale?: Vec3) {
  const x = new THREE.Mesh(geo, m)
  x.position.set(...pos)
  if (rot) x.rotation.set(...rot)
  if (scale) x.scale.set(...scale)
  return x
}
const limb = (length: number, r: number, m: THREE.Material, up = false) =>
  mesh(new THREE.CapsuleGeometry(r, Math.max(0.001, length - r * 2), 8, 20), m, [0, ((up ? 1 : -1) * length) / 2, 0])
const ball = (r: number, m: THREE.Material, at: Vec3 = [0, 0, 0], scale?: Vec3) => mesh(new THREE.SphereGeometry(r, 24, 18), m, at, undefined, scale)

function handProp(prop: Prop, m: Mats): THREE.Object3D | null {
  if (prop.kind === 'kettlebell') return ball(0.09, m.steel, [0, -0.12, 0])
  if (prop.kind === 'handle') return mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.14, 12), m.chrome, [0, 0, 0], [0, 0, Math.PI / 2])
  if (prop.kind !== 'dumbbell') return null
  const g = new THREE.Group()
  const rot: Vec3 = prop.along === 'z' ? [Math.PI / 2, 0, 0] : prop.along === 'y' ? [0, 0, 0] : [0, 0, Math.PI / 2]
  g.rotation.set(...rot)
  g.add(mesh(new THREE.CylinderGeometry(0.016, 0.016, DUMBBELL.halfLength * 2, 12), m.chrome))
  for (const s of [-1, 1]) g.add(mesh(new THREE.CylinderGeometry(DUMBBELL.plateRadius, DUMBBELL.plateRadius, 0.05, 24), m.steel, [0, s * DUMBBELL.halfLength, 0]))
  return g
}

function body(j: Skeleton, m: Mats, props: Prop[]) {
  const held = (s: 'R' | 'L') => props.find((p) => (p.kind === 'dumbbell' || p.kind === 'kettlebell' || p.kind === 'handle') && (p.hand === s || p.hand === 'both'))
  j.root.add(mesh(new THREE.CapsuleGeometry(0.09, BONE.hipHalfWidth * 2, 8, 20), m.skin, [0, 0.02, 0], [0, 0, Math.PI / 2], [1, 1, 0.8]))
  j.spine.add(limb(BONE.lowerSpine, 0.1, m.skin, true))
  j.chest.add(mesh(new THREE.CapsuleGeometry(LIMB_RADIUS.torso, BONE.upperSpine - 0.12, 8, 20), m.skin, [0, BONE.upperSpine / 2 - 0.01, 0], undefined, [1.42, 1, 0.78]))
  j.neck.add(limb(BONE.neck, 0.042, m.skin, true), ball(BONE.headRadius, m.skin, [0, BONE.neck + BONE.headRadius * 0.85, 0.01], [0.92, 1.06, 1]))
  for (const s of ['R', 'L'] as const) {
    j[`shoulder${s}`].add(ball(0.056, m.joint), limb(BONE.upperArm, LIMB_RADIUS.upperArm, m.skin))
    j[`elbow${s}`].add(ball(0.044, m.joint), limb(BONE.forearm, LIMB_RADIUS.forearm, m.skin))
    j[`hand${s}`].add(ball(0.042, m.skin, [0, 0, 0], [0.8, 1.15, 1]))
    const p = held(s)
    const hp = p ? handProp(p, m) : null
    if (hp) j[`hand${s}`].add(hp)
    j[`hip${s}`].add(limb(BONE.thigh, LIMB_RADIUS.thigh, m.skin))
    j[`knee${s}`].add(ball(0.058, m.joint), limb(BONE.shin, LIMB_RADIUS.shin, m.skin))
    j[`ankle${s}`].add(ball(0.046, m.joint), mesh(new THREE.BoxGeometry(0.085, BONE.ankleHeight, BONE.foot), m.skin, [0, -BONE.ankleHeight / 2, BONE.foot / 2 - 0.045]))
  }
}

const FOV = 32
function frame(spec: FigureSpec) {
  const box = movementBounds(spec)
  const center = box.getCenter(new THREE.Vector3())
  const radius = box.getSize(new THREE.Vector3()).length() / 2
  const distance = (radius / Math.sin(rad(FOV) / 2)) * 0.92
  return { center, distance, yaw: rad(spec.view ?? 35), lift: rad(14) }
}

const tmp = new THREE.Vector3()
const tmp2 = new THREE.Vector3()

function build(spec: FigureSpec) {
  const m = M()
  const scene = new THREE.Scene()
  scene.add(new THREE.HemisphereLight('#FFF4E6', '#0A0A0B', 0.9))
  const d1 = new THREE.DirectionalLight('#FFF4E6', 2.1); d1.position.set(2.5, 4, 3); scene.add(d1)
  const d2 = new THREE.DirectionalLight('#FF5B24', 1.1); d2.position.set(-3, 2, -2); scene.add(d2)
  scene.add(mesh(new THREE.CircleGeometry(1.7, 64), m.floor, [0, -0.002, 0], [-Math.PI / 2, 0, 0]))
  const j = createSkeleton()
  const props = spec.props ?? []
  body(j, m, props)
  scene.add(j.root)
  const placed = placeProps(spec)
  props.forEach((p, i) => {
    const place = placed[i]
    if (p.kind === 'bench' && place) {
      const parts = benchParts({ ...p, height: place.height ?? p.height })
      const g = new THREE.Group(); g.position.copy(place.at); g.rotation.set(0, rad(p.yaw ?? 0), 0)
      g.add(mesh(new THREE.BoxGeometry(...parts.frame.size), m.steel, parts.frame.center))
      for (const pad of parts.pads) { const pg = new THREE.Group(); pg.position.set(...pad.pivot); pg.rotation.set(pad.rotX, 0, 0); pg.add(mesh(new THREE.BoxGeometry(...pad.size), m.pad, pad.center)); g.add(pg) }
      scene.add(g)
    } else if (p.kind === 'box' && place) scene.add(mesh(new THREE.BoxGeometry(...p.size), p.tone === 'pad' ? m.pad : m.steel, place.at.toArray() as Vec3, [rad(p.tilt ?? 0), 0, 0]))
    else if (p.kind === 'bar') scene.add(mesh(new THREE.CylinderGeometry(0.016, 0.016, p.width ?? 1.2, 12), m.chrome, p.at, [0, 0, Math.PI / 2]))
    else if (p.kind === 'cable') scene.add(mesh(new THREE.SphereGeometry(0.035, 12, 10), m.steel, p.from))
    else if (p.kind === 'pad') j[p.on].add(p.roller ? mesh(new THREE.CylinderGeometry(p.size[1] / 2, p.size[1] / 2, p.size[0], 20), m.pad, p.at, [0, 0, Math.PI / 2]) : mesh(new THREE.BoxGeometry(...p.size), m.pad, p.at))
  })
  const barbell = props.find((p): p is Extract<Prop, { kind: 'barbell' }> => p.kind === 'barbell')
  let bar: THREE.Group | null = null
  if (barbell) {
    bar = new THREE.Group()
    bar.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 1.9, 12), m.chrome, [0, 0, 0], [Math.PI / 2, 0, 0]))
    if (barbell.plates !== false) for (const s of [-1, 1]) bar.add(mesh(new THREE.CylinderGeometry(barbell.plateRadius ?? 0.2, barbell.plateRadius ?? 0.2, 0.05, 32), m.steel, [0, 0, s * 0.72], [Math.PI / 2, 0, 0]))
    scene.add(bar)
  }
  let yoke: THREE.Group | null = null
  if (props.some((p) => p.kind === 'yoke')) {
    yoke = new THREE.Group()
    for (const s of [-1, 1]) yoke.add(mesh(new THREE.BoxGeometry(0.15, 0.08, 0.22), m.pad, [s * 0.19, 0, 0]))
    yoke.add(mesh(new THREE.BoxGeometry(0.62, 0.05, 0.08), m.steel, [0, 0.07, -0.05]))
    scene.add(yoke)
  }
  let hipBar: THREE.Group | null = null
  if (props.some((p) => p.kind === 'hipBar')) {
    hipBar = new THREE.Group()
    hipBar.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 1.6, 12), m.chrome, [0, 0, 0], [0, 0, Math.PI / 2]))
    for (const s of [-1, 1]) hipBar.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 32), m.steel, [s * 0.6, 0, 0], [0, 0, Math.PI / 2]))
    scene.add(hipBar)
  }
  const cableProps = props.filter((p): p is Extract<Prop, { kind: 'cable' }> => p.kind === 'cable')
  const cables = cableProps.map(() => { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), m.cable); scene.add(l); return l })

  const pose = (t: number) => {
    poseAt(j, spec, t)
    j.root.updateMatrixWorld(true)
    if (bar) { j.handR.getWorldPosition(tmp); j.handL.getWorldPosition(tmp2); bar.position.copy(tmp).add(tmp2).multiplyScalar(0.5); bar.lookAt(tmp2) }
    if (yoke) { j.shoulderR.getWorldPosition(tmp); j.shoulderL.getWorldPosition(tmp2); yoke.position.copy(tmp).add(tmp2).multiplyScalar(0.5); yoke.position.y += 0.07 }
    if (hipBar) { j.root.getWorldPosition(tmp); hipBar.position.set(tmp.x, tmp.y + 0.1, tmp.z + 0.05) }
    cableProps.forEach((c, i) => {
      if (c.to === 'hands') { j.handR.getWorldPosition(tmp); j.handL.getWorldPosition(tmp2); tmp.add(tmp2).multiplyScalar(0.5) } else (c.to === 'handR' ? j.handR : j.handL).getWorldPosition(tmp)
      cables[i].geometry.setFromPoints([new THREE.Vector3(...c.from), tmp.clone()])
    })
  }
  return { scene, pose }
}

function place(cam: THREE.PerspectiveCamera, f: ReturnType<typeof frame>, extraYaw = 0, zoom = 1) {
  const yaw = f.yaw + extraYaw, d = f.distance * zoom
  cam.position.set(f.center.x + Math.sin(yaw) * Math.cos(f.lift) * d, f.center.y + Math.sin(f.lift) * d, f.center.z + Math.cos(yaw) * Math.cos(f.lift) * d)
  cam.lookAt(f.center)
}

let thumbR: THREE.WebGLRenderer | null = null

function thumb(slug: string, size = 112, t = 0.55): string | null {
  const spec = (FIGURE_SPECS as Record<string, FigureSpec>)[slug]
  if (!spec) return null
  if (!thumbR) { thumbR = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); thumbR.setPixelRatio(2) }
  thumbR.setSize(size, size, false)
  const { scene, pose } = build(spec)
  pose(spec.hold ? 0.5 : t)
  const cam = new THREE.PerspectiveCamera(FOV, 1, 0.05, 50)
  place(cam, frame(spec), 0, 1)
  thumbR.render(scene, cam)
  return thumbR.domElement.toDataURL('image/png')
}

;(window as unknown as { SteadyFigure: unknown }).SteadyFigure = { thumb, slugs: Object.keys(FIGURE_SPECS) }
