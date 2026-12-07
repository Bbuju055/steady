import type { PlanEdit, Session, SessionExercise } from './api'

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '').replace(/s$/, '')

/** Which note-based superset (0, 1, …) an exercise falls in, for plans from before groups were stored. */
function noteGroup(session: Session, item: SessionExercise): number {
  const name = norm(item.exercise.name)
  return (session.options?.supersets ?? []).findIndex((g) => g.some((n) => name.includes(norm(n)) || norm(n).includes(name)))
}

const hasStoredGroups = (session: Session) => session.exercises.some((e) => e.supersetGroup)

/** Superset letter (A, B, …) for an exercise: its stored group, else the plan's superset notes. */
export function supersetLabel(session: Session, item: SessionExercise): string | null {
  if (hasStoredGroups(session)) {
    if (!item.supersetGroup) return null
    const order = [...new Set(session.exercises.map((e) => e.supersetGroup).filter(Boolean))]
    return String.fromCharCode(65 + order.indexOf(item.supersetGroup))
  }
  const idx = noteGroup(session, item)
  return idx >= 0 ? String.fromCharCode(65 + idx) : null
}

/** The other exercises in the same superset as this one. */
export function supersetMates(session: Session, item: SessionExercise): SessionExercise[] {
  const label = supersetLabel(session, item)
  return label ? session.exercises.filter((e) => e.id !== item.id && supersetLabel(session, e) === label) : []
}

/**
 * Edits that store the plan's note-based supersets as real groups, so a person's own superset
 * changes start from what they already see. Empty once groups are stored.
 */
export function storeNoteSupersets(session: Session): PlanEdit[] {
  if (hasStoredGroups(session)) return []
  const groups = new Map<number, string[]>()
  for (const e of session.exercises) {
    const g = noteGroup(session, e)
    if (g >= 0) groups.set(g, [...(groups.get(g) ?? []), e.id])
  }
  return [...groups.values()].filter((ids) => ids.length > 1).map((ids) => ({ type: 'exercise.superset', sessionId: session.id, sessionExerciseIds: ids }))
}

export function swapNote(session: Session, item: SessionExercise): string | null {
  const name = norm(item.exercise.name)
  const swap = (session.options?.swaps ?? []).find((s) => name.includes(norm(s.from)) || norm(s.from).includes(name))
  if (!swap) return null
  return `Swap for ${swap.to}${swap.when ? ` if ${swap.when}` : ''}.`
}

/** Group exercises by section heading, keeping order. */
export function sections(session: Session) {
  const out: { title: string | null; items: { item: SessionExercise; index: number }[] }[] = []
  session.exercises.forEach((item, index) => {
    const last = out[out.length - 1]
    if (last && last.title === item.section) last.items.push({ item, index })
    else out.push({ title: item.section, items: [{ item, index }] })
  })
  return out
}

/** What to call an exercise row: the person's own name if they set one, else the library name. */
export function displayName(item: Pick<SessionExercise, 'customName' | 'exercise'>): string {
  return item.customName ?? item.exercise.name
}
