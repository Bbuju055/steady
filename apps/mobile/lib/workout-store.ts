import AsyncStorage from '@react-native-async-storage/async-storage'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { api, deviceTimeZone, newIdempotencyKey, openWorkoutOf, type OpenWorkout, type Session, type WorkoutDetail } from './api'
import { fromKg } from './units'
import { canSend } from './phone-owner'
import { cleanSaved, safeNumber } from './safe-number'

/**
 * Gym-mode state. Every set is saved on the phone first and sent to the API in
 * the background, so a dead zone in the gym never loses a set. Pending calls
 * carry idempotency keys, so retries never double-log.
 *
 * The session is copied in when the workout starts, so the workout keeps its exercises
 * while the plan is edited (Plan tab, coach, Claude) and opens with no signal. Sets are
 * kept per plan row (`slot`, the sessionExerciseId), so an exercise listed twice in one
 * session keeps two lists. A workout started with no signal has a local id until the
 * server hears about it; its calls wait and then move over to the real id.
 */

export interface LocalSet {
  weight: number
  reps: number
  status: 'done' | 'skipped'
  at: string

  rir?: number
}

/** A warm-up or drop set: logged, but never counted as a working set. */
export interface ExtraSet {
  kind: 'warmup' | 'drop'
  weight: number
  reps: number
  at: string
}

/** A change waiting to reach the server, oldest first. Older saved queues have no `kind`: they are logs. */
export interface PendingCall {
  key: string
  kind?: 'log' | 'correct' | 'remove' | 'discard' | 'extra' | 'remove_extra'

  extraKind?: 'warmup' | 'drop'
  rir?: number
  workoutId: string
  exerciseId: string

  slot?: string
  setNumber: number
  status: 'done' | 'skipped'
  reps?: number
  weight?: number
  unit: 'LBS' | 'KG'
  /** When the set was done, so a set sent later keeps its real time. Older queued calls have none. */
  at?: string
}

/** Ids of workouts that exist only on this phone so far (started with no signal). */
export const LOCAL_PREFIX = 'local-'
export const isLocalWorkout = (id: string | null | undefined) => !!id && id.startsWith(LOCAL_PREFIX)

/** The key a plan row's sets live under. */
export const slotOf = (item: { id: string }) => item.id

/** A workout finished with no signal, waiting to be saved once the phone is back online. */
export interface FinishRequest {
  sessionId: string
  planId: string
  feeling?: 'EASY' | 'RIGHT' | 'HARD'

  targets: { sessionExerciseId: string; weightKg: number }[]
  unit: 'LBS' | 'KG'
  /** When the person tapped Save, so the workout keeps its real length. */
  endedAt: string
  /** Why the last try didn't go through, shown on Today. */
  lastError?: string
}

export interface WorkoutState {
  workoutId: string | null
  sessionId: string | null
  startedAt: string | null
  /** The phone's time zone when it started, so a workout begun offline still counts on its own day. */
  startZone: string | null

  session: Session | null

  startKey: string | null

  keyed: 'slot' | null

  exerciseOf: Record<string, string>

  sets: Record<string, LocalSet[]>

  extras: Record<string, ExtraSet[]>

  lastWeight: Record<string, number>
  /** Ask "how many more could you do?" after each working set. Off until the person turns it on. */
  askEffort: boolean
  setAskEffort: (on: boolean) => void
  logExtra: (input: { exerciseId: string; slot?: string; kind: 'warmup' | 'drop'; weight: number; reps: number; unit: 'LBS' | 'KG' }) => void

  undoExtra: (slot: string) => void
  cursor: number
  pending: PendingCall[]
  restEndsAt: number | null

  begin: (workoutId: string, session: Session | string, startKey?: string) => void

  adopt: (session: Session) => void
  setCursor: (i: number) => void
  /**
   * Log a working set. `cursor` moves the workout on in the same update, so there is never a
   * moment where the screen shows a finished exercise and a tap goes nowhere.
   */
  logSet: (input: { exerciseId: string; slot?: string; weight: number; reps: number; status?: 'done' | 'skipped'; unit: 'LBS' | 'KG'; restSeconds: number; rir?: number; cursor?: number }) => void

  undoLastSet: (slot: string) => void

  editSet: (slot: string, setNumber: number, weight: number, reps: number, unit: 'LBS' | 'KG') => void

  discard: () => void
  startRest: (seconds: number) => void
  addRest: (seconds: number) => void
  endRest: () => void

  flush: () => Promise<void>

  requeue: (calls: PendingCall[]) => void

  moveTo: (workoutId: string, unit: 'LBS' | 'KG') => void
  finish: () => void
  /**
   * Fill this phone's empty workout with what the server already holds for it (picked up on
   * another phone, or after a reinstall), so new sets continue from there instead of
   * overwriting set 1. Does nothing when this phone already has sets for it.
   */
  seed: (detail: Pick<WorkoutDetail, 'id' | 'exercises'>, unit: 'LBS' | 'KG') => void

  ensureStarted: () => Promise<boolean>
  /** Set when the server refused to start this phone's offline workout because another one is open. */
  blockedBy: OpenWorkout | null
  /** Why the server refused to start this phone's offline workout, when it isn't the signal. */
  startFailure: string | null

  finishLater: FinishRequest | null
  setFinishLater: (req: FinishRequest | null) => void
}

let flushing = false

/** Everything about the current workout, emptied (last weights and settings stay). */
const cleared = {
  workoutId: null, sessionId: null, startedAt: null, startZone: null, session: null, startKey: null, keyed: null, exerciseOf: {},
  sets: {}, extras: {}, cursor: 0, restEndsAt: null, blockedBy: null, startFailure: null, finishLater: null,
} as const satisfies Partial<WorkoutState>
let running: Promise<void> | null = null

/** Failures that can clear up on their own, so the queued call should wait, not be dropped. */
export function isRetryable(status: number) {
  return status === 0 || status === 401 || status === 408 || status === 429 || status >= 500
}

export const useWorkout = create<WorkoutState>()(
  persist(
    (set, get) => {
      /**
       * A workout begun with no signal gets its real id here, before any of its sets go out.
       * Returns false while it can't (still offline), so its calls wait.
       */
      async function startOnServer(fresh = false): Promise<boolean> {
        if (!canSend()) return false
        const { workoutId: local, sessionId, startKey, startedAt, startZone } = get()
        if (!isLocalWorkout(local) || !sessionId) return true
        try {
          const started = await api.startWorkout(sessionId, startKey ?? local!.slice(LOCAL_PREFIX.length), startedAt ?? undefined, startZone ?? undefined)
          set((s) => ({
            workoutId: s.workoutId === local ? started.workoutId : s.workoutId,
            pending: s.pending.map((c) => (c.workoutId === local ? { ...c, workoutId: started.workoutId } : c)),
            startFailure: null,
          }))
          return true
        } catch (error) {
          // Another workout is open on the account with sets in it: keep everything here and let
          // the workout screen ask what to do.
          const open = openWorkoutOf(error)
          if (open) {
            set({ blockedBy: open })
            return false
          }
          const { status, code } = error as { status?: number; code?: string }

          if (code === 'IDEMPOTENCY_CONFLICT' && !fresh) {
            set({ startKey: newIdempotencyKey() })
            return startOnServer(true)
          }
          // A refusal that waiting won't fix is kept, so the phone can say so instead of
          // blaming the signal. Anything retryable just waits.
          set({ startFailure: isRetryable(status ?? 0) ? null : (error as Error).message })
          return false
        }
      }

      const exerciseFor = (slot: string) => get().exerciseOf[slot] ?? slot
      /** Only send a slot the server can use: a real plan row, not a legacy exerciseId key. */
      const slotField = (slot: string) => (get().exerciseOf[slot] && get().exerciseOf[slot] !== slot ? { slot } : {})

      async function sendQueue() {
        // Wait until the phone knows this queue belongs to the signed-in account.
        if (!canSend()) return
        flushing = true
        try {
          while (get().pending.length) {
            const call = get().pending[0]
            if (isLocalWorkout(call.workoutId)) {
              if (call.workoutId !== get().workoutId) {
                // A local workout that is gone from this phone (discarded) never reached the server.
                set((s) => ({ pending: s.pending.filter((c) => c.workoutId !== call.workoutId) }))
                continue
              }
              if (!(await startOnServer())) break
              continue
            }
            try {
              const kind = call.kind ?? 'log'
              const slot = call.slot ? { slot: call.slot } : {}
              const set = { exerciseId: call.exerciseId, ...slot, setNumber: call.setNumber, idempotencyKey: call.key }
              if (kind === 'log') await api.logSet(call.workoutId, { ...set, status: call.status, reps: call.reps, weight: call.weight, unit: call.unit, rir: call.rir, loggedAt: call.at })
              else if (kind === 'correct') await api.correctSet(call.workoutId, { ...set, status: call.status, reps: call.reps, weight: call.weight, unit: call.unit })
              else if (kind === 'remove') await api.removeSet(call.workoutId, set)
              else if (kind === 'extra') await api.logExtraSet(call.workoutId, { exerciseId: call.exerciseId, ...slot, kind: call.extraKind ?? 'warmup', reps: call.reps ?? 0, weight: call.weight, unit: call.unit, loggedAt: call.at, idempotencyKey: call.key })
              else if (kind === 'remove_extra') await api.removeExtraSet(call.workoutId, { exerciseId: call.exerciseId, ...slot, idempotencyKey: call.key })
              else await api.discardWorkout(call.workoutId, call.key)
            } catch (error) {
              // Keep it queued and try again later when the failure can clear up on its own:
              // offline (0), an expired sign-in (401, refreshed on the next try), a timeout
              // (408), rate limiting (429) or server trouble (5xx). Dropping on 401 lost sets
              // when a session expired mid-workout.
              const status = (error as { status?: number }).status ?? 0
              if (isRetryable(status)) break
              // Any other 4xx will never succeed; drop it so the queue keeps moving.
            }

            set((s) => ({ pending: s.pending.filter((c) => c.key !== call.key) }))
          }
        } finally {
          flushing = false
        }
      }

      return {
        workoutId: null,
        sessionId: null,
        startedAt: null,
        startZone: null,
        session: null,
        startKey: null,
        keyed: null,
        exerciseOf: {},
        sets: {},
        extras: {},
        lastWeight: {},
        askEffort: false,
        cursor: 0,
        pending: [],
        restEndsAt: null,
        blockedBy: null,
        startFailure: null,
        finishLater: null,
        begin: (workoutId, sessionOrId, startKey) => {
          const session = typeof sessionOrId === 'string' ? null : sessionOrId
          const sessionId = typeof sessionOrId === 'string' ? sessionOrId : sessionOrId.id
          const now = get()
          if (now.workoutId === workoutId) {
            if (session && !now.session) get().adopt(session)
            return
          }

          if (isLocalWorkout(now.workoutId) && now.sessionId === sessionId) {
            set((s) => ({ workoutId, pending: s.pending.map((c) => (c.workoutId === now.workoutId ? { ...c, workoutId } : c)), blockedBy: null }))
            return
          }
          const exerciseOf = session ? Object.fromEntries(session.exercises.map((e) => [slotOf(e), e.exerciseId])) : {}
          set({
            workoutId, sessionId, startedAt: new Date().toISOString(), startZone: deviceTimeZone(), session, startKey: startKey ?? null, keyed: 'slot', exerciseOf,
            sets: {}, extras: {}, cursor: 0, restEndsAt: null, blockedBy: null,
          })
        },
        adopt: (session) => {
          const { sets, extras, keyed, exerciseOf } = get()
          if (keyed === 'slot') {
            set({ session, exerciseOf: { ...Object.fromEntries(session.exercises.map((e) => [slotOf(e), e.exerciseId])), ...exerciseOf } })
            return
          }

          const first = new Map<string, string>()
          for (const e of session.exercises) if (!first.has(e.exerciseId)) first.set(e.exerciseId, slotOf(e))
          const rekey = <T,>(m: Record<string, T>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [first.get(k) ?? k, v]))
          const map: Record<string, string> = {}
          for (const e of session.exercises) map[slotOf(e)] = e.exerciseId
          // Keys with no row left (exercise gone from the plan) keep their exerciseId as the key.
          for (const k of [...Object.keys(sets), ...Object.keys(extras)]) if (!first.has(k) && !map[k]) map[k] = k
          set({ session, keyed: 'slot', exerciseOf: map, sets: rekey(sets), extras: rekey(extras) })
        },
        setAskEffort: (askEffort) => set({ askEffort }),
        logExtra: ({ exerciseId, slot = exerciseId, kind, weight: w, reps: r, unit }) => {
          const weight = safeNumber(w)
          const reps = safeNumber(r)
          const { workoutId, extras, pending, exerciseOf } = get()
          if (!workoutId) return
          if (!exerciseOf[slot]) set({ exerciseOf: { ...exerciseOf, [slot]: exerciseId } })
          const at = new Date().toISOString()
          set({
            extras: { ...extras, [slot]: [...(extras[slot] ?? []), { kind, weight, reps, at }] },
            pending: [...pending, { key: newIdempotencyKey(), kind: 'extra', extraKind: kind, workoutId, exerciseId, ...slotField(slot), setNumber: 0, status: 'done', reps, weight: weight || undefined, unit, at }],
          })
          void get().flush()
        },
        undoExtra: (slot) => {
          const { workoutId, extras, pending } = get()
          const list = extras[slot] ?? []
          if (!workoutId || !list.length) return
          const exerciseId = exerciseFor(slot)
          const mine = (c: PendingCall) => c.exerciseId === exerciseId && (c.slot ?? slot) === slot

          let queued = -1
          for (let i = pending.length - 1; i >= 0; i--) if (pending[i].kind === 'extra' && pending[i].workoutId === workoutId && mine(pending[i])) { queued = i; break }
          const nextPending =
            queued >= 0 && !(flushing && queued === 0)
              ? pending.filter((_, i) => i !== queued)
              : [...pending, { key: newIdempotencyKey(), kind: 'remove_extra' as const, workoutId, exerciseId, ...slotField(slot), setNumber: 0, status: 'done' as const, unit: 'LBS' as const }]
          set({ extras: { ...extras, [slot]: list.slice(0, -1) }, pending: nextPending })
          void get().flush()
        },
        setCursor: (cursor) => set({ cursor }),
        logSet: ({ exerciseId, slot = exerciseId, weight: w, reps: r, status = 'done', unit, restSeconds, rir, cursor }) => {
          const weight = safeNumber(w)
          const reps = safeNumber(r)
          const { workoutId, sets, pending, lastWeight, exerciseOf } = get()
          if (!workoutId) return
          if (!exerciseOf[slot]) set({ exerciseOf: { ...exerciseOf, [slot]: exerciseId } })
          const at = new Date().toISOString()
          const list = [...(sets[slot] ?? []), { weight, reps, status, at, ...(rir !== undefined ? { rir } : {}) }]
          set({
            sets: { ...sets, [slot]: list },
            // Last weights stay per exercise: they carry across workouts and plans.
            lastWeight: status === 'done' && weight > 0 ? { ...lastWeight, [exerciseId]: weight } : lastWeight,
            pending: [...pending, { key: newIdempotencyKey(), workoutId, exerciseId, ...slotField(slot), setNumber: list.length, status, reps, weight: weight || undefined, unit, at, ...(rir !== undefined ? { rir } : {}) }],
            restEndsAt: restSeconds > 0 ? Date.now() + restSeconds * 1000 : null,
            ...(cursor !== undefined ? { cursor } : {}),
          })
          void get().flush()
        },
        undoLastSet: (slot) => {
          const { workoutId, sets, pending } = get()
          const list = sets[slot] ?? []
          if (!workoutId || !list.length) return
          const setNumber = list.length
          const exerciseId = exerciseFor(slot)
          const mine = (c: PendingCall) => c.exerciseId === exerciseId && (c.slot ?? slot) === slot && c.setNumber === setNumber
          // Still waiting to be sent? Then just never send it. Otherwise ask the server to remove it.
          const queued = pending.findIndex((c) => (c.kind ?? 'log') === 'log' && c.workoutId === workoutId && mine(c))
          const nextPending =
            queued >= 0 && !(flushing && queued === 0)
              ? pending.filter((c, i) => i !== queued && !(c.kind === 'correct' && mine(c)))
              : [...pending, { key: newIdempotencyKey(), kind: 'remove' as const, workoutId, exerciseId, ...slotField(slot), setNumber, status: 'done' as const, unit: 'LBS' as const }]
          set({ sets: { ...sets, [slot]: list.slice(0, -1) }, pending: nextPending, restEndsAt: null })
          void get().flush()
        },
        editSet: (slot, setNumber, w, r, unit) => {
          const weight = safeNumber(w)
          const reps = safeNumber(r)
          const { workoutId, sets, pending } = get()
          const list = sets[slot] ?? []
          if (!workoutId || !list[setNumber - 1]) return
          const updated = list.map((s, i) => (i === setNumber - 1 ? { ...s, weight, reps } : s))
          set({
            sets: { ...sets, [slot]: updated },
            pending: [...pending, { key: newIdempotencyKey(), kind: 'correct', workoutId, exerciseId: exerciseFor(slot), ...slotField(slot), setNumber, status: list[setNumber - 1].status, reps, weight: weight || undefined, unit }],
          })
          void get().flush()
        },
        discard: () => {
          const { workoutId, pending } = get()
          if (!workoutId) return
          // Nothing else for this workout needs sending once it is thrown away. A workout that
          // never reached the server needs no call at all.
          const others = pending.filter((c) => c.workoutId !== workoutId)
          set({
            ...cleared,
            pending: isLocalWorkout(workoutId) ? others : [...others, { key: newIdempotencyKey(), kind: 'discard', workoutId, exerciseId: '', setNumber: 0, status: 'done', unit: 'LBS' }],
          })
          void get().flush()
        },
        startRest: (seconds) => set({ restEndsAt: Date.now() + seconds * 1000 }),
        addRest: (seconds) => set((s) => ({ restEndsAt: Math.max(s.restEndsAt ?? 0, Date.now()) + seconds * 1000 })),
        endRest: () => set({ restEndsAt: null }),
        // Only one flush runs at a time. A second caller waits for it and then sends whatever
        // was queued meanwhile, so `await flush()` really means "sent, or can't be sent now".
        flush: () => {
          if (running) return running.then(() => (get().pending.length && !running ? get().flush() : undefined))
          running = sendQueue().finally(() => {
            running = null
          })
          return running
        },
        requeue: (calls) => {
          if (!calls.length) return
          set((s) => ({ pending: [...s.pending, ...calls] }))
          void get().flush()
        },
        moveTo: (next, unit) => {
          const { workoutId, sets, extras, pending } = get()
          const calls: PendingCall[] = []
          for (const [slot, list] of Object.entries(extras)) {
            for (const x of list) calls.push({ key: newIdempotencyKey(), kind: 'extra', extraKind: x.kind, workoutId: next, exerciseId: exerciseFor(slot), ...slotField(slot), setNumber: 0, status: 'done', reps: x.reps, weight: x.weight || undefined, unit, at: x.at })
          }
          for (const [slot, list] of Object.entries(sets)) {
            list.forEach((x, i) =>
              calls.push({ key: newIdempotencyKey(), workoutId: next, exerciseId: exerciseFor(slot), ...slotField(slot), setNumber: i + 1, status: x.status, reps: x.reps, weight: x.weight || undefined, unit, at: x.at, ...(x.rir !== undefined ? { rir: x.rir } : {}) }),
            )
          }
          set({ workoutId: next, startKey: null, blockedBy: null, pending: [...pending.filter((c) => c.workoutId !== workoutId), ...calls] })
        },
        finish: () => set(cleared),
        seed: (detail, unit) => {
          const { workoutId, session, sets, extras } = get()
          if (workoutId !== detail.id || Object.values(sets).some((l) => l.length) || Object.values(extras).some((l) => l.length)) return
          const kg = unit === 'KG'
          const rows = session?.exercises ?? []
          const used = new Set<string>()
          const slotFor = (exerciseId: string, slot?: string) => {
            if (slot && rows.some((r) => r.id === slot)) return slot
            const row = rows.find((r) => r.exerciseId === exerciseId && !used.has(r.id))
            return row ? row.id : exerciseId
          }
          const nextSets: Record<string, LocalSet[]> = {}
          const nextExtras: Record<string, ExtraSet[]> = {}
          const map: Record<string, string> = { ...get().exerciseOf }
          for (const log of detail.exercises) {
            const slot = slotFor(log.exerciseId, log.slot)
            used.add(slot)
            map[slot] = log.exerciseId
            const at = new Date().toISOString()
            // A set the server is missing in the middle stays in its place as skipped, so numbers line up.
            const list = log.sets.map((x): LocalSet => (x ? { weight: fromKg(x.weightKg, kg), reps: x.reps, status: x.status === 'skipped' ? 'skipped' : 'done', at, ...(x.rir !== undefined ? { rir: x.rir } : {}) } : { weight: 0, reps: 0, status: 'skipped', at }))
            if (list.length) nextSets[slot] = list
            const xs = log.extraSets.filter((x) => x.kind === 'warmup' || x.kind === 'drop').map((x): ExtraSet => ({ kind: x.kind as 'warmup' | 'drop', weight: fromKg(x.weightKg, kg), reps: x.reps, at }))
            if (xs.length) nextExtras[slot] = xs
          }
          if (!Object.keys(nextSets).length && !Object.keys(nextExtras).length) return

          const cursor = Math.max(0, rows.findIndex((r) => (nextSets[r.id]?.length ?? 0) < r.sets))
          set({ sets: nextSets, extras: nextExtras, exerciseOf: map, cursor })
        },
        ensureStarted: () => startOnServer(),
        setFinishLater: (req) => set({ finishLater: req }),
      }
    },
    {
      name: 'steady.workout.v1',
      storage: createJSONStorage(() => AsyncStorage),
      // A set saved with a bad weight is dropped on load, so the workout opens again.
      merge: (saved, current) => ({ ...current, ...cleanSaved((saved ?? {}) as Partial<WorkoutState>) }),
      partialize: (s) => ({
        workoutId: s.workoutId, sessionId: s.sessionId, startedAt: s.startedAt, startZone: s.startZone, session: s.session, startKey: s.startKey, keyed: s.keyed, exerciseOf: s.exerciseOf,
        sets: s.sets, extras: s.extras, lastWeight: s.lastWeight, askEffort: s.askEffort, cursor: s.cursor, pending: s.pending, finishLater: s.finishLater,
      }),
    }
  )
)
