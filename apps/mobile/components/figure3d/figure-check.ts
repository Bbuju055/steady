import type { FigureSpec } from './rig'
import { bodyParts, createSkeleton, depthBelowFloor, depthInto, overlap, placeProps, poseAt, propSolids, type BodyPart } from './skeleton'

/**
 * Every exercise figure is posed at 41 points through its rep and checked like a coach
 * would check a drawing: nothing goes through the floor, a bench or a machine, limbs don't
 * pass through the body, and anything that should rest on something stays in contact.
 * The API runs this same file (a copy) on figures Claude drafts.
 */

const STEPS = 40

const SINK = 0.012

const SQUASH = 0.015

const FLOAT = 0.02

// Parts that join at a shared joint and so always touch.
const NEIGHBOURS = new Set<string>([
  'pelvis|torso', 'torso|head', 'torso|torso',
  ...['R', 'L'].flatMap((s) => [
    `torso|upperArm${s}`, `upperArm${s}|forearm${s}`, `forearm${s}|hand${s}`, `hand${s}|dumbbell${s}`, `forearm${s}|dumbbell${s}`, `hand${s}|kettlebell${s}`, `forearm${s}|kettlebell${s}`,
    `pelvis|thigh${s}`, `thigh${s}|shin${s}`, `shin${s}|foot${s}`, `torso|thigh${s}`, `head|upperArm${s}`,
  ]),
  'thighR|thighL',
  'barbell|handR', 'barbell|handL', 'barbell|forearmR', 'barbell|forearmL',
])
const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`)
const neighbours = (a: string, b: string) => NEIGHBOURS.has(`${a}|${b}`) || NEIGHBOURS.has(`${b}|${a}`)

export interface Problem {
  t: number
  what: string
  mm: number
}

export function checkFigure(spec: FigureSpec): Problem[] {
  const j = createSkeleton()
  const placed = placeProps(spec)
  const solids = propSolids(spec, placed)
  const allowed = new Set((spec.touching ?? []).map(([a, b]) => key(a, b)))
  const problems: Problem[] = []
  const worst = new Map<string, Problem>()
  const note = (t: number, what: string, depth: number) => {
    const prev = worst.get(what)
    if (!prev || depth * 1000 > prev.mm) worst.set(what, { t, what, mm: Math.round(depth * 1000) })
  }

  placed.forEach((p, i) => {
    if (p?.height !== undefined && (p.height < 0.38 || p.height > 0.6)) note(0, `bench ${i} would need to be ${Math.round(p.height * 100)} cm tall`, 1)
  })

  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS
    poseAt(j, spec, t)
    const parts = bodyParts(j, spec)
    const byName = new Map(parts.map((p) => [p.name, p]))

    for (const p of parts) {
      const below = depthBelowFloor(p)
      if (below > SINK) note(t, `${p.name} goes through the floor`, below)
      for (const s of solids) {
        const d = depthInto(p, s)
        if (d > SINK) note(t, `${p.name} goes through ${s.label}`, d)
      }
    }

    for (let a = 0; a < parts.length; a++) {
      for (let b = a + 1; b < parts.length; b++) {
        const p = parts[a]
        const q = parts[b]
        if (neighbours(p.name, q.name) || allowed.has(key(p.name, q.name))) continue
        const d = overlap(p, q)
        if (d > SQUASH) note(t, `${p.name} goes through ${q.name}`, d)
      }
    }

    for (const r of spec.rests ?? []) {
      const part = byName.get(r.part) as BodyPart | undefined
      if (!part) {
        note(t, `rest rule names a missing part ${r.part}`, 1)
        continue
      }
      const on = r.on
      const gap = on === 'floor' ? -depthBelowFloor(part) : -Math.max(...solids.filter((s) => s.label.startsWith(`${spec.props?.[on]?.kind} ${on}`)).map((s) => depthInto(part, s)))
      if (gap > FLOAT) note(t, `${r.part} floats above ${r.on === 'floor' ? 'the floor' : `prop ${r.on}`}`, gap)
    }
  }
  problems.push(...worst.values())
  return problems
}
