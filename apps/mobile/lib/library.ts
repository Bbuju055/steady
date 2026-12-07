import type { Exercise, Plan } from './api'

/** The plain muscle groups the library filters by, each covering the detailed names in the data. */
export const REGIONS = [
  { label: 'Chest', muscles: ['chest', 'upper chest'] },
  { label: 'Back', muscles: ['lats', 'upper back', 'lower back', 'traps'] },
  { label: 'Shoulders', muscles: ['shoulders', 'side delts', 'rear delts', 'front delts'] },
  { label: 'Arms', muscles: ['biceps', 'triceps', 'brachialis', 'forearms', 'grip'] },
  { label: 'Legs', muscles: ['quads', 'hamstrings', 'calves', 'adductors', 'abductors', 'hip flexors'] },
  { label: 'Glutes', muscles: ['glutes'] },
  { label: 'Core', muscles: ['core', 'abs', 'obliques'] },
] as const

const BODYWEIGHT_KIT = ['pull-up bar', 'dip bars', 'bench', 'box']

export const EQUIPMENT: { label: string; has: (equipment: string[]) => boolean }[] = [
  { label: 'Barbell', has: (q) => q.some((x) => ['barbell', 'ez bar', 'trap bar', 'landmine'].includes(x)) },
  { label: 'Dumbbell', has: (q) => q.includes('dumbbell') || q.includes('dumbbells') },
  { label: 'Machine', has: (q) => q.includes('machine') },
  { label: 'Cable', has: (q) => q.includes('cable') },
  { label: 'Kettlebell', has: (q) => q.includes('kettlebell') },
  { label: 'Bodyweight', has: (q) => q.every((x) => BODYWEIGHT_KIT.includes(x)) },
  { label: 'Band', has: (q) => q.includes('band') },
  { label: 'Pull-up bar', has: (q) => q.includes('pull-up bar') },
]

/** List sections, in the order a session usually runs. */
export const SECTIONS: { label: string; patterns: (string | null)[] }[] = [
  { label: 'Squat', patterns: ['squat'] },
  { label: 'Lunge', patterns: ['lunge'] },
  { label: 'Hinge', patterns: ['hinge'] },
  { label: 'Push', patterns: ['push_h', 'push_v'] },
  { label: 'Pull', patterns: ['pull_h', 'pull_v'] },
  { label: 'Isolation', patterns: ['isolation'] },
  { label: 'Arms', patterns: ['arms'] },
  { label: 'Calves', patterns: ['calves'] },
  { label: 'Core and carry', patterns: ['core', 'carry'] },
]

export const PATTERN_LABEL: Record<string, string> = {
  squat: 'Squat', lunge: 'Lunge', hinge: 'Hinge', push_h: 'Horizontal push', push_v: 'Vertical push',
  pull_h: 'Horizontal pull', pull_v: 'Vertical pull', isolation: 'Isolation', arms: 'Arms', calves: 'Calves', core: 'Core', carry: 'Carry',
}

const EXTRA_ALIASES: Record<string, string[]> = {
  'romanian-deadlift': ['rdl'],
  'dumbbell-romanian-deadlift': ['db rdl'],
  'overhead-press': ['ohp', 'military press'],
  'barbell-bench-press': ['bench'],
  'dumbbell-bench-press': ['db bench'],
  'seated-dumbbell-press': ['db shoulder press'],
  'bulgarian-split-squat': ['bss', 'rear foot elevated split squat'],
  'cable-pushdown': ['tricep pushdown', 'triceps pushdown'],
  'skull-crusher': ['lying triceps extension'],
  'barbell-back-squat': ['back squat'],
  'reverse-pec-deck': ['rear delt fly'],
}

export type Filter = 'All' | 'Your plan' | 'Yours' | (typeof REGIONS)[number]['label']

export interface LibraryItem extends Exercise {
  custom: boolean
  inPlan: boolean
}

const words = (s: string) => s.toLowerCase().split(/[\s-]+/).filter(Boolean)

export function aliasesOf(e: Pick<Exercise, 'slug' | 'aliases'>): string[] {
  return [...(e.aliases ?? []), ...(EXTRA_ALIASES[e.slug] ?? [])].map((a) => a.toLowerCase())
}

export function regionOf(muscle: string | undefined): string | null {
  if (!muscle) return null
  return REGIONS.find((r) => (r.muscles as readonly string[]).includes(muscle))?.label ?? null
}

export function matchesFilter(e: LibraryItem, filter: Filter, equipment: ReadonlySet<string>): boolean {
  if (filter === 'Your plan' && !e.inPlan) return false
  if (filter === 'Yours' && !e.custom) return false
  const region = REGIONS.find((r) => r.label === filter)
  // Only the main muscles count, so a back squat doesn't show under Back for its lower-back work.
  if (region && !e.muscleGroups.slice(0, 2).some((m) => (region.muscles as readonly string[]).includes(m))) return false
  if (equipment.size && !EQUIPMENT.some((k) => equipment.has(k.label) && k.has(e.equipment))) return false
  return true
}

/** How well an exercise matches a search, lower is better; -1 for no match. */
export function searchRank(e: Pick<Exercise, 'name' | 'slug' | 'aliases' | 'muscleGroups' | 'equipment'>, query: string): number {
  const q = query.trim().toLowerCase()
  if (!q) return 0
  const name = e.name.toLowerCase()
  if (name.startsWith(q)) return 0
  if (words(name).some((w) => w.startsWith(q))) return 1
  if (aliasesOf(e).some((a) => a.startsWith(q) || words(a).some((w) => w.startsWith(q)))) return 2
  if (name.includes(q)) return 3
  if (e.muscleGroups.some((m) => m.startsWith(q)) || REGIONS.some((r) => r.label.toLowerCase().startsWith(q) && e.muscleGroups.some((m) => (r.muscles as readonly string[]).includes(m)))) return 4
  if (e.equipment.some((x) => x.startsWith(q)) || EQUIPMENT.some((k) => k.label.toLowerCase().startsWith(q) && k.has(e.equipment))) return 5
  return -1
}

export function search<T extends Pick<Exercise, 'name' | 'slug' | 'aliases' | 'muscleGroups' | 'equipment'>>(items: T[], query: string): T[] {
  return items
    .map((e) => [searchRank(e, query), e] as const)
    .filter(([r]) => r >= 0)
    .sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name))
    .map(([, e]) => e)
}

/** Exercises grouped into list sections. Anything with an unknown pattern lands in Other. */
export function sectioned<T extends Pick<Exercise, 'movementPattern' | 'name'>>(items: T[]): { label: string; items: T[] }[] {
  const known = new Set(SECTIONS.flatMap((s) => s.patterns))
  const out = SECTIONS.map((s) => ({ label: s.label, items: items.filter((e) => s.patterns.includes(e.movementPattern)) }))
  out.push({ label: 'Other', items: items.filter((e) => !known.has(e.movementPattern)) })
  return out.filter((s) => s.items.length > 0).map((s) => ({ ...s, items: [...s.items].sort((a, b) => a.name.localeCompare(b.name)) }))
}

/** Lifts to swap to: same movement, nearest muscles first. */
export function similar<T extends Pick<Exercise, 'id' | 'movementPattern' | 'muscleGroups'>>(e: T, items: T[], max = 6): T[] {
  if (!e.movementPattern) return []
  const region = regionOf(e.muscleGroups[0])
  const same = items.filter((x) => x.id !== e.id && x.movementPattern === e.movementPattern)
  return [...same.filter((x) => regionOf(x.muscleGroups[0]) === region), ...same.filter((x) => regionOf(x.muscleGroups[0]) !== region)].slice(0, max)
}

export function equipmentLine(equipment: string[]): string {
  return equipment.length ? equipment[0] : 'bodyweight'
}

export const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

export function monogram(name: string): string {
  return words(name).slice(0, 2).map((w) => w[0]).join('').toUpperCase()
}

const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

export interface PlanDay {
  sessionId: string
  name: string

  day: string
  exerciseIds: string[]
}

/** The plan's training days, in plan order, with how the person reads each day. */
export function planDays(plan: Pick<Plan, 'scheduleMode' | 'sessions'> | null | undefined): PlanDay[] {
  if (!plan) return []
  return plan.sessions
    .filter((s) => s.kind === 'TRAINING')
    .sort((a, b) => a.dayIndex - b.dayIndex)
    .map((s, i) => ({
      sessionId: s.id,
      name: s.name,
      day: plan.scheduleMode === 'FIXED' && s.weekday !== null ? WEEKDAY_NAMES[s.weekday] : `Day ${i + 1}`,
      exerciseIds: s.exercises.map((e) => e.exerciseId),
    }))
}
