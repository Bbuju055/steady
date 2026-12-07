import { prisma } from '../db/client'
import { buildMatcher, normalizeName } from './import/match'
import type { PlanEdit } from './plan-edits'

/**
 * Exercises Claude names that the library doesn't have. A proposal can add or swap in an
 * exercise by name: a confident library match uses the library exercise, anything else
 * becomes the person's own custom exercise (origin "claude"), shown as Custom in the app.
 * Customs nothing uses any more (the proposal was rejected or expired) are swept away.
 */

export const CLAUDE_ORIGIN = 'claude'

/** An add or swap that names the exercise instead of giving a library id. */
export type NamedPlanEdit =
  | PlanEdit
  | (Omit<Extract<PlanEdit, { type: 'exercise.add' }>, 'exerciseId'> & { exerciseId?: undefined; exerciseName: string })
  | (Omit<Extract<PlanEdit, { type: 'exercise.swap' }>, 'exerciseId'> & { exerciseId?: undefined; exerciseName: string })

function slugify(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
}

/** Tidy a name Claude sent: single spaces, no trailing punctuation, sentence-safe length. */
export function cleanExerciseName(raw: string) {
  return raw.replace(/\s+/g, ' ').trim().replace(/[.,;:]+$/, '').trim().slice(0, 80)
}

/**
 * Turns named adds and swaps into ordinary edits. Returns the edits and the ids of any
 * custom exercises created, so a failed proposal can remove them again.
 */
export async function resolveNamedEdits(userId: string, edits: NamedPlanEdit[]): Promise<{ edits: PlanEdit[]; created: string[] }> {
  const named = edits.filter((e): e is Extract<NamedPlanEdit, { exerciseName: string }> => 'exerciseName' in e && typeof e.exerciseName === 'string')
  if (!named.length) return { edits: edits as PlanEdit[], created: [] }

  const library = await prisma.exercise.findMany({
    where: { OR: [{ createdByUserId: null }, { createdByUserId: userId }] },
    select: { id: true, slug: true, name: true, aliases: true, equipment: true },
  })
  const match = buildMatcher(library)
  const created: string[] = []
  const byName = new Map<string, { id: string; custom: boolean }>()

  async function idFor(rawName: string) {
    const name = cleanExerciseName(rawName)
    const key = normalizeName(name)
    const known = byName.get(key)
    if (known) return { ...known, name }
    const m = match(name)
    if (m.status === 'matched' && m.exerciseId) {
      const hit = { id: m.exerciseId, custom: false }
      byName.set(key, hit)
      return { ...hit, name }
    }
    const slug = `u-${userId.slice(-8)}-${slugify(name)}`
    const existing = await prisma.exercise.findUnique({ where: { slug }, select: { id: true } })
    const ex =
      existing ??
      (await prisma.exercise.create({
        data: {
          slug,
          name: `${name} · ${userId.slice(-4)}`,
          aliases: [name.toLowerCase()],
          muscleGroups: [],
          equipment: [],
          rationale: 'Added by Claude. Steady has no demo for it yet.',
          focusCues: [],
          alternativeIds: [],
          createdByUserId: userId,
          origin: CLAUDE_ORIGIN,
        },
        select: { id: true },
      }))
    if (!existing) created.push(ex.id)
    const hit = { id: ex.id, custom: true }
    byName.set(key, hit)
    return { ...hit, name }
  }

  const out: PlanEdit[] = []
  for (const e of edits) {
    if (!('exerciseName' in e) || typeof e.exerciseName !== 'string') {
      out.push(e as PlanEdit)
      continue
    }
    const { exerciseName, ...rest } = e
    const hit = await idFor(exerciseName)

    const customName = rest.customName ?? (hit.custom ? hit.name : undefined)
    out.push({ ...rest, exerciseId: hit.id, ...(customName ? { customName } : {}) } as PlanEdit)
  }
  return { edits: out, created }
}

/** Deletes the given exercises if nothing uses them. */
export async function deleteIfUnused(ids: string[]) {
  if (!ids.length) return 0
  const r = await prisma.exercise.deleteMany({
    where: { id: { in: ids }, sessionExercises: { none: {} }, alternativeInSession: { none: {} } },
  })
  return r.count
}

/**
 * Removes the person's Claude-made customs that no plan row uses and no pending proposal
 * mentions. Safe to call any time.
 */
export async function sweepUnusedClaudeExercises(userId: string) {
  const candidates = await prisma.exercise.findMany({
    where: { createdByUserId: userId, origin: CLAUDE_ORIGIN, sessionExercises: { none: {} }, alternativeInSession: { none: {} } },
    select: { id: true },
  })
  if (!candidates.length) return 0
  const pending = await prisma.planChangeProposal.findMany({ where: { userId, status: 'PENDING' }, select: { diff: true } })
  const mentioned = new Set<string>()
  for (const p of pending) {
    const edits = (p.diff as { edits?: { exerciseId?: unknown }[] } | null)?.edits ?? []
    for (const e of edits) if (typeof e.exerciseId === 'string') mentioned.add(e.exerciseId)
  }
  return deleteIfUnused(candidates.map((c) => c.id).filter((id) => !mentioned.has(id)))
}
