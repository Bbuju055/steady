import { isPro } from './billing'
import { z } from 'zod'
import { prisma } from '../db/client'
import { startOfWeek, weekdayOf, weekPosition } from './schedule'
import { readTimeZone, wallClock } from './time-zone'
import { ServiceError } from './tool-core'

/**
 * Push notifications, server half. The phone registers its Expo push token; the
 * server decides when a push is worth sending and sends it through Expo's push service. Pushes
 * carry no training data, only a pointer into the app.
 *
 * The first push is the weekly letter: at 8 AM local time on the first day of the person's plan
 * week, when last week had enough sessions for a letter. A scheduler calls sendLetterPushes once an
 * hour; each device is due in exactly one of those hours.
 */

export const pushDeviceInput = z
  .object({
    token: z.string().regex(/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/),
    timeZone: z.string().min(1).max(64),
    platform: z.enum(['ios', 'android']).default('ios'),
  })
  .strict()

export type PushDeviceInput = z.infer<typeof pushDeviceInput>

async function userId(authId: string | null | undefined): Promise<string> {
  if (!authId) throw new ServiceError('UNAUTHORIZED', 'Unauthorized.', 401)
  const user = await prisma.user.findUnique({ where: { authId }, select: { id: true } })
  if (!user) throw new ServiceError('NOT_FOUND', 'User not found.', 404)
  return user.id
}

/** Saves this phone's token for the signed-in person. A token moves to whoever registered it last. */
export async function registerPushDevice(authId: string | null | undefined, input: PushDeviceInput) {
  const id = await userId(authId)
  const timeZone = readTimeZone(input.timeZone)
  if (!timeZone) throw new ServiceError('VALIDATION_FAILED', 'Unknown time zone.', 400)
  await prisma.pushDevice.upsert({
    where: { token: input.token },
    update: { userId: id, timeZone, platform: input.platform },
    create: { userId: id, token: input.token, timeZone, platform: input.platform },
  })
  return { registered: true }
}

/** Forgets this phone's token (notifications switched off, or signed out). */
export async function removePushDevice(authId: string | null | undefined, token: string) {
  const id = await userId(authId)
  const { count } = await prisma.pushDevice.deleteMany({ where: { userId: id, token } })
  return { removed: count > 0 }
}

/** The letter hour: 8 AM local on the first day of the plan's week. */
export function letterPushDue(now: Date, timeZone: string, weekStartsOn: number | null | undefined): boolean {
  const local = wallClock(now, timeZone)
  return local.getHours() === 8 && weekPosition(weekdayOf(local), weekStartsOn) === 0
}

/** Finished workouts needed last week for a letter: two, or one when the plan asks for one. */
export function letterThreshold(planned: number): number {
  return Math.min(2, Math.max(1, planned))
}

export interface ExpoMessage {
  to: string
  title: string
  body: string
  data?: Record<string, unknown>
  sound?: 'default'
}

export interface ExpoTicket {
  status: 'ok' | 'error'
  id?: string
  message?: string
  details?: { error?: string }
}

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send'

/** Sends up to 100 messages per request; returns one ticket per message, in order. */
export async function sendExpoPush(messages: ExpoMessage[], fetchImpl: typeof fetch = fetch): Promise<ExpoTicket[]> {
  const tickets: ExpoTicket[] = []
  for (let i = 0; i < messages.length; i += 100) {
    const chunk = messages.slice(i, i + 100)
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' }
    if (process.env.EXPO_ACCESS_TOKEN) headers.authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`
    const res = await fetchImpl(EXPO_PUSH_URL, { method: 'POST', headers, body: JSON.stringify(chunk) })
    if (!res.ok) {
      tickets.push(...chunk.map(() => ({ status: 'error' as const, message: `HTTP ${res.status}` })))
      continue
    }
    const body = (await res.json()) as { data?: ExpoTicket[] }
    tickets.push(...chunk.map((_, j) => body.data?.[j] ?? { status: 'error' as const, message: 'no ticket' }))
  }
  return tickets
}

export const LETTER_PUSH = { title: 'Your week', body: 'Your letter for last week is ready.', data: { url: '/letter' } } as const

/**
 * Sends the letter push to every device whose letter hour is now. Devices Expo reports as no
 * longer registered are removed. Returns counts for the scheduler's log.
 */
export async function sendLetterPushes(now: Date = new Date(), fetchImpl: typeof fetch = fetch) {
  const devices = await prisma.pushDevice.findMany({
    select: {
      token: true,
      timeZone: true,
      user: { select: { id: true, proSource: true, proExpiresAt: true, proProductId: true, proInTrial: true, proWillRenew: true, plans: { where: { isActive: true }, take: 1, select: { id: true, weekStartsOn: true, daysPerWeek: true, scheduleMode: true, sessions: { select: { kind: true } } } } } },
    },
  })

  const due: { token: string; userId: string }[] = []
  for (const d of devices) {
    const plan = d.user.plans[0]

    if (!isPro(d.user, now)) continue
    if (!plan || !letterPushDue(now, d.timeZone, plan.weekStartsOn)) continue

    const local = wallClock(now, d.timeZone)
    const thisWeek = startOfWeek(local, plan.weekStartsOn)
    const lastWeek = new Date(thisWeek)
    lastWeek.setDate(lastWeek.getDate() - 7)
    const offset = local.getTime() - now.getTime()
    const from = new Date(lastWeek.getTime() - offset)
    const to = new Date(thisWeek.getTime() - offset)
    const done = await prisma.workoutLog.count({ where: { userId: d.user.id, planId: plan.id, completedAt: { gte: from, lt: to } } })
    const planned = plan.scheduleMode === 'ROTATION' ? plan.daysPerWeek : plan.sessions.filter((s) => s.kind === 'TRAINING').length
    if (done >= letterThreshold(planned)) due.push({ token: d.token, userId: d.user.id })
  }

  if (!due.length) return { checked: devices.length, sent: 0, failed: 0, removed: 0 }
  const tickets = await sendExpoPush(due.map((d) => ({ to: d.token, sound: 'default', ...LETTER_PUSH, data: { ...LETTER_PUSH.data } })), fetchImpl)
  const gone = due.filter((_, i) => tickets[i]?.details?.error === 'DeviceNotRegistered').map((d) => d.token)
  if (gone.length) await prisma.pushDevice.deleteMany({ where: { token: { in: gone } } })
  return {
    checked: devices.length,
    sent: tickets.filter((t) => t.status === 'ok').length,
    failed: tickets.filter((t) => t.status !== 'ok').length,
    removed: gone.length,
  }
}
