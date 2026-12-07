import { StyleSheet, View } from 'react-native'
import type { Plan, Session, WorkoutLog } from '../lib/api'
import { addDays, dateKey, nextSession, slotState, startOfWeek, weekdayThisWeek, weekOrder, weekSlots, type SlotState } from '../lib/schedule'
import { color, radius, space, todayIndex, WEEKDAY_SHORT } from '../lib/theme'
import { Icon } from './Icon'
import { Press, T } from './ui'

/**
 * The week at a glance. Fixed days: seven days starting on the person's own first day.
 * Rotation: the sessions in order, with the next one lit.
 */
export function WeekStrip({ plan, workouts, onPress }: { plan: Pick<Plan, 'sessions' | 'scheduleMode' | 'weekStartsOn' | 'weekMoves' | 'activatedAt'>; workouts: WorkoutLog[]; onPress?: (s: Session) => void }) {
  return plan.scheduleMode === 'ROTATION' ? <RotationStrip plan={plan} workouts={workouts} onPress={onPress} /> : <FixedStrip plan={plan} workouts={workouts} onPress={onPress} />
}

function FixedStrip({ plan, workouts, onPress }: { plan: Pick<Plan, 'sessions' | 'weekStartsOn' | 'weekMoves' | 'activatedAt'>; workouts: WorkoutLog[]; onPress?: (s: Session) => void }) {
  const now = new Date()
  const today = todayIndex()
  const start = startOfWeek(now, plan.weekStartsOn)
  const slots = weekSlots(plan, start, workouts)
  return (
    <View style={styles.row}>
      {weekOrder(plan.weekStartsOn).map((day, i) => {
        const label = WEEKDAY_SHORT[day]
        const date = addDays(start, i)
        const here = slots.filter((s) => s.date && dateKey(s.date) === dateKey(date))

        const rank = (st: SlotState) => ({ today: 0, upcoming: 0, missed: 1, done: 2, skipped: 3, carried: 4, unscheduled: 5, before: 6 })[st]
        const shown = [...here].sort((a, b) => rank(slotState(a, now)) - rank(slotState(b, now)))[0]
        const state = shown ? slotState(shown, now) : null
        const rest = plan.sessions.find((s) => s.kind === 'REST' && weekdayThisWeek(plan, s, now) === day)
        const isToday = day === today
        const extra = here.length > 1
        const words = shown ? `${shown.session.name}${STATE_WORDS[state as SlotState]}${shown.moved ? ', moved this week' : ''}${extra ? `, and ${here.length - 1} more` : ''}` : rest ? 'rest' : 'no session'
        return (
          <Press key={label} disabled={!shown || !onPress} onPress={() => shown && onPress?.(shown.session)} style={styles.day} accessibilityLabel={`${label}: ${words}`}>
            <T v="small" style={{ fontSize: 11, color: isToday ? color.chalk : color.faint }}>{label.slice(0, 1)}</T>
            <Dot
              training={!!shown && state !== 'skipped' && state !== 'carried' && state !== 'before'}
              today={isToday && (state === 'today' || state === 'upcoming')}
              complete={state === 'done'}
              missed={state === 'missed'}
              moved={!!shown?.moved && state !== 'done' && state !== 'missed'}
              text={!shown ? '–' : state === 'carried' ? '→' : state === 'skipped' ? '–' : initial(shown.session.name)}
            />
            {extra ? <View style={styles.extra} /> : null}
          </Press>
        )
      })}
    </View>
  )
}

const STATE_WORDS: Record<SlotState, string> = {
  done: ', done',
  missed: ', missed',
  skipped: ', skipped',
  carried: ', moved to next week',
  today: '',
  upcoming: '',
  unscheduled: '',
  before: ', before your plan began',
}

function RotationStrip({ plan, workouts, onPress }: { plan: Pick<Plan, 'sessions' | 'scheduleMode'>; workouts: WorkoutLog[]; onPress?: (s: Session) => void }) {
  const training = plan.sessions.filter((s) => s.kind !== 'REST').sort((a, b) => a.dayIndex - b.dayIndex)
  const next = nextSession({ ...plan, scheduleMode: 'ROTATION' }, workouts)
  const nextAt = next ? training.indexOf(next) : 0
  return (
    <View>
      <View style={[styles.row, { justifyContent: 'flex-start', gap: space.sm }]}>
        {training.map((s, i) => {
          const isNext = i === nextAt
          return (
            <Press key={s.id} disabled={!onPress} onPress={() => onPress?.(s)} style={styles.day} accessibilityLabel={`${i + 1}: ${s.name}${isNext ? ', up next' : i < nextAt ? ', done this round' : ''}`}>
              <T v="small" style={{ fontSize: 11, color: isNext ? color.chalk : color.faint }}>{i + 1}</T>
              <Dot training today={isNext} complete={i < nextAt} text={initial(s.name)} />
            </Press>
          )
        })}
      </View>
      <View style={styles.loopNote}>
        <Icon name="loop" size={13} tint={color.faint} />
        <T v="small" style={{ fontSize: 12, color: color.faint }}>In order, any day</T>
      </View>
    </View>
  )
}

function Dot({ training, today, complete, text, missed = false, moved = false }: { training: boolean; today: boolean; complete: boolean; text: string; missed?: boolean; moved?: boolean }) {
  return (
    <View style={[styles.dot, training && styles.dotTraining, moved && styles.dotMoved, missed && styles.dotMissed, today && styles.dotToday, complete && styles.dotDone]}>
      {complete ? (
        <Icon name="check" size={14} tint="#0A0A0B" strokeWidth={2.6} />
      ) : (
        <T v="small" style={{ fontSize: 12, color: missed ? color.amber : training ? (today ? '#140600' : color.chalk) : color.faint }}>{text}</T>
      )}
    </View>
  )
}

function initial(name: string) {
  return name.replace(/^day\s*\d+\s*[:—-]?\s*/i, '').trim().slice(0, 1).toUpperCase()
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  day: { alignItems: 'center', gap: space.sm, width: 40 },
  dot: { width: 38, height: 38, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  dotTraining: { backgroundColor: color.raised, borderColor: color.lineStrong },
  dotToday: { backgroundColor: color.ember, borderColor: color.ember },
  dotDone: { backgroundColor: color.sage, borderColor: color.sage },
  // Moved this week only: an ember ring. Missed: an amber dashed ring.
  dotMoved: { borderColor: color.ember, borderWidth: 1.5 },
  dotMissed: { backgroundColor: 'transparent', borderColor: color.amber, borderWidth: 1.5, borderStyle: 'dashed' },
  extra: { position: 'absolute', top: 18, right: 0, width: 7, height: 7, borderRadius: 4, backgroundColor: color.ember, borderWidth: 1.5, borderColor: color.bg },
  loopNote: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: space.md },
})
