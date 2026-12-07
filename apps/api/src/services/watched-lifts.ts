import { z } from 'zod'
import { prisma } from '../db/client'
import { ServiceError } from './tool-core'

/**
 * Lifts the person asked Steady to watch. The Today line leads with a watched lift when it is in
 * the day's session, and the weekly letter follows each one week over week. Three at most, so
 * watching stays a choice and the letter stays short.
 */

export const MAX_WATCHED = 3

export const watchedLiftsInput = z
  .object({ exerciseIds: z.array(z.string().min(1).max(64)).max(MAX_WATCHED * 2) })
  .strict()

/** Replaces the watched list. Ids must be exercises this person can see; order is kept, duplicates dropped. */
export async function setWatchedLifts(authId: string | null | undefined, exerciseIds: string[]) {
  if (!authId) throw new ServiceError('UNAUTHORIZED', 'Unauthorized.', 401)
  const user = await prisma.user.findUnique({ where: { authId }, select: { id: true } })
  if (!user) throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  const ids = [...new Set(exerciseIds)]
  if (ids.length > MAX_WATCHED) {
    throw new ServiceError('VALIDATION_FAILED', `You can watch ${MAX_WATCHED} lifts at a time. Stop watching one first.`, 400, { max: MAX_WATCHED })
  }
  if (ids.length) {
    const found = await prisma.exercise.findMany({
      where: { id: { in: ids }, OR: [{ createdByUserId: null }, { createdByUserId: user.id }] },
      select: { id: true },
    })
    if (found.length !== ids.length) throw new ServiceError('NOT_FOUND', 'That exercise was not found.', 404)
  }
  const saved = await prisma.user.update({ where: { id: user.id }, data: { watchedLifts: ids }, select: { watchedLifts: true } })
  return { watchedLifts: saved.watchedLifts, watched: await watchedView(saved.watchedLifts) }
}

/** The watched lifts with their library names, in the order they were added. */
export async function watchedView(ids: string[] | null | undefined): Promise<{ exerciseId: string; name: string }[]> {
  if (!ids?.length) return []
  const found = await prisma.exercise.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
  const names = new Map(found.map((e) => [e.id, e.name]))
  return ids.flatMap((id) => (names.has(id) ? [{ exerciseId: id, name: names.get(id)! }] : []))
}
