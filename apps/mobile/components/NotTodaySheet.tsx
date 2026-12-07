import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated'
import type { Plan, Session, WorkoutLog } from '../lib/api'
import { useBusyDays } from '../lib/calendar'
import { dayContents, dayWord, moveOption, notTodayOptions, pickableDays, shortName, skipOption, type Option } from '../lib/not-today'
import { usePlanEdit } from '../lib/queries'
import { dateKey, slotState, weekdayOf, type Slot } from '../lib/schedule'
import { color, radius, space, WEEKDAY_SHORT } from '../lib/theme'
import { BUSY_HOURS, OPEN_HOURS } from '../lib/week-read/lookahead'
import { Sheet } from './edit'
import { Icon } from './Icon'
import { Button, Press, T } from './ui'

const REASONS = ['Sick', 'Travelling', 'Busy', 'Need the rest'] as const

/**
 * "Not today?" The best way to shift a session is picked and shown in full before anything
 * is saved: what moves where, what the calendar says, and anything worth knowing (a long run of
 * training days, the same muscles two days running). Other days, a swap, or a skip are one tap
 * away. Nothing is ever swapped silently.
 */
export function NotTodaySheet({
  plan,
  workouts,
  slot,
  onClose,
  onSaved,
  onFailed,
}: {
  plan: Plan
  workouts: WorkoutLog[]
  slot: Slot<Session> | null
  onClose: () => void
  /** Called with what was saved, so the screen can say so and offer Undo. */
  onSaved: (option: Option) => void

  onFailed: (message: string) => void
}) {
  const edit = usePlanEdit()
  const busy = useBusyDays().data
  const [chosen, setChosen] = useState<number>(0)
  const [picking, setPicking] = useState(false)
  const [picked, setPicked] = useState<Option | null>(null)
  const [pickError, setPickError] = useState<string | null>(null)
  const [reason, setReason] = useState<string | null>(null)
  const [forKey, setForKey] = useState<string | null>(null)
  const key = slot ? `${slot.session.id}|${slot.weekOf}|${slot.carriedFrom ?? ''}` : null
  if (key !== forKey) {
    setForKey(key)
    setChosen(0)
    setPicking(false)
    setPicked(null)
    setPickError(null)
    setReason(null)
  }

  const now = new Date()
  if (!slot) return <Sheet open={false} onClose={onClose} title=""><View /></Sheet>
  const options = notTodayOptions(plan, workouts, slot, now, busy)

  const ctx = { plan, workouts, now, busy }
  const missed = slotState(slot, now) === 'missed'
  const isToday = slotState(slot, now) === 'today'
  const current = picked ?? options[chosen] ?? null
  const withReason = current?.kind === 'skip' && reason ? skipOption(ctx, slot, reason) : current
  const name = shortName(slot.session.name)

  const save = () => {
    if (!withReason) return
    edit.mutate(withReason.edits, { onSuccess: () => onSaved(withReason), onError: (e) => onFailed(failMessage(e)) })
    onClose()
  }

  const pickDay = (day: Date) => {
    const opt = moveOption(ctx, slot, day, 'day', `Move to ${cap(dayWord(day, now, plan.weekStartsOn))}`)
    if (opt) {
      setPicked(opt)
      setPickError(null)
    } else {
      setPicked(null)
      setPickError(`There’s no rest day after ${dayWord(day, now, plan.weekStartsOn)} for what’s there to slide to. Try a swap or another day.`)
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={isToday ? 'Not today?' : missed ? `Fit in ${name}` : `Move ${name}`}
      footer={
        <View style={{ paddingTop: space.md }}>
          <Button
            label={!withReason ? 'Pick a day' : withReason.kind === 'skip' ? 'Skip it this week' : `Move to ${cap(dayWord(withReason.to as Date, now, plan.weekStartsOn))}`}
            disabled={!withReason || edit.isPending}
            onPress={save}
          />
        </View>
      }
    >
      <View style={{ gap: space.sm }}>
        {options.map((o, i) => {
          const on = !picked && i === chosen
          return (
            <Animated.View key={o.label} layout={LinearTransition.duration(180)}>
              <Press
                onPress={() => {
                  setPicked(null)
                  setPicking(false)
                  setChosen(i)
                }}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${o.label}. ${o.detail}`}
                style={[styles.option, on && styles.optionOn]}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                  <T v="bodyStrong" style={{ flex: 1, color: on ? color.chalk : color.text }}>{o.label}</T>
                  {i === 0 && o.kind !== 'skip' ? <T v="small" style={{ fontSize: 11, color: color.ember }}>BEST</T> : null}
                </View>
                <T v="small" style={{ marginTop: 2 }}>{o.detail}</T>
                {on ? <OptionDetail option={o} now={now} plan={plan} /> : null}
                {on && o.kind === 'skip' ? <ReasonChips value={reason} onChange={setReason} /> : null}
              </Press>
            </Animated.View>
          )
        })}

        <Press onPress={() => setPicking((p) => !p)} accessibilityRole="button" style={[styles.option, picking && styles.optionOn]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <Icon name="calendar" size={16} tint={color.muted} />
            <T v="bodyStrong" style={{ flex: 1 }}>Pick another day</T>
          </View>
          {picking ? (
            <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(120)} style={{ gap: 6, marginTop: space.md }}>
              {pickableDays(now, missed).map((day) => {
                const here = dayContents(plan, workouts, day)
                const hours = busy?.[dateKey(day)]
                const on = !!picked && picked.to !== null && dateKey(picked.to) === dateKey(day)
                const sameAsNow = !!slot.date && dateKey(slot.date) === dateKey(day)
                return (
                  <Press
                    key={dateKey(day)}
                    disabled={sameAsNow}
                    onPress={() => pickDay(day)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    style={[styles.day, on && styles.dayOn, sameAsNow && { opacity: 0.5 }]}
                  >
                    <T v="eyebrow" style={{ width: 64, color: on ? color.ember : color.muted }}>{cap(shortDay(day, now, plan.weekStartsOn))}</T>
                    <T v="body" numberOfLines={1} style={{ flex: 1, color: here.length ? color.text : color.faint }}>
                      {sameAsNow ? `${name} (now)` : here.length ? here.map((s) => shortName(s.session.name)).join(' + ') : 'Rest'}
                    </T>
                    {hours !== undefined && hours >= BUSY_HOURS ? <T v="small" style={{ color: color.amber, fontSize: 12 }}>Packed</T> : hours !== undefined && hours <= OPEN_HOURS ? <T v="small" style={{ color: color.sage, fontSize: 12 }}>Looks open</T> : null}
                  </Press>
                )
              })}
              {pickError ? <T v="small" style={{ color: color.amber, marginTop: space.xs }}>{pickError}</T> : null}
              {picked ? <OptionDetail option={picked} now={now} plan={plan} /> : null}
            </Animated.View>
          ) : null}
        </Press>
      </View>
    </Sheet>
  )
}

/** The whole change, day by day, plus the calendar note and anything worth knowing. */
function OptionDetail({ option, now, plan }: { option: Option; now: Date; plan: Plan }) {
  return (
    <Animated.View entering={FadeIn.duration(160)} style={{ marginTop: space.md, gap: 6 }}>
      {option.changes.map((c) => (
        <View key={`${c.sessionId}${dateKey(c.to)}`} style={styles.change}>
          <T v="bodyStrong" numberOfLines={1} style={{ flex: 1, fontSize: 14 }}>{shortName(c.name)}</T>
          <T v="small" style={{ color: color.faint }}>{c.from ? cap(shortDay(c.from, now, plan.weekStartsOn)) : '–'}</T>
          <Icon name="chevron" size={12} tint={color.faint} />
          <T v="small" style={{ color: color.ember }}>{cap(shortDay(c.to, now, plan.weekStartsOn))}</T>
        </View>
      ))}
      {option.note ? <T v="small" style={{ color: color.sage }}>{option.note}</T> : null}
      {option.warnings.map((w) => (
        <T key={w} v="small" style={{ color: color.amber }}>{w}</T>
      ))}
    </Animated.View>
  )
}

function ReasonChips({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md }}>
      {REASONS.map((r) => {
        const on = value === r
        return (
          <Press key={r} onPress={() => onChange(on ? null : r)} accessibilityRole="checkbox" accessibilityState={{ checked: on }} style={[styles.reason, on && styles.reasonOn]}>
            <T v="small" style={{ color: on ? color.chalk : color.muted, fontSize: 13 }}>{r}</T>
          </Press>
        )
      })}
    </View>
  )
}

/** What to say when a change didn't save; the screen already shows the plan as it was. */
export function failMessage(e: unknown): string {
  const status = (e as { status?: number }).status ?? -1
  if (status === 0) return 'No connection, so nothing changed. Try again when you have signal.'
  return (e as Error).message || 'That didn’t save. Nothing changed.'
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function shortDay(day: Date, now: Date, weekStartsOn: number | null | undefined) {
  const word = dayWord(day, now, weekStartsOn)
  if (word === 'today' || word === 'tomorrow' || word === 'yesterday') return word
  const short = WEEKDAY_SHORT[weekdayOf(day)]
  return word.startsWith('next ') ? `next ${short}` : word.startsWith('last ') ? `last ${short}` : short
}

const styles = StyleSheet.create({
  option: { padding: space.lg, borderRadius: radius.md, backgroundColor: color.raised, borderWidth: 1, borderColor: 'transparent' },
  optionOn: { borderColor: '#FF5B2488', backgroundColor: '#1A1210' },
  day: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.md, borderRadius: radius.sm, backgroundColor: color.surface, borderWidth: 1, borderColor: 'transparent' },
  dayOn: { borderColor: '#FF5B2488' },
  change: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  reason: { paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.lineStrong },
  reasonOn: { backgroundColor: color.emberSoft, borderColor: color.ember },
})
