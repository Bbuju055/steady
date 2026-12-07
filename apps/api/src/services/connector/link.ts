import { prisma } from '../../db/client'
import { ServiceError } from '../tool-core'

/**
 * Whether an outside app may act for a person. The first request from Claude records the
 * link; Disconnect in the app blocks every later request until the person signs in to
 * Steady from Claude again (the consent page reconnects it).
 */

export type ConnectorClient = 'claude'

async function ownerId(authId: string) {
  const user = await prisma.user.findUnique({ where: { authId }, select: { id: true } })
  return user?.id ?? null
}

/** Called on every connector request. False means the person disconnected this app. */
export async function touchLink(authId: string, client: ConnectorClient, oauthClientId: string | undefined): Promise<boolean> {
  const userId = await ownerId(authId)
  if (!userId) return true
  const link = await prisma.connectorLink.upsert({
    where: { userId_client: { userId, client } },
    create: { userId, client, oauthClientId, lastUsedAt: new Date() },
    update: {},
    select: { id: true, disconnectedAt: true, lastUsedAt: true },
  })
  if (link.disconnectedAt) return false
  // Keep writes rare: lastUsedAt only needs to be right to the minute.
  if (!link.lastUsedAt || Date.now() - link.lastUsedAt.getTime() > 60_000) {
    await prisma.connectorLink.update({ where: { id: link.id }, data: { lastUsedAt: new Date(), ...(oauthClientId ? { oauthClientId } : {}) } })
  }
  return true
}

/**
 * Someone may connect Claude before ever opening the app; they get the same account the
 * app would create on first sign-in (same Apple ID, same Supabase user).
 */
export async function connectLink(authId: string, client: ConnectorClient, email?: string) {
  const user = await prisma.user.upsert({
    where: { authId },
    update: {},
    create: { authId, email: email ?? `${authId}@users.steady.local` },
    select: { id: true },
  })
  const userId = user.id
  const now = new Date()
  await prisma.connectorLink.upsert({
    where: { userId_client: { userId, client } },
    create: { userId, client, connectedAt: now },
    update: { disconnectedAt: null, connectedAt: now },
  })
  return { connected: true }
}

export async function disconnectLink(authId: string, client: ConnectorClient) {
  const userId = await ownerId(authId)
  if (!userId) throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  await prisma.connectorLink.updateMany({ where: { userId, client, disconnectedAt: null }, data: { disconnectedAt: new Date() } })

  await prisma.planChangeProposal.updateMany({
    where: { userId, createdByChannel: client, status: 'PENDING' },
    data: { status: 'EXPIRED', expiredAt: new Date() },
  })
  return { connected: false }
}

export async function linkStatus(authId: string) {
  const userId = await ownerId(authId)
  if (!userId) throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  const links = await prisma.connectorLink.findMany({ where: { userId }, select: { client: true, connectedAt: true, lastUsedAt: true, disconnectedAt: true } })
  return links.map((l) => ({
    client: l.client,
    connected: l.disconnectedAt === null,
    connectedAt: l.connectedAt.toISOString(),
    lastUsedAt: l.lastUsedAt?.toISOString() ?? null,
  }))
}
