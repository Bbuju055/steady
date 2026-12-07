import { useMemo, useRef } from 'react'
import { View, type StyleProp, type ViewStyle } from 'react-native'
import * as THREE from 'three'
import { Canvas, useFrame } from './fiber'

/**
 * A machined dumbbell turning slowly in warm light. `intensity` speeds it up
 * (used while a plan is being read), `progress` 0..1 fills the plates with ember.
 */
function Dumbbell({ speed, progress }: { speed: number; progress: number }) {
  const group = useRef<THREE.Group>(null)
  const steel = useMemo(() => new THREE.MeshPhysicalMaterial({ color: '#2A2A2E', metalness: 0.95, roughness: 0.28, clearcoat: 0.6, clearcoatRoughness: 0.2 }), [])
  const knurl = useMemo(() => new THREE.MeshStandardMaterial({ color: '#8F8C86', metalness: 1, roughness: 0.45 }), [])
  const ember = useMemo(() => new THREE.MeshStandardMaterial({ color: '#FF5B24', emissive: '#FF5B24', emissiveIntensity: 0.6, metalness: 0.4, roughness: 0.35 }), [])

  useFrame((state, delta) => {
    const g = group.current
    if (!g) return
    g.rotation.y += delta * 0.45 * speed
    g.rotation.x = -0.35 + Math.sin(state.clock.elapsedTime * 0.6) * 0.08
    g.position.y = Math.sin(state.clock.elapsedTime * 0.9) * 0.06
    ember.emissiveIntensity = 0.35 + progress * 1.4 + Math.sin(state.clock.elapsedTime * 2.2) * 0.08 * speed
  })

  const plates = [-1, 1].flatMap((side) => [
    { x: side * 0.78, r: 0.62, w: 0.16, mat: steel },
    { x: side * 0.95, r: 0.5, w: 0.14, mat: steel },
    { x: side * 1.1, r: 0.4, w: 0.12, mat: ember },
  ])

  return (
    <group ref={group} rotation={[0, 0, 0.18]}>
      <mesh material={knurl} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.09, 0.09, 1.3, 32]} />
      </mesh>
      <mesh material={knurl} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.07, 0.07, 2.7, 24]} />
      </mesh>
      {plates.map((p, i) => (
        <mesh key={i} material={p.mat} position={[p.x, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[p.r, p.r, p.w, 64]} />
        </mesh>
      ))}
      {[-1, 1].map((side) => (
        <mesh key={side} material={knurl} position={[side * 1.24, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.13, 0.13, 0.12, 32]} />
        </mesh>
      ))}
    </group>
  )
}

export function Hero3D({ height = 260, speed = 1, progress = 0, style }: { height?: number; speed?: number; progress?: number; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ height, width: '100%' }, style]} pointerEvents="none">
      <Canvas camera={{ position: [0, 0.4, 4.2], fov: 38 }} gl={{ antialias: true, alpha: true }} style={{ flex: 1 }}>
        <hemisphereLight args={['#FFE9D6', '#1A0E08', 0.9]} />
        <directionalLight position={[-3, 2, 4]} intensity={1.2} color="#FFFFFF" />
        <directionalLight position={[3, 4, 5]} intensity={2.2} color="#FFF4E6" />
        <directionalLight position={[-4, -1, -3]} intensity={3} color="#FF5B24" />
        <pointLight position={[0, -2, 2]} intensity={6} distance={6} color="#FF8A55" />
        <Dumbbell speed={speed} progress={progress} />
      </Canvas>
    </View>
  )
}
