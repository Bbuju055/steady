import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import type { Plan, Session, Weekday } from '../lib/api'
import { usePlanEdit } from '../lib/queries'
import { dateKey, startOfWeek, weekdayThisWeek, weekOrder } from '../lib/schedule'
import { color, radius, space, todayIndex, WEEKDAY_LONG, WEEKDAY_SHORT } from '../lib/theme'
import { FieldLabel, Sheet } from './edit'
import { Button, Press, T } from './ui'

/**
 * Move a session to another weekday for good (the plan's usual week). Whatever sits on the
 * chosen day trades places with it, and the sheet says so in full before saving. Moves for
 * this week only go through "Not today" (NotTodaySheet), which slides instead of swapping.
 */
export function MoveSessionSheet({ plan, session, onClose }: { plan: Plan; session: Session | null; onClose: () => void }) {
  const edit = usePlanEdit()
  const [day, setDay] = useState<Weekday | null>(null)
  const scope = 'always' as 'week' | 'always'
  const [forId, setForId] = useState<string | null>(null)
  if (session && session.id !== forId) {
    setForId(session.id)
    setDay(null)
  }
  if (!session) return <Sheet open={false} onClose={onClose} title=""><View /></Sheet>

  const now = new Date()
  const current = (scope === 'week' ? weekdayThisWeek(plan, session, now) : session.weekday) as Weekday | null
  const occupant = (d: Weekday) =>
    plan.sessions.find((s) => s.id !== session.id && (scope === 'week' ? weekdayThisWeek(plan, s, now) : s.weekday) === d)
  const chosen = day ?? current
  const swapWith = chosen !== null && chosen !== current ? occupant(chosen) : undefined
  const today = todayIndex()

  const save = () => {
    if (chosen === null || chosen === current) return onClose()
    const weekOf = scope === 'week' ? dateKey(startOfWeek(now, plan.weekStartsOn)) : undefined
    edit.mutate([{ type: 'session.move', sessionId: session.id, weekday: chosen, ...(weekOf ? { weekOf } : {}) }])
    onClose()
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={`${session.name}: every week`}
      footer={
        <View style={{ paddingTop: space.md }}>
          <Button label={chosen !== null && chosen !== current ? `Move to ${WEEKDAY_LONG[chosen]}` : 'Pick a day'} disabled={chosen === null || chosen === current} onPress={save} />
        </View>
      }
    >
      <FieldLabel>Its usual day</FieldLabel>
      <View style={{ gap: 6 }}>
        {weekOrder(plan.weekStartsOn).map((d) => {
          const other = occupant(d)
          const here = d === current
          const on = d === chosen
          return (
            <Press key={d} disabled={here} onPress={() => setDay(d)} accessibilityRole="radio" accessibilityState={{ checked: on }} style={[styles.row, on && styles.rowOn, here && { opacity: 0.55 }]}>
              <T v="eyebrow" style={{ width: 44, color: on ? color.ember : d === today ? color.chalk : color.muted }}>{WEEKDAY_SHORT[d]}</T>
              <T v="body" numberOfLines={1} style={{ flex: 1, color: here ? color.chalk : other && other.kind !== 'REST' ? color.text : color.faint }}>
                {here ? `${session.name} (now)` : other ? (other.kind === 'REST' ? 'Rest' : other.name) : 'Free'}
              </T>
            </Press>
          )
        })}
      </View>
      {swapWith && current !== null ? (
        <T v="body" style={{ marginTop: space.md, color: color.amber }}>
          {swapWith.kind === 'REST' ? 'Your rest day' : swapWith.name} moves to {WEEKDAY_LONG[current]} every week, so the two trade places.
        </T>
      ) : null}
    </Sheet>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, borderRadius: radius.sm, backgroundColor: color.raised, borderWidth: 1, borderColor: 'transparent' },
  rowOn: { borderColor: '#FF5B2488', backgroundColor: '#1A1210' },
})
