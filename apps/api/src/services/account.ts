import { prisma } from '../db/client'
import { ServiceError } from './tool-core'
import { revokeAppleAuthorization, type AppleRevokeResult } from './apple-revoke'
import { revokeAllCalendars } from './calendars'

/**
 * Everything Steady holds about a person, as one JSON document they can keep.
 * Weights are in kilograms, as stored.
 */
export async function exportAccount(authId: string | null | undefined) {
  if (!authId) throw new ServiceError('UNAUTHORIZED', 'Unauthorized.', 401)
  const user = await prisma.user.findUnique({
    where: { authId },
    include: {
      plans: {
        orderBy: { createdAt: 'asc' },
        include: {
          sessions: {
            orderBy: { dayIndex: 'asc' },
            include: { exercises: { orderBy: { order: 'asc' }, include: { exercise: { select: { name: true, slug: true } } } } },
          },
        },
      },
      workoutLogs: { orderBy: { startedAt: 'asc' } },
      checkIns: { orderBy: { date: 'asc' } },
      // Which calendars are connected; never the sign-in tokens.
      calendarConnections: { select: { provider: true, accountEmail: true, connectedAt: true } },
    },
  })
  if (!user) throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  const { authId: _authId, ...rest } = user
  void _authId
  return { exportedAt: new Date().toISOString(), format: 'steady-export-v1', weightsIn: 'kg', account: rest }
}

/**
 * Deletes the person's Steady account and every plan, workout and import in it, then their
 * sign-in itself, in one transaction. There is no undo. Then, with the fresh Apple
 * authorization code the phone sends, unlinks Steady from their Apple ID (see apple-revoke).
 */
export async function deleteAccount(
  authId: string | null | undefined,
  opts: { appleAuthorizationCode?: string | null; revoke?: typeof revokeAppleAuthorization } = {}
): Promise<{ deleted: true; apple: AppleRevokeResult }> {
  if (!authId) throw new ServiceError('UNAUTHORIZED', 'Unauthorized.', 401)
  const user = await prisma.user.findUnique({ where: { authId }, select: { id: true } })

  if (user) await revokeAllCalendars(user.id).catch((err) => console.error('calendar revoke failed:', (err as Error).message))
  await prisma.$transaction(async (tx) => {
    if (user) {
      // Workouts point at plans and sessions without cascading, so they go first.
      await tx.workoutLog.deleteMany({ where: { userId: user.id } })
      await tx.plan.deleteMany({ where: { userId: user.id } })
      // Custom exercises in plans other people copied from a shared link stay, unowned, so
      // their plans keep working; the rest go with the account.
      const usedByOthers = { some: { session: { plan: { userId: { not: user.id } } } } }
      await tx.exercise.updateMany({
        where: { createdByUserId: user.id, OR: [{ sessionExercises: usedByOthers }, { alternativeInSession: usedByOthers }] },
        data: { createdByUserId: null },
      })
      await tx.user.delete({ where: { id: user.id } })
    }

    await tx.$executeRaw`DELETE FROM "CoachLine" WHERE "authId" = ${authId}::uuid`
    // The Supabase sign-in, so the Apple ID can start fresh. authId is that row's id.
    await tx.$executeRaw`DELETE FROM auth.users WHERE id = ${authId}::uuid`
  })
  // Only after the data is gone, so a failed delete never leaves a half-unlinked account.
  // A revoke failure doesn't undo the deletion; it's logged and reported back.
  const apple = await (opts.revoke ?? revokeAppleAuthorization)(opts.appleAuthorizationCode)
  return { deleted: true, apple }
}
