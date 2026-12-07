import { useEffect, useMemo, useRef, useState } from 'react'
import * as Device from 'expo-device'
import { Platform, View, type StyleProp, type ViewStyle } from 'react-native'
import { useReducedMotion } from 'react-native-reanimated'
import * as THREE from 'three'
import { Canvas, createPortal, useFrame, useThree } from '../three/fiber'
import { BONE, LIMB_RADIUS, type FigureSpec, type Prop, type Vec3 } from './rig'
import { benchParts, createSkeleton, DUMBBELL, movementBounds, phase, placeProps, poseAt, type Placement, type Skeleton } from './skeleton'

const rad = THREE.MathUtils.degToRad

function useMaterials() {
  return useMemo(
    () => ({
      skin: new THREE.MeshStandardMaterial({ color: '#E9E6DF', roughness: 0.55, metalness: 0.02 }),
      joint: new THREE.MeshStandardMaterial({ color: '#D6D2CA', roughness: 0.55 }),
      steel: new THREE.MeshStandardMaterial({ color: '#2B2B30', metalness: 0.8, roughness: 0.34 }),
      chrome: new THREE.MeshStandardMaterial({ color: '#A29E97', metalness: 1, roughness: 0.3 }),
      pad: new THREE.MeshStandardMaterial({ color: '#232327', roughness: 0.85 }),
      floor: new THREE.MeshStandardMaterial({ color: '#141416', roughness: 1 }),
      shadow: new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.35 }),
      cable: new THREE.LineBasicMaterial({ color: '#8D8A84' }),
    }),
    []
  )
}
type Materials = ReturnType<typeof useMaterials>

function Limb({ length, radius, m, up }: { length: number; radius: number; m: THREE.Material; up?: boolean }) {
  return (
    <mesh material={m} position={[0, ((up ? 1 : -1) * length) / 2, 0]}>
      <capsuleGeometry args={[radius, Math.max(0.001, length - radius * 2), 8, 20]} />
    </mesh>
  )
}

function Ball({ r, m, at = [0, 0, 0], scale }: { r: number; m: THREE.Material; at?: Vec3; scale?: Vec3 }) {
  return (
    <mesh material={m} position={at} scale={scale}>
      <sphereGeometry args={[r, 24, 18]} />
    </mesh>
  )
}

function Body({ j, m, props }: { j: Skeleton; m: Materials; props: Prop[] }) {
  const held = (s: 'R' | 'L') => props.find((p) => (p.kind === 'dumbbell' || p.kind === 'kettlebell' || p.kind === 'handle') && (p.hand === s || p.hand === 'both'))
  return (
    <>
      <primitive object={j.root} />
      {createPortal(
        <mesh material={m.skin} position={[0, 0.02, 0]} rotation={[0, 0, Math.PI / 2]} scale={[1, 1, 0.8]}>
          <capsuleGeometry args={[0.09, BONE.hipHalfWidth * 2, 8, 20]} />
        </mesh>,
        j.root
      )}
      {createPortal(<Limb length={BONE.lowerSpine} radius={0.1} m={m.skin} up />, j.spine)}
      {createPortal(
        <mesh material={m.skin} position={[0, BONE.upperSpine / 2 - 0.01, 0]} scale={[1.42, 1, 0.78]}>
          <capsuleGeometry args={[LIMB_RADIUS.torso, BONE.upperSpine - 0.12, 8, 20]} />
        </mesh>,
        j.chest
      )}
      {createPortal(
        <>
          <Limb length={BONE.neck} radius={0.042} m={m.skin} up />
          <Ball r={BONE.headRadius} m={m.skin} at={[0, BONE.neck + BONE.headRadius * 0.85, 0.01]} scale={[0.92, 1.06, 1]} />
        </>,
        j.neck
      )}
      {(['R', 'L'] as const).map((s) => {
        const prop = held(s)
        return (
          <group key={s}>
            {createPortal(
              <>
                <Ball r={0.056} m={m.joint} />
                <Limb length={BONE.upperArm} radius={LIMB_RADIUS.upperArm} m={m.skin} />
              </>,
              j[`shoulder${s}`]
            )}
            {createPortal(
              <>
                <Ball r={0.044} m={m.joint} />
                <Limb length={BONE.forearm} radius={LIMB_RADIUS.forearm} m={m.skin} />
              </>,
              j[`elbow${s}`]
            )}
            {createPortal(
              <>
                <Ball r={0.042} m={m.skin} scale={[0.8, 1.15, 1]} />
                {prop ? <HandProp prop={prop} m={m} /> : null}
              </>,
              j[`hand${s}`]
            )}
            {createPortal(<Limb length={BONE.thigh} radius={LIMB_RADIUS.thigh} m={m.skin} />, j[`hip${s}`])}
            {createPortal(
              <>
                <Ball r={0.058} m={m.joint} />
                <Limb length={BONE.shin} radius={LIMB_RADIUS.shin} m={m.skin} />
              </>,
              j[`knee${s}`]
            )}
            {createPortal(
              <>
                <Ball r={0.046} m={m.joint} />
                <mesh material={m.skin} position={[0, -BONE.ankleHeight / 2, BONE.foot / 2 - 0.045]}>
                  <boxGeometry args={[0.085, BONE.ankleHeight, BONE.foot]} />
                </mesh>
              </>,
              j[`ankle${s}`]
            )}
          </group>
        )
      })}
    </>
  )
}

function HandProp({ prop, m }: { prop: Prop; m: Materials }) {
  if (prop.kind === 'kettlebell') return <Ball r={0.09} m={m.steel} at={[0, -0.12, 0]} />
  if (prop.kind === 'handle') {
    return (
      <mesh material={m.chrome} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.018, 0.018, 0.14, 12]} />
      </mesh>
    )
  }
  if (prop.kind !== 'dumbbell') return null

  const rot: Vec3 = prop.along === 'z' ? [Math.PI / 2, 0, 0] : prop.along === 'y' ? [0, 0, 0] : [0, 0, Math.PI / 2]
  return (
    <group rotation={rot}>
      <mesh material={m.chrome}>
        <cylinderGeometry args={[0.016, 0.016, DUMBBELL.halfLength * 2, 12]} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} material={m.steel} position={[0, s * DUMBBELL.halfLength, 0]}>
          <cylinderGeometry args={[DUMBBELL.plateRadius, DUMBBELL.plateRadius, 0.05, 24]} />
        </mesh>
      ))}
    </group>
  )
}

function Bench({ p, place, m }: { p: Extract<Prop, { kind: 'bench' }>; place: Placement; m: Materials }) {
  const parts = benchParts({ ...p, height: place.height ?? p.height })
  return (
    <group position={place.at} rotation={[0, rad(p.yaw ?? 0), 0]}>
      <mesh material={m.steel} position={parts.frame.center}>
        <boxGeometry args={parts.frame.size} />
      </mesh>
      {parts.pads.map((pad, i) => (
        <group key={i} position={pad.pivot} rotation={[pad.rotX, 0, 0]}>
          <mesh material={m.pad} position={pad.center}>
            <boxGeometry args={pad.size} />
          </mesh>
        </group>
      ))}
    </group>
  )
}

function FixedProp({ p, place, m }: { p: Prop; place: Placement | null; m: Materials }) {
  switch (p.kind) {
    case 'bench':
      return place ? <Bench p={p} place={place} m={m} /> : null
    case 'box':
      return place ? (
        <mesh material={p.tone === 'pad' ? m.pad : m.steel} position={place.at} rotation={[rad(p.tilt ?? 0), 0, 0]}>
          <boxGeometry args={p.size} />
        </mesh>
      ) : null
    case 'bar':
      return (
        <mesh material={m.chrome} position={p.at} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.016, 0.016, p.width ?? 1.2, 12]} />
        </mesh>
      )
    case 'cable':
      return (
        <mesh material={m.steel} position={p.from}>
          <sphereGeometry args={[0.035, 12, 10]} />
        </mesh>
      )
    default:
      return null
  }
}

const tmp = new THREE.Vector3()
const tmp2 = new THREE.Vector3()

/** Turns the camera around the figure: `angle` in radians, `velocity` coasts after a drag ends. */
export interface FigureTurn {
  angle: number
  velocity: number
  dragging: boolean
}

const UP = new THREE.Vector3(0, 1, 0)

function Scene({ spec, playing, still, turn, view }: { spec: FigureSpec; playing: boolean; still?: number; turn?: FigureTurn; view: { camera: Vec3; target: Vec3 } }) {
  const m = useMaterials()
  const j = useMemo(() => createSkeleton(), [])
  const placed = useMemo(() => placeProps(spec), [spec])
  const props = spec.props ?? []
  const bar = useRef<THREE.Group>(null)
  const hipBar = useRef<THREE.Group>(null)
  const yoke = useRef<THREE.Group>(null)
  const cableProps = props.filter((p): p is Extract<Prop, { kind: 'cable' }> => p.kind === 'cable')
  const cables = useMemo(
    () => cableProps.map(() => {
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), m.cable)
        // Its ends move every frame, so a bounding sphere from the first frame would be stale.
        line.frustumCulled = false
        return line
      }),
    [spec, m]
  )

  useFrame((state, delta) => {
    if (turn) {
      if (!turn.dragging && Math.abs(turn.velocity) > 0.0005) {
        turn.angle += turn.velocity * delta
        turn.velocity *= Math.pow(0.04, delta)
      }
      const target = tmp.set(...view.target)
      state.camera.position.set(...view.camera).sub(target).applyAxisAngle(UP, turn.angle).add(target)
      state.camera.lookAt(target)
    }
    const t = still !== undefined ? still : spec.hold ? 0.5 + (playing ? Math.sin(state.clock.elapsedTime * 1.6) * 0.04 : 0) : playing ? phase(state.clock.elapsedTime, spec.tempo ?? [1, 1.6]) : 0
    poseAt(j, spec, t)

    if (bar.current) {
      j.handR.getWorldPosition(tmp)
      j.handL.getWorldPosition(tmp2)
      bar.current.position.copy(tmp).add(tmp2).multiplyScalar(0.5)
      bar.current.lookAt(tmp2)
    }
    if (yoke.current) {
      j.shoulderR.getWorldPosition(tmp)
      j.shoulderL.getWorldPosition(tmp2)
      yoke.current.position.copy(tmp).add(tmp2).multiplyScalar(0.5)
      yoke.current.position.y += 0.07
    }
    if (hipBar.current) {
      j.root.getWorldPosition(tmp)
      hipBar.current.position.set(tmp.x, tmp.y + 0.1, tmp.z + 0.05)
    }
    cableProps.forEach((c, i) => {
      if (c.to === 'hands') {
        j.handR.getWorldPosition(tmp)
        j.handL.getWorldPosition(tmp2)
        tmp.add(tmp2).multiplyScalar(0.5)
      } else (c.to === 'handR' ? j.handR : j.handL).getWorldPosition(tmp)
      const ends = cables[i].geometry.getAttribute('position') as THREE.BufferAttribute
      ends.setXYZ(0, ...c.from)
      ends.setXYZ(1, tmp.x, tmp.y, tmp.z)
      ends.needsUpdate = true
    })
  })

  const barbell = props.find((p): p is Extract<Prop, { kind: 'barbell' }> => p.kind === 'barbell')
  return (
    <>
      <hemisphereLight args={['#FFF4E6', '#0A0A0B', 0.9]} />
      <directionalLight position={[2.5, 4, 3]} intensity={2.1} color="#FFF4E6" />
      <directionalLight position={[-3, 2, -2]} intensity={1.1} color="#FF5B24" />
      <mesh material={m.floor} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.002, 0]}>
        <circleGeometry args={[1.7, 64]} />
      </mesh>
      <Body j={j} m={m} props={props} />
      {props.map((p, i) => <FixedProp key={i} p={p} place={placed[i]} m={m} />)}
      {props.map((p, i) =>
        p.kind === 'pad'
          ? createPortal(
              p.roller ? (
                <mesh key={`pad${i}`} material={m.pad} position={p.at} rotation={[0, 0, Math.PI / 2]}>
                  <cylinderGeometry args={[p.size[1] / 2, p.size[1] / 2, p.size[0], 20]} />
                </mesh>
              ) : (
                <mesh key={`pad${i}`} material={m.pad} position={p.at}>
                  <boxGeometry args={p.size} />
                </mesh>
              ),
              j[p.on]
            )
          : null
      )}
      {barbell ? (
        <group ref={bar}>
          <mesh material={m.chrome} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.014, 0.014, 1.9, 12]} />
          </mesh>
          {barbell.plates !== false
            ? [-1, 1].map((s) => (
                <mesh key={s} material={m.steel} position={[0, 0, s * 0.72]} rotation={[Math.PI / 2, 0, 0]}>
                  <cylinderGeometry args={[barbell.plateRadius ?? 0.2, barbell.plateRadius ?? 0.2, 0.05, 32]} />
                </mesh>
              ))
            : null}
        </group>
      ) : null}
      {props.some((p) => p.kind === 'yoke') ? (
        <group ref={yoke}>
          {[-1, 1].map((s) => (
            <mesh key={s} material={m.pad} position={[s * 0.19, 0, 0]}>
              <boxGeometry args={[0.15, 0.08, 0.22]} />
            </mesh>
          ))}
          <mesh material={m.steel} position={[0, 0.07, -0.05]}>
            <boxGeometry args={[0.62, 0.05, 0.08]} />
          </mesh>
        </group>
      ) : null}
      {props.some((p) => p.kind === 'hipBar') ? (
        <group ref={hipBar}>
          <mesh material={m.chrome} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.014, 0.014, 1.6, 12]} />
          </mesh>
          {[-1, 1].map((s) => (
            <mesh key={s} material={m.steel} position={[s * 0.6, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.2, 0.2, 0.05, 32]} />
            </mesh>
          ))}
        </group>
      ) : null}
      {cables.map((line, i) => <primitive key={i} object={line} />)}
    </>
  )
}

/** Frames slower than this (under 20 a second) mean a renderer that can't animate smoothly. */
const SLOW_FRAME = 0.05
const SAMPLE_FRAMES = 8

const SOFTWARE_GPU = Platform.OS !== 'web' && Device.isDevice === false

/**
 * Keeps the figure from costing more than it shows. A paused or still figure draws only when
 * something changes. On a renderer too slow for smooth motion (a software GPU like the iOS
 * simulator's, or a phone that can't keep up) it holds a still pose instead of animating, so
 * the screen around it stays responsive. Turning it by hand still redraws, a few times a second.
 */
function Pacer({ moving, turning }: { moving: boolean; turning: boolean }) {
  const setFrameloop = useThree((s) => s.setFrameloop)
  const invalidate = useThree((s) => s.invalidate)
  const [slow, setSlow] = useState(SOFTWARE_GPU)
  const samples = useRef<number[]>([])
  useFrame((_, delta) => {
    if (slow || !moving || samples.current.length >= SAMPLE_FRAMES) return
    samples.current.push(delta)
    if (samples.current.length < SAMPLE_FRAMES) return
    // The first frames include setup, so they don't count.
    const steady = samples.current.slice(2).sort((a, b) => a - b)
    if (steady[Math.floor(steady.length / 2)] > SLOW_FRAME) setSlow(true)
  })
  useEffect(() => {
    if (moving && !slow) {
      setFrameloop('always')
      return
    }
    setFrameloop('demand')
    invalidate()
    if (!(slow && turning)) return
    const id = setInterval(() => invalidate(), 1000 / 4)
    return () => clearInterval(id)
  }, [moving, slow, turning, setFrameloop, invalidate])
  return null
}

const FOV = 32

/** Camera placed so the whole movement and its equipment fill the frame, from the spec's side. */
function frame(spec: FigureSpec): { camera: Vec3; target: Vec3 } {
  const box = movementBounds(spec)
  const center = box.getCenter(new THREE.Vector3())
  const radius = box.getSize(new THREE.Vector3()).length() / 2
  const distance = (radius / Math.sin(rad(FOV) / 2)) * 0.92
  const yaw = rad(spec.view ?? 35)
  const lift = rad(14)
  return {
    camera: [center.x + Math.sin(yaw) * Math.cos(lift) * distance, center.y + Math.sin(lift) * distance, center.z + Math.cos(yaw) * Math.cos(lift) * distance],
    target: [center.x, center.y, center.z],
  }
}

/**
 * A 3D mannequin performing one exercise, posed from that exercise's own spec.
 * `view` turns the camera around the figure. `still` freezes it at a point in the rep
 * (0 = start, 1 = end), for review screenshots.
 */
export function Figure3D({ spec, height = 220, playing = true, still, style, onReady, turn }: { spec: FigureSpec; height?: number; playing?: boolean; still?: number; style?: StyleProp<ViewStyle>; onReady?: () => void; turn?: FigureTurn }) {
  const { camera, target } = useMemo(() => frame(spec), [spec])
  // Reduce Motion shows the start of the rep, still, unless the person is turning it.
  const reduced = useReducedMotion()
  const animate = playing && !reduced && still === undefined
  const moving = animate || !!turn
  return (
    <View style={[{ height, width: '100%' }, style]} accessible accessibilityRole="image" accessibilityLabel={spec.says}>
      <Canvas camera={{ position: camera, fov: FOV }} onCreated={({ camera: c }) => {
        c.lookAt(...target)
        // Let the first frame draw before saying the figure is ready, so a fade-in never shows a blank canvas.
        if (onReady) requestAnimationFrame(() => requestAnimationFrame(onReady))
      }} gl={{ antialias: true, alpha: true }} style={{ width: '100%', height }} resize={{ offsetSize: true }}>
        <Pacer moving={moving} turning={!!turn} />
        <Scene spec={spec} playing={animate} still={still} turn={turn} view={{ camera, target }} />
      </Canvas>
    </View>
  )
}

