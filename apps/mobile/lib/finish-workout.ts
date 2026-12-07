import { api, newIdempotencyKey } from './api'
import { saveWorkoutToHealth } from './health'
import { missingFromServer } from './sync-check'
import { isLocalWorkout, useWorkout, type FinishRequest } from './workout-store'

export type FinishResult = { ok: true } | { ok: false; message: string; offline: boolean }

const status = (e: unknown) => (e as { status?: number }).status ?? 0

const passing = (e: unknown) => {
  const s = status(e)
  return s === 0 || s === 401 || s === 408 || s === 429 || s >= 500
}

/**
 * Saves the workout on this phone to the account and closes it: next time's weights, every
 * set the server is missing, then the finish itself, with the time it really ended. Used by
 * the Finish button and again by auto-send for a workout finished with no signal.
 * Nothing on the phone is cleared unless every step worked.
 */
export async function saveFinishedWorkout(req: FinishRequest): Promise<FinishResult> {
  const store = useWorkout.getState
  const kg = req.unit === 'KG'
  if (isLocalWorkout(store().workoutId) && !(await store().ensureStarted())) {
    const { blockedBy: blocked, startFailure } = store()
    if (blocked) return { ok: false, offline: false, message: `${blocked.sessionName} is still open on your account from another start. Discard it from Today, then save again. This workout is safe on your phone.` }
    if (startFailure) return { ok: false, offline: false, message: `Couldn't save the workout: ${startFailure} It is safe on your phone.` }
    return { ok: false, offline: true, message: 'No connection yet. Your workout is safe on your phone.' }
  }
  if (req.targets.length) {
    try {
      await api.setTargets(req.planId, req.targets)
    } catch (e) {
      return { ok: false, offline: passing(e), message: `Couldn't save next time's weights: ${(e as Error).message}` }
    }
  }

  let target = store().workoutId
  if (!target) return { ok: false, offline: false, message: 'This workout is no longer on your phone.' }
  let synced = await ensureSynced(target, req.unit, kg)
  let done = false
  if (synced.state === 'ok') {
    try {
      await api.completeWorkout(target, req.feeling, newIdempotencyKey(), req.endedAt)
      done = true
    } catch (e) {
      if (status(e) !== 404) return { ok: false, offline: passing(e), message: `Couldn't finish the workout: ${(e as Error).message} Your sets are safe on your phone.` }
      synced = { state: 'gone' }
    }
  }
  if (!done && synced.state === 'gone') {
    // The server lost this workout, so sets sent to it went nowhere. Save everything on the
    // phone into a new workout and finish that one.
    try {
      const fresh = await api.startWorkout(req.sessionId, newIdempotencyKey(), store().startedAt ?? undefined, store().startZone ?? undefined)
      store().moveTo(fresh.workoutId, req.unit)
      target = fresh.workoutId
      synced = await ensureSynced(target, req.unit, kg)
      if (synced.state === 'gone') throw new Error('The new workout went missing too.')
      if (synced.state === 'ok') {
        await api.completeWorkout(target, req.feeling, newIdempotencyKey(), req.endedAt)
        done = true
      }
    } catch (e) {
      return { ok: false, offline: passing(e), message: `Couldn't save the workout: ${(e as Error).message} Your sets are safe on your phone.` }
    }
  }
  if (!done) {
    return synced.state === 'waiting' ? { ok: false, offline: synced.offline, message: synced.message } : { ok: false, offline: false, message: 'Your sets are safe on your phone. Try saving again.' }
  }
  const startedAt = store().startedAt
  if (startedAt) {
    await saveWorkoutToHealth(new Date(startedAt), new Date(req.endedAt)).catch((e: unknown) => console.warn('Could not save the workout to Apple Health.', e))
  }
  store().finish()
  return { ok: true }
}

type Synced = { state: 'ok' } | { state: 'gone' } | { state: 'waiting'; message: string; offline: boolean }

async function ensureSynced(id: string, unit: 'LBS' | 'KG', kg: boolean): Promise<Synced> {
  const store = useWorkout.getState
  for (let attempt = 0; attempt < 3; attempt++) {
    await store().flush()
    const unsynced = store().pending.filter((p) => p.workoutId === id).length
    if (unsynced > 0) {
      return { state: 'waiting', offline: true, message: `${unsynced} ${unsynced === 1 ? 'set is' : 'sets are'} saved on your phone but not synced yet.` }
    }
    let detail
    try {
      detail = await api.workoutDetail(id)
    } catch (e) {
      if (status(e) === 404) return { state: 'gone' }
      return { state: 'waiting', offline: passing(e), message: `Couldn't check your sets: ${(e as Error).message} They are safe on your phone.` }
    }
    const { sets, extras, exerciseOf } = store()
    const missing = missingFromServer({ sets, extras, exerciseOf }, detail, kg)
    if (!missing.length) return { state: 'ok' }
    store().requeue(
      missing.map((m) => ({
        key: newIdempotencyKey(),
        kind: m.kind,
        workoutId: id,
        exerciseId: m.exerciseId,
        ...(m.slot ? { slot: m.slot } : {}),
        setNumber: m.setNumber,
        status: m.status,
        reps: m.reps,
        weight: m.weight || undefined,
        unit,
        ...(m.rir !== undefined ? { rir: m.rir } : {}),
        ...(m.extraKind ? { extraKind: m.extraKind } : {}),
      })),
    )
  }
  return { state: 'waiting', offline: false, message: "Some sets couldn't be saved to your account. They are safe on your phone." }
}
