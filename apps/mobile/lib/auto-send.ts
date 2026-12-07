import type { QueryClient } from '@tanstack/react-query'
import { AppState } from 'react-native'
import { ApiError } from './api'
import { saveFinishedWorkout } from './finish-workout'
import { keys } from './queries'
import { useTestOffline } from './test-offline'
import { useWorkout } from './workout-store'

/**
 * Sets logged with no signal wait on the phone. This sends them as soon as the signal is back,
 * without waiting for the next tap: when the app comes to the front, when any request succeeds
 * (proof the network works again), and every half minute while something is waiting.
 * A workout finished with no signal is saved the same way, once its sets are through.
 */
export function startAutoSend(qc: QueryClient): () => void {
  let last = 0
  let saving = false
  const send = () => {
    const { pending, finishLater } = useWorkout.getState()
    if (!pending.length && !finishLater) return
    const now = Date.now()
    if (now - last < 3_000 || saving) return
    last = now
    if (!finishLater) return void useWorkout.getState().flush()
    saving = true
    void saveFinishedWorkout(finishLater)
      .then(async (result) => {
        if (result.ok) {
          await qc.invalidateQueries({ queryKey: keys.context })
          void qc.invalidateQueries({ queryKey: ['progress'] })
          void qc.invalidateQueries({ queryKey: ['history'] })
          return
        }
        // Still waiting: keep the request, and say why on Today when it isn't just the signal.
        const still = useWorkout.getState().finishLater
        if (still) useWorkout.getState().setFinishLater({ ...still, lastError: result.offline ? undefined : result.message })
      })
      .finally(() => {
        saving = false
      })
  }
  // What failed for want of signal (Pro, the coach, history) loads again once the signal is back,
  // so nothing keeps showing the offline answer, like an upsell to someone who has Pro.
  let lastReload = 0
  const reload = () => {
    const now = Date.now()
    if (now - lastReload < 5_000) return
    lastReload = now
    void qc.refetchQueries({ predicate: (q) => q.state.status === 'error' && q.state.error instanceof ApiError && q.state.error.code === 'OFFLINE' })
  }
  const back = () => {
    send()
    reload()
  }
  const app = AppState.addEventListener('change', (state) => state === 'active' && back())
  const queries = qc.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'success') back()
  })
  const testSwitch = useTestOffline.subscribe((s, prev) => prev.on && !s.on && back())
  const timer = setInterval(send, 30_000)
  return () => {
    app.remove()
    queries()
    testSwitch()
    clearInterval(timer)
  }
}
