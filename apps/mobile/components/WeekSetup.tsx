import { StyleSheet, View } from 'react-native'
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated'
import type { Plan, ScheduleMode, Session, Weekday } from '../lib/api'
import { assignWeekdays, isWeekday, weekOrder } from '../lib/schedule'
import { color, radius, space, WEEKDAY_LONG, WEEKDAY_SHORT } from '../lib/theme'
import { FieldLabel } from './edit'
import { Icon, type IconName } from './Icon'
import { Press, T } from './ui'

export interface WeekChoice {
  mode: ScheduleMode
  weekStartsOn: Weekday
  trainingDays: Weekday[]
}

/** The choice as the plan has it now. */
export function currentWeekChoice(plan: Pick<Plan, 'scheduleMode' | 'weekStartsOn' | 'sessions'>): WeekChoice {
  const trainingDays = plan.sessions
    .filter((s) => s.kind !== 'REST' && isWeekday(s.weekday))
    .map((s) => s.weekday as Weekday)
  return { mode: plan.scheduleMode ?? 'FIXED', weekStartsOn: plan.weekStartsOn ?? 0, trainingDays }
}

/**
 * How the person's week runs. Both ways are shown side by side so rotation is always
 * visible as an option, never buried in settings.
 */
type SetupSession = Pick<Session, 'id' | 'name' | 'dayIndex' | 'kind' | 'weekday'>

export function WeekSetup({ plan, value, onChange }: { plan: { sessions: SetupSession[] }; value: WeekChoice; onChange: (v: WeekChoice) => void }) {
  const training = plan.sessions.filter((s) => s.kind !== 'REST').sort((a, b) => a.dayIndex - b.dayIndex)
  const order = weekOrder(value.weekStartsOn)
  const placed = assignWeekdays(plan.sessions, value.trainingDays, value.weekStartsOn)
  const sessionOn = (d: Weekday) => training.find((s) => placed.get(s.id) === d)
  const toggleDay = (d: Weekday) => {
    const has = value.trainingDays.includes(d)
    onChange({ ...value, trainingDays: has ? value.trainingDays.filter((x) => x !== d) : [...value.trainingDays, d] })
  }
  const unplaced = training.length - Math.min(training.length, value.trainingDays.length)

  return (
    <View>
      <View style={{ gap: space.sm }}>
        <ModeCard
          icon="calendar"
          title="Same days every week"
          body="Each session sits on a weekday. Today shows that day's workout."
          on={value.mode === 'FIXED'}
          onPress={() => onChange({ ...value, mode: 'FIXED' })}
        />
        <ModeCard
          icon="loop"
          title="In order, any day"
          body="Do the next session whenever you train. A missed day never breaks the plan."
          on={value.mode === 'ROTATION'}
          onPress={() => onChange({ ...value, mode: 'ROTATION' })}
        />
      </View>

      {value.mode === 'FIXED' ? (
        <Animated.View entering={FadeIn.duration(200)} layout={LinearTransition.springify().damping(20)}>
          <FieldLabel>My week starts on</FieldLabel>
          <DayRow
            days={[0, 1, 2, 3, 4, 5, 6]}
            isOn={(d) => d === value.weekStartsOn}
            onPress={(d) => onChange({ ...value, weekStartsOn: d })}
            labelFor={(d) => `Week starts ${WEEKDAY_LONG[d]}`}
          />

          <FieldLabel>I train on</FieldLabel>
          <DayRow days={order} isOn={(d) => value.trainingDays.includes(d)} onPress={toggleDay} labelFor={(d) => `Train on ${WEEKDAY_LONG[d]}`} />

          <View style={styles.preview}>
            {order.map((d) => {
              const s = sessionOn(d)
              return (
                <View key={d} style={styles.previewRow}>
                  <T v="eyebrow" style={{ width: 40, color: s ? color.chalk : color.faint }}>{WEEKDAY_SHORT[d]}</T>
                  <T v={s ? 'bodyStrong' : 'small'} numberOfLines={1} style={{ flex: 1, color: s ? color.chalk : color.faint }}>{s ? s.name : 'Rest'}</T>
                </View>
              )
            })}
          </View>
          {unplaced > 0 ? (
            <T v="small" style={{ color: color.amber, marginTop: space.sm }}>
              {unplaced} session{unplaced === 1 ? '' : 's'} won't have a day. Pick {unplaced} more day{unplaced === 1 ? '' : 's'}, or switch to "In order, any day".
            </T>
          ) : null}
        </Animated.View>
      ) : (
        <Animated.View entering={FadeIn.duration(200)} style={styles.preview}>
          {training.map((s, i) => (
            <View key={s.id} style={styles.previewRow}>
              <T v="numberSmall" style={{ width: 40, color: color.faint }}>{String(i + 1).padStart(2, '0')}</T>
              <T v="bodyStrong" numberOfLines={1} style={{ flex: 1 }}>{s.name}</T>
            </View>
          ))}
          <T v="small" style={{ marginTop: space.sm }}>Then back to the first. Rest whenever you need.</T>
        </Animated.View>
      )}
    </View>
  )
}

function ModeCard({ icon, title, body, on, onPress }: { icon: IconName; title: string; body: string; on: boolean; onPress: () => void }) {
  return (
    <Press onPress={onPress} accessibilityRole="radio" accessibilityState={{ checked: on }} style={[styles.mode, on && styles.modeOn]}>
      <View style={[styles.modeIcon, on && { backgroundColor: color.emberSoft }]}>
        <Icon name={icon} size={20} tint={on ? color.ember : color.muted} />
      </View>
      <View style={{ flex: 1 }}>
        <T v="bodyStrong">{title}</T>
        <T v="small" style={{ marginTop: 2 }}>{body}</T>
      </View>
      <View style={[styles.radio, on && styles.radioOn]}>{on ? <View style={styles.radioDot} /> : null}</View>
    </Press>
  )
}

function DayRow({ days, isOn, onPress, labelFor }: { days: Weekday[]; isOn: (d: Weekday) => boolean; onPress: (d: Weekday) => void; labelFor: (d: Weekday) => string }) {
  return (
    <View style={styles.dayRow}>
      {days.map((d) => {
        const on = isOn(d)
        return (
          <Press key={d} onPress={() => onPress(d)} accessibilityLabel={labelFor(d)} accessibilityState={{ selected: on }} style={[styles.day, on && styles.dayOn]}>
            <T v="small" style={{ color: on ? '#140600' : color.muted, fontSize: 12 }}>{WEEKDAY_SHORT[d].slice(0, 2)}</T>
          </Press>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  mode: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.md, backgroundColor: color.raised, borderWidth: 1, borderColor: color.line },
  modeOn: { borderColor: '#FF5B2488', backgroundColor: '#1A1210' },
  modeIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: color.surface, alignItems: 'center', justifyContent: 'center' },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: color.lineStrong, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: color.ember },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: color.ember },
  dayRow: { flexDirection: 'row', justifyContent: 'space-between' },
  day: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: color.raised, borderWidth: StyleSheet.hairlineWidth, borderColor: color.lineStrong },
  dayOn: { backgroundColor: color.ember, borderColor: color.ember },
  preview: { marginTop: space.lg, padding: space.md, borderRadius: radius.md, backgroundColor: color.bg, gap: space.xs },
  previewRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
})
