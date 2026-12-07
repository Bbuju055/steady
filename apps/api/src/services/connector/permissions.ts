import { prisma } from '../../db/client'
import { ServiceError } from '../tool-core'
import { isDemoAuthId } from './limits'

/**
 * What Claude may do, set by the person in the app (You, Connected apps, Claude).
 *   read     sees plans and history, changes nothing
 *   suggest  sends changes the person approves in the app (the default)
 *   edit     saves changes directly, deletes after a confirm step in the chat,
 *            and every change shows in Activity with Undo
 * A plan can override the connection's level. Workout history and the account are never
 * Claude's to delete, at any level.
 */

export const ACCESS_LEVELS = ['read', 'suggest', 'edit'] as const
export type Access = (typeof ACCESS_LEVELS)[number]
export const DEFAULT_ACCESS: Access = 'suggest'

const RANK: Record<Access, number> = { read: 0, suggest: 1, edit: 2 }

export const isAccess = (v: unknown): v is Access => typeof v === 'string' && (ACCESS_LEVELS as readonly string[]).includes(v)

/** The level that applies to one plan: its own setting, else the connection's. Demo accounts never go past suggest. */
export function effectiveAccess(connection: string | null | undefined, planOverride: string | null | undefined, demo = false): Access {
  const base: Access = isAccess(planOverride) ? planOverride : isAccess(connection) ? connection : DEFAULT_ACCESS
  return demo && RANK[base] > RANK.suggest ? 'suggest' : base
}

export async function connectionAccess(userId: string): Promise<Access> {
  const link = await prisma.connectorLink.findUnique({ where: { userId_client: { userId, client: 'claude' } }, select: { access: true } })
  return isAccess(link?.access) ? link.access : DEFAULT_ACCESS
}

const LABEL: Record<Access, string> = { read: 'Read only', suggest: 'Suggest only', edit: 'Can edit' }
const WHERE = 'The person can change this in the Steady app: You, then Connected apps, then Claude.'

/**
 * Throws unless Claude may act at `need` on this plan (or, with no plan, on the account,
 * e.g. sending a new plan). Returns the level that applied.
 */
export async function requireAccess(authId: string, userId: string, need: Exclude<Access, 'read'>, planId?: string): Promise<Access> {
  const connection = await connectionAccess(userId)
  let override: string | null = null
  if (planId) {
    const plan = await prisma.plan.findFirst({ where: { id: planId, userId, deletedAt: null }, select: { claudeAccess: true } })
    if (!plan) throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
    override = plan.claudeAccess
  }
  const access = effectiveAccess(connection, override, isDemoAuthId(authId))
  if (RANK[access] >= RANK[need]) return access
  const scope = planId && isAccess(override) ? 'this plan' : 'this account'
  const hint =
    need === 'suggest'
      ? 'Claude can only read here.'
      : access === 'suggest'
        ? 'Use propose_plan_changes instead; the person approves it in the app.'
        : 'Claude can only read here.'
  throw new ServiceError('FORBIDDEN_CAPABILITY', `Claude is set to ${LABEL[access]} for ${scope}. ${hint} ${WHERE}`, 403, { access, need })
}

export async function setConnectionAccess(userId: string, access: Access) {
  await prisma.connectorLink.upsert({
    where: { userId_client: { userId, client: 'claude' } },
    create: { userId, client: 'claude', access },
    update: { access },
  })
  return { access }
}

export async function setPlanAccess(userId: string, planId: string, access: Access | null) {
  const { count } = await prisma.plan.updateMany({ where: { id: planId, userId, deletedAt: null }, data: { claudeAccess: access } })
  if (!count) throw new ServiceError('NOT_FOUND', 'Plan not found.', 404)
  return { planId, access }
}
