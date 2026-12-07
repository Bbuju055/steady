import { connect, type ClientHttp2Session } from 'node:http2'
import { importPKCS8, SignJWT } from 'jose'
import { z } from 'zod'
import { prisma } from '../db/client'

/**
 * Ends the lock-screen rest countdown (an iOS Live Activity) the moment rest runs out.
 *
 * While the phone is locked iOS pauses Steady, so the app can't remove its own countdown at
 * 0:00. The phone sends the
 * activity's push token and how long rest has left, and at 0 this sends Apple an "end" push
 * that removes it. Each pending end is also kept in the database, so a redeploy mid-rest picks
 * it back up (restoreRestEnds at boot). A failed push is tried once more. If it still never
 * lands, the card shows "Rest's over" by itself (its stale view) until the app is opened.
 *
 * Needs APNS_KEY_ID, APNS_PRIVATE_KEY (a .p8 key with Apple Push Notifications enabled) and
 * APNS_TEAM_ID (or APPLE_TEAM_ID). Without them nothing is scheduled.
 */

export const restActivityInput = z
  .object({
    token: z.string().regex(/^[0-9a-f]{32,256}$/i),
    /** Milliseconds of rest left, by the phone's clock, so server and phone clocks never need to agree. */
    endsInMs: z.number().int().min(0).max(30 * 60 * 1000),
    startedAt: z.number().int().positive(),
    endsAt: z.number().int().positive(),
    next: z.string().max(300).default(''),
  })
  .strict()

export type RestActivityInput = z.infer<typeof restActivityInput>

const BUNDLE_ID = () => process.env.APNS_BUNDLE_ID || process.env.APPLE_CLIENT_ID || 'com.example.steady'
const HOST = () => (process.env.APNS_ENV === 'development' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com')

const APPLE_EPOCH = 978_307_200

export function apnsConfigured() {
  return !!(process.env.APNS_KEY_ID && process.env.APNS_PRIVATE_KEY && (process.env.APNS_TEAM_ID || process.env.APPLE_TEAM_ID))
}

/** The "end" push for a rest countdown. content-state must decode as RestAttributes.ContentState. */
export function endPayload(input: Pick<RestActivityInput, 'startedAt' | 'endsAt' | 'next'>, now = Date.now()) {
  const seconds = Math.floor(now / 1000)
  return {
    aps: {
      timestamp: seconds,
      event: 'end',
      'dismissal-date': seconds,
      'content-state': {
        startedAt: input.startedAt / 1000 - APPLE_EPOCH,
        endsAt: input.endsAt / 1000 - APPLE_EPOCH,
        next: input.next,
      },
    },
  }
}

const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; token: string }>()

export type Sender = (token: string, payload: object) => Promise<void>
let sender: Sender = sendToApple

/** For tests. */
export function setSender(next: Sender | null) {
  sender = next ?? sendToApple
}

type Stored = Pick<RestActivityInput, 'startedAt' | 'endsAt' | 'next'>

/** Where pending ends are kept between deploys. */
export interface EndStore {
  save(userKey: string, token: string, fireAt: Date, rest: Stored): Promise<void>
  remove(userKey: string): Promise<void>
  all(): Promise<{ userKey: string; token: string; fireAt: Date; rest: Stored }[]>
}

const dbStore: EndStore = {
  async save(userKey, token, fireAt, rest) {
    const data = { token, fireAt, payload: rest }
    await prisma.restActivityEnd.upsert({ where: { authId: userKey }, create: { authId: userKey, ...data }, update: data })
  },
  async remove(userKey) {
    await prisma.restActivityEnd.deleteMany({ where: { authId: userKey } })
  },
  async all() {
    const rows = await prisma.restActivityEnd.findMany()
    return rows.map((r) => ({ userKey: r.authId, token: r.token, fireAt: r.fireAt, rest: r.payload as Stored }))
  },
}
let store: EndStore = dbStore

/** For tests. */
export function setStore(next: EndStore | null) {
  store = next ?? dbStore
}

const RETRY_MS = 2_000

const RESTORE_GRACE_MS = 10 * 60 * 1000

function arm(userKey: string, token: string, delayMs: number, rest: Stored) {
  const timer = setTimeout(() => {
    pending.delete(userKey)
    store.remove(userKey).catch((error: unknown) => console.warn('Could not clear a sent rest end.', error))
    void send(token, rest)
  }, Math.max(0, delayMs))
  timer.unref?.()
  pending.set(userKey, { timer, token })
}

async function send(token: string, rest: Stored) {
  try {
    await sender(token, endPayload(rest))
  } catch (error) {
    const status = error instanceof ApnsError ? error.status : 0
    if (status !== 0 && status !== 429 && status < 500) {
      console.warn('Could not end the rest Live Activity.', error)
      return
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
    await sender(token, endPayload(rest)).catch((again: unknown) => console.warn('Could not end the rest Live Activity.', again))
  }
}

export function scheduleRestEnd(userKey: string, input: RestActivityInput): { scheduled: boolean } {
  cancelRestEnd(userKey, { keepStored: true })
  if (sender === sendToApple && !apnsConfigured()) return { scheduled: false }
  const rest = { startedAt: input.startedAt, endsAt: input.endsAt, next: input.next }
  arm(userKey, input.token, input.endsInMs, rest)
  store
    .save(userKey, input.token, new Date(Date.now() + input.endsInMs), rest)
    .catch((error: unknown) => console.warn('Could not keep the rest end for after a redeploy.', error))
  return { scheduled: true }
}

/** Rest was skipped or the workout closed: the app ends the countdown itself. */
export function cancelRestEnd(userKey: string, opts: { keepStored?: boolean } = {}): { cancelled: boolean } {
  if (!opts.keepStored) store.remove(userKey).catch((error: unknown) => console.warn('Could not clear a skipped rest end.', error))
  const found = pending.get(userKey)
  if (!found) return { cancelled: false }
  clearTimeout(found.timer)
  pending.delete(userKey)
  return { cancelled: true }
}

/** At boot: re-arm ends a previous deploy was holding; drop ones too old to matter. */
export async function restoreRestEnds(now = Date.now()): Promise<{ restored: number }> {
  if (sender === sendToApple && !apnsConfigured()) return { restored: 0 }
  let restored = 0
  for (const row of await store.all()) {
    if (pending.has(row.userKey)) continue
    if (row.fireAt.getTime() < now - RESTORE_GRACE_MS) {
      await store.remove(row.userKey)
      continue
    }
    arm(row.userKey, row.token, row.fireAt.getTime() - now, row.rest)
    restored++
  }
  return { restored }
}

export class ApnsError extends Error {
  constructor(
    readonly status: number,
    body: string,
  ) {
    super(`APNs ${status}: ${body}`)
  }
}

let jwt: { token: string; at: number } | null = null
async function providerToken() {
  if (jwt && Date.now() - jwt.at < 45 * 60 * 1000) return jwt.token
  const pem = process.env.APNS_PRIVATE_KEY!.replace(/\\n/g, '\n')
  const key = await importPKCS8(pem, 'ES256')
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: process.env.APNS_KEY_ID! })
    .setIssuer((process.env.APNS_TEAM_ID || process.env.APPLE_TEAM_ID)!)
    .setIssuedAt()
    .sign(key)
  jwt = { token, at: Date.now() }
  return token
}

let session: ClientHttp2Session | null = null
function apple() {
  if (session && !session.closed && !session.destroyed) return session
  session = connect(HOST())
  session.on('error', () => (session = null))
  session.on('goaway', () => (session = null))
  session.unref()
  return session
}

async function sendToApple(token: string, payload: object) {
  const auth = await providerToken()
  const body = JSON.stringify(payload)
  await new Promise<void>((resolve, reject) => {
    const req = apple().request({
      ':method': 'POST',
      ':path': `/3/device/${token}`,
      authorization: `bearer ${auth}`,
      'apns-push-type': 'liveactivity',
      'apns-topic': `${BUNDLE_ID()}.push-type.liveactivity`,
      'apns-priority': '10',
      'content-type': 'application/json',
    })
    let status = 0
    let text = ''
    req.setEncoding('utf8')
    req.on('response', (headers) => (status = Number(headers[':status'])))
    req.on('data', (chunk: string) => (text += chunk))
    req.on('end', () => (status === 200 ? resolve() : reject(new ApnsError(status, text))))
    req.on('error', reject)
    req.setTimeout(10_000, () => req.close())
    req.end(body)
  })
}
