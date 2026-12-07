import { shortSession } from '../../../../supabase/functions/read-week/voice'
import type { Facts, Signal, SignalKind } from './signals'

/**
 * Hand-written lines for every signal, in Steady's voice. Shown when the model is unavailable,
 * over its limit, offline, in the demo, or when its line fails the voice check. Every template
 * passes that same check (templates.test.ts).
 */

const s = (f: Facts, k: string) => (k === 'session' ? shortSession(String(f[k] ?? '')) : String(f[k] ?? ''))
const n = (f: Facts, k: string) => Number(f[k] ?? 0)
const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)

const TEMPLATES: Record<SignalKind, (f: Facts) => string> = {
  post_record: (f) => `${s(f, 'lift')}: ${s(f, 'weight')} ${s(f, 'unit')} for ${s(f, 'reps')}, your best yet. That isn't luck.`,
  post_climb: (f) => `${s(f, 'lift')} went from ${s(f, 'from')} to ${s(f, 'to')} ${s(f, 'unit')} in ${n(f, 'weeks')} ${plural(n(f, 'weeks'), 'week', 'weeks')}. That's the plan doing its job.`,
  post_easy_again: (f) => `${s(f, 'session')} felt easy twice in a row. Next time, the weights should go up.`,
  post_week_complete: (f) => `That's all ${n(f, 'planned')} sessions this week. The rest days are part of it now.`,
  post_hard: (f) =>
    n(f, 'hardInTwoWeeks') >= 3
      ? `Another hard one. That's ${n(f, 'hardInTwoWeeks')} in two weeks, which is worth watching.`
      : `${s(f, 'session')} took more out of you today. One hard day is information, not a trend.`,
  post_baseline: (f) =>
    f.lift
      ? `First ${s(f, 'session')} logged, with ${s(f, 'lift')} at ${s(f, 'weight')} ${s(f, 'unit')} for ${s(f, 'reps')}. Next time builds from these numbers.`
      : `First ${s(f, 'session')} logged. Next time builds from today's numbers.`,
  pre_first: (f) =>
    f.firstLift
      ? `First ${s(f, 'session')}, so today sets your starting weights. On ${s(f, 'firstLift')} and after, pick loads that leave two reps to spare.`
      : `First ${s(f, 'session')} session, about ${n(f, 'minutes')} minutes. Pick weights you could do a couple more reps with.`,
  pre_comeback: (f) => `${n(f, 'daysAway')} days since your last session. Start ${s(f, 'session')} a little lighter and let the first sets tell you where you are.`,
  pre_stall: (f) =>
    f.alternative
      ? `${s(f, 'lift')} has sat at ${s(f, 'weight')} ${s(f, 'unit')} for ${n(f, 'weeks')} weeks. Your plan says that's when to try ${s(f, 'alternative')}.`
      : `${s(f, 'lift')} has sat at ${s(f, 'weight')} ${s(f, 'unit')} for ${n(f, 'weeks')} weeks. Try a slower lowering today and see if the reps come.`,
  pre_add_weight: (f) =>
    n(f, 'othersDue') > 0
      ? `${s(f, 'lift')} goes up to ${s(f, 'to')} ${s(f, 'unit')} today, and it's not the only lift that earned it.`
      : `${s(f, 'lift')} goes up to ${s(f, 'to')} ${s(f, 'unit')} today. You hit every rep last time.`,
  pre_watch: (f) =>
    f.lastReps == null
      ? `${s(f, 'lift')} is on today, the first time since you asked me to watch it. Today's sets are the numbers it's followed from.`
      : f.lastWeight != null && f.today != null
        ? `${s(f, 'lift')}, the lift you're watching: ${s(f, 'lastWeight')} ${s(f, 'unit')} for ${s(f, 'lastReps')} last time. Today ${s(f, 'today')} ${s(f, 'unit')}${f.repsTop != null ? `, aiming for ${s(f, 'repsTop')} on every set` : ''}.`
        : `${s(f, 'lift')}, the lift you're watching: ${s(f, 'lastReps')} reps last time. Today is the next mark.`,
  post_watch: (f) =>
    f.previousReps == null
      ? `${s(f, 'lift')} logged${f.weight != null ? ` at ${s(f, 'weight')} ${s(f, 'unit')}` : ''}, ${s(f, 'reps')}. That's where watching it starts.`
      : f.weight != null && f.previousWeight != null && n(f, 'weight') !== n(f, 'previousWeight')
        ? `${s(f, 'lift')}: ${s(f, 'weight')} ${s(f, 'unit')} for ${s(f, 'reps')}, against ${s(f, 'previousWeight')} for ${s(f, 'previousReps')} last time.`
        : `${s(f, 'lift')}: ${s(f, 'reps')} today against ${s(f, 'previousReps')} last time${f.weight != null && n(f, 'weight') === n(f, 'previousWeight') ? `, both at ${s(f, 'weight')} ${s(f, 'unit')}` : ''}.`,
  pre_last_hard: (f) => `${s(f, 'session')} was hard last time. Same weights today, and see if it moves easier.`,
  pre_readiness_low: (f) => `Your sleep and heart numbers both sit below your usual today. ${s(f, 'session')} still works with one set fewer on each lift.`,
  pre_short_sleep: (f) => `${s(f, 'sleepHours')} hours of sleep against your usual ${s(f, 'usualSleepHours')}. ${s(f, 'session')} as planned, and let the first sets tell you how it's going.`,
  rest_week_done: (f) => `All ${n(f, 'planned')} sessions done this week. Nothing left to prove until the next one.`,
  rest_busy_tomorrow: (f) =>
    f.openDay
      ? `${s(f, 'session')} is tomorrow, on a day with ${n(f, 'busyHours')} hours booked. ${s(f, 'openDay')} is clear if you'd rather move it.`
      : `${s(f, 'session')} is tomorrow, on a day with ${n(f, 'busyHours')} hours booked. Worth deciding tonight when it fits.`,
  rest_next_tomorrow: (f) => `${s(f, 'session')} tomorrow. Today counts too: it's where tomorrow's sets come from.`,
}

export function templateLine(signal: Signal): string {
  return TEMPLATES[signal.kind](signal.facts)
}
