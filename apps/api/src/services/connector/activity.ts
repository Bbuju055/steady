import { prisma } from '../../db/client'
import { ServiceError, rollbackPlan } from '../tool-core'
import { connectionAccess, type Access } from './permissions'
import { RESTORE_DAYS } from './actions'

/**
 * The app's side of Can edit: what Claude changed, with Undo, and Recently deleted with
 * Restore. Undo rolls the plan back to the version before Claude's change, so it only
 * applies while that change is still the plan's latest one.
 */

const DAY = 24 * 60 * 60 * 1000
const windowStart = () => new Date(Date.now() - RESTORE_DAYS * DAY)

async function ownerId(authId: string) {
  const user = await prisma.user.findUnique({ where: { authId }, select: { id: true } })
  if (!user) throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  return user.id
}

/**
 * Deleted plans past their 30 days: removed for good when they have no workouts. Plans
 * with workouts stay hidden instead, so the person's history is never lost.
 */
export async function purgeDeletedPlans(userId: string) {
  const old = await prisma.plan.findMany({
    where: { userId, deletedAt: { lt: windowStart() }, workoutLogs: { none: {} } },
    select: { id: true },
  })
  if (!old.length) return 0
  const { count } = await prisma.plan.deleteMany({ where: { id: { in: old.map((p) => p.id) } } })
  return count
}

export async function claudeSettings(authId: string) {
  const userId = await ownerId(authId)
  const [access, plans, activity, deleted] = await Promise.all([
    connectionAccess(userId),
    prisma.plan.findMany({
      where: { userId, deletedAt: null },
      orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }],
      select: { id: true, name: true, isActive: true, claudeAccess: true, createdAt: true },
      take: 50,
    }),
    prisma.connectorActivity.count({ where: { userId, status: { in: ['DONE', 'UNDONE'] }, createdAt: { gte: windowStart() } } }),
    recentlyDeletedCount(userId),
  ])
  return {
    access,
    plans: plans.map((p) => ({ id: p.id, name: p.name, isActive: p.isActive, access: (p.claudeAccess as Access | null) ?? null, createdAt: p.createdAt.toISOString() })),
    activityCount: activity,
    deletedCount: deleted,
  }
}

async function recentlyDeletedCount(userId: string) {
  const [plans, exercises] = await Promise.all([
    prisma.plan.count({ where: { userId, deletedAt: { gte: windowStart() } } }),
    prisma.connectorActivity.count({ where: { userId, kind: 'exercise.remove', status: 'DONE', createdAt: { gte: windowStart() } } }),
  ])
  return plans + exercises
}

async function undoState(row: { kind: string; status: string; planId: string; toVersion: number | null }) {
  if (row.status !== 'DONE') return { canUndo: false, why: row.status === 'UNDONE' ? 'Undone' : null }
  const plan = await prisma.plan.findUnique({ where: { id: row.planId }, select: { currentVersion: true, deletedAt: true } })
  if (!plan) return { canUndo: false, why: 'Plan removed' }
  if (row.kind === 'plan.delete') return { canUndo: !!plan.deletedAt, why: plan.deletedAt ? null : 'Restored' }
  if (plan.deletedAt) return { canUndo: false, why: 'Plan deleted' }
  if (plan.currentVersion !== row.toVersion) return { canUndo: false, why: 'Plan changed since' }
  return { canUndo: true, why: null }
}

export async function listActivity(authId: string) {
  const userId = await ownerId(authId)
  const rows = await prisma.connectorActivity.findMany({
    where: { userId, status: { in: ['DONE', 'UNDONE'] }, createdAt: { gte: windowStart() } },
    orderBy: { createdAt: 'desc' },
    take: 60,
  })
  return Promise.all(
    rows.map(async (r) => ({
      id: r.id,
      kind: r.kind,
      planId: r.planId,
      planName: r.planName,
      summary: r.summary,
      lines: Array.isArray(r.lines) ? (r.lines as unknown[]).filter((l): l is string => typeof l === 'string') : [],
      createdAt: r.createdAt.toISOString(),
      undone: r.status === 'UNDONE',
      ...(await undoState(r)),
    }))
  )
}

export async function listRecentlyDeleted(authId: string) {
  const userId = await ownerId(authId)
  await purgeDeletedPlans(userId).catch(() => 0)
  const since = windowStart()
  const [plans, removals] = await Promise.all([
    prisma.plan.findMany({
      where: { userId, deletedAt: { gte: since } },
      orderBy: { deletedAt: 'desc' },
      select: { id: true, name: true, deletedAt: true, deletedBy: true, sessions: { select: { id: true } }, _count: { select: { workoutLogs: true } } },
    }),
    prisma.connectorActivity.findMany({ where: { userId, kind: 'exercise.remove', status: 'DONE', createdAt: { gte: since } }, orderBy: { createdAt: 'desc' } }),
  ])
  const deletes = plans.length
    ? await prisma.connectorActivity.findMany({ where: { userId, kind: 'plan.delete', status: 'DONE', planId: { in: plans.map((p) => p.id) } }, orderBy: { createdAt: 'desc' } })
    : []
  const daysLeft = (at: Date) => Math.max(0, RESTORE_DAYS - Math.floor((Date.now() - at.getTime()) / DAY))
  const items = [
    ...plans.map((p) => ({
      activityId: deletes.find((d) => d.planId === p.id)?.id ?? null,
      kind: 'plan' as const,
      title: p.name,
      detail: `Plan · ${p.sessions.length} day${p.sessions.length === 1 ? '' : 's'} · ${p._count.workoutLogs} logged session${p._count.workoutLogs === 1 ? '' : 's'}`,
      deletedAt: p.deletedAt!.toISOString(),
      daysLeft: daysLeft(p.deletedAt!),
      canRestore: true,
      why: null as string | null,
    })),
    ...(await Promise.all(
      removals.map(async (r) => {
        const state = await undoState(r)
        return {
          activityId: r.id,
          kind: 'exercises' as const,
          title: r.summary,
          detail: r.planName,
          deletedAt: r.createdAt.toISOString(),
          daysLeft: daysLeft(r.createdAt),
          canRestore: state.canUndo,
          why: state.why,
        }
      })
    )),
  ]
  return items.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
}

/** Undo one of Claude's changes, or restore a plan it deleted. */
export async function undoActivity(authId: string, id: string) {
  const userId = await ownerId(authId)
  const row = await prisma.connectorActivity.findFirst({ where: { id, userId } })
  if (!row) throw new ServiceError('NOT_FOUND', 'Change not found.', 404)
  const state = await undoState(row)
  if (!state.canUndo) {
    throw new ServiceError(
      'VALIDATION_FAILED',
      state.why === 'Plan changed since' ? 'This plan changed after Claude\'s edit. Undo the later change first, or use the plan\'s version history.' : `This can't be undone (${(state.why ?? 'not available').toLowerCase()}).`,
      409
    )
  }
  if (row.kind === 'plan.delete') {
    await prisma.$transaction([
      prisma.plan.update({ where: { id: row.planId }, data: { deletedAt: null, deletedBy: null } }),
      prisma.connectorActivity.update({ where: { id: row.id }, data: { status: 'UNDONE', undoneAt: new Date() } }),
    ])
    return { undone: true, planId: row.planId }
  }
  if (!row.fromVersion) throw new ServiceError('VALIDATION_FAILED', 'This change has no earlier version to go back to.', 409)
  const result = await rollbackPlan({ authId, planId: row.planId, toVersion: row.fromVersion, rolledBackBy: 'user', channel: 'app', idempotencyKey: `undo:${row.id}` })
  await prisma.connectorActivity.update({ where: { id: row.id }, data: { status: 'UNDONE', undoneAt: new Date() } })
  return { undone: true, planId: row.planId, currentVersion: (result as { currentVersion?: number }).currentVersion ?? null }
}
