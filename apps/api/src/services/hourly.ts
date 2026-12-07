import { expireUnreadPhotos } from './import/service'
import { sendLetterPushes } from './push'

/** Milliseconds from `now` until the next run, at `minute` past the hour (UTC). */
export function msUntilNextRun(now: Date, minute = 5): number {
  const next = new Date(now)
  next.setUTCMinutes(minute, 0, 0)
  if (next.getTime() <= now.getTime()) next.setUTCHours(next.getUTCHours() + 1)
  return next.getTime() - now.getTime()
}

/**
 * Runs the hourly jobs inside the API process, a few minutes past each hour: the weekly letter
 * push, and deleting any plan photos left unread for an hour. The letter push
 * itself decides who is due (8 AM local on the first day of their plan week), so one run an
 * hour is all it needs. Set HOURLY_JOBS=off to stop it, for example when a second instance runs.
 */
export function startHourlyJobs(): void {
  if (process.env.HOURLY_JOBS === 'off' || process.env.NODE_ENV === 'test') return
  const tick = async () => {
    try {
      const result = await sendLetterPushes()
      if (result.sent || result.failed || result.removed) console.log('letter push', result)
    } catch (error) {
      console.error('letter push failed', error)
    }
    try {
      const deleted = await expireUnreadPhotos()
      if (deleted) console.log('expired plan photos', deleted)
    } catch (error) {
      console.error('photo expiry failed', error)
    } finally {
      setTimeout(tick, msUntilNextRun(new Date())).unref()
    }
  }
  setTimeout(tick, msUntilNextRun(new Date())).unref()
}
