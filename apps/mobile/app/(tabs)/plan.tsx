import { useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated'
import { NestedReorderableList, useIsActive, useReorderableDrag } from 'react-native-reorderable-list'
import { NameField, Sheet } from '../../components/edit'
import { FromClaude } from '../../components/FromClaude'
import { Icon, type IconName } from '../../components/Icon'
import { MoveSessionSheet } from '../../components/MoveSessionSheet'
import { NotTodaySheet } from '../../components/NotTodaySheet'
import { PlansSheet } from '../../components/PlansSheet'
import { ReorderSheet } from '../../components/ReorderSheet'
import { Button, Card, Chip, Divider, ErrorState, Press, Rise, Screen, Spinner, T, tap } from '../../components/ui'
import { currentWeekChoice, WeekSetup, type WeekChoice } from '../../components/WeekSetup'
import type { Plan, Session } from '../../lib/api'
import { useMe, usePlanEdit, useToolContext, useUndoDepth, useUndoPlanEdit } from '../../lib/queries'
import { useHasPro, useOpenPro } from '../../lib/pro'
import { addDays, dateKey, slotState, startOfWeek, thisWeekSlots, weekdayOf, weekPosition, type Slot } from '../../lib/schedule'
import { color, radius, space, todayIndex, WEEKDAY_LONG, WEEKDAY_SHORT } from '../../lib/theme'

export default function PlanScreen() {
  const router = useRouter()
  const openPro = useOpenPro()
  const hasPro = useHasPro()
  const me = useMe()
  const { data, isLoading, error, refetch } = useToolContext()
  const edit = usePlanEdit()
  const undo = useUndoPlanEdit()
  const undoDepth = useUndoDepth(data?.activePlan?.id)
  const [weekOpen, setWeekOpen] = useState(false)
  const [moving, setMoving] = useState<Slot<Session> | null>(null)
  const [moveError, setMoveError] = useState<string | null>(null)
  const [movingAlways, setMovingAlways] = useState<Session | null>(null)
  const [reordering, setReordering] = useState(false)
  const [plansOpen, setPlansOpen] = useState(false)
  // Edit mode, as on the day screen: one Edit at the top right turns this page editable in
  // place. Every change saves as it is made, so Done only leaves the mode.
  const [editing, setEditing] = useState(false)
  if (isLoading) return <Spinner />
  if (error && !data) return <Screen><ErrorState message={(error as Error).message} onRetry={refetch} /></Screen>
  const plan = data?.activePlan
  if (!plan) {
    return (
      <Screen>
        <T v="title">No plan yet</T>
        <T v="body" style={{ color: color.muted, marginTop: space.sm }}>Import the program you follow and it shows up here.</T>
        <Button label="Import my plan" style={{ marginTop: space.xl }} onPress={() => router.push('/import')} />
      </Screen>
    )
  }

  const today = todayIndex()
  const now = new Date()
  const rotation = plan.scheduleMode === 'ROTATION'
  const slots = rotation ? [] : thisWeekSlots(plan, data?.recentWorkouts ?? [], now)
  const sessions = rotation
    ? [...plan.sessions].filter((s) => s.kind !== 'REST').sort((a, b) => a.dayIndex - b.dayIndex)
    : [...plan.sessions].sort((a, b) => weekPos(a, plan.weekStartsOn) - weekPos(b, plan.weekStartsOn))
  const saveRotation = (orderedTraining: string[]) => {
    // Only training sessions take part in the rotation; rest days keep their place after them.
    const rest = [...plan.sessions].filter((s) => s.kind === 'REST').sort((a, b) => a.dayIndex - b.dayIndex).map((s) => s.id)
    edit.mutate([{ type: 'session.reorder', orderedIds: [...orderedTraining, ...rest] }])
  }
  const lastError = moveError ? new Error(moveError) : ((edit.error ?? undo.error) as Error | null)
  const openDay = (s: Session) => {
    if (s.kind === 'REST') return
    router.push(editing ? `/session/${s.id}?edit=1` : `/session/${s.id}`)
  }

  return (
    <View style={{ flex: 1, backgroundColor: color.bg }}>
      <Screen reorderable={editing && rotation}>
        <Rise i={0}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <T v="eyebrow" style={{ flex: 1 }}>{plan.source === 'IMPORT' ? 'Imported plan' : 'Your plan'}</T>
            <Press onPress={() => setEditing(!editing)} haptic="light" accessibilityLabel={editing ? 'Done editing' : 'Edit plan'} style={styles.editBtn}>
              <T v="bodyStrong" style={{ color: color.ember }}>{editing ? 'Done' : 'Edit'}</T>
            </Press>
          </View>
          {editing ? (
            <Animated.View key="name-edit" entering={FadeIn.duration(200)} style={{ marginTop: space.sm, gap: space.md }}>
              <NameField label="Plan name" value={plan.name} onSave={(name) => edit.mutate([{ type: 'plan.update', name }])} />
              <NameField label="Goal" v="body" optional placeholder="Add a goal" value={plan.goal ?? ''} maxLength={160} onSave={(goal) => edit.mutate([{ type: 'plan.update', goal: goal || null }])} />
            </Animated.View>
          ) : (
            <Animated.View key="name-rest" entering={FadeIn.duration(200)}>
              <Press onPress={() => setPlansOpen(true)} haptic="light" accessibilityLabel={`${plan.name}. Switch plans`} style={styles.titleBtn}>
                <T v="title" style={{ flexShrink: 1 }}>{plan.name}</T>
                <Icon name="down" size={18} tint={color.muted} />
              </Press>
              {plan.goal ? <T v="body" style={{ color: color.muted, marginTop: 4 }}>{plan.goal}</T> : null}
            </Animated.View>
          )}
          <WeekProgress plan={plan} />
          <View style={{ flexDirection: 'row', gap: space.lg, marginTop: space.md }}>
            {undoDepth > 0 ? (
              <Press onPress={() => undo.mutate()} disabled={undo.isPending} accessibilityLabel="Undo last change" style={styles.undo}>
                <Icon name="undo" size={14} tint={color.muted} />
                <T v="small">Undo last change</T>
              </Press>
            ) : null}
            {plan.currentVersion > 1 ? (
              <Press onPress={() => router.push('/history')} accessibilityLabel="Plan history" style={styles.undo}>
                <Icon name="calendar" size={14} tint={color.muted} />
                <T v="small">History</T>
              </Press>
            ) : null}
          </View>
          {lastError ? <T v="small" style={{ color: color.danger, marginTop: space.sm }}>{lastError.message}</T> : null}
          {editing ? null : (
            <Animated.View entering={FadeIn.duration(220)} exiting={FadeOut.duration(140)}>
              <Press onPress={() => openPro('/coach', 'coach')} accessibilityLabel="Ask your coach" style={styles.coach}>
                <Icon name="spark" size={18} tint={color.ember} />
                <View style={{ flex: 1 }}>
                  <T v="bodyStrong">Ask your coach</T>
                  <T v="small">Questions about your plan, or changes you approve</T>
                </View>
                {hasPro ? null : <Chip label="Pro" tone="ember" />}
                <Icon name="chevron" size={16} tint={color.faint} />
              </Press>
            </Animated.View>
          )}
        </Rise>

        {editing ? null : <FromClaude i={1} planId={plan.id} />}

        <GroupHeader i={1} title="Your week">
          {editing
            ? rotation ? 'Tap a session to edit it. Drag to reorder.' : 'Tap a day to edit it. Tap its weekday to move it.'
            : rotation ? 'In order, any day.' : `Same days every week, starting ${WEEKDAY_LONG[plan.weekStartsOn]}.`}
        </GroupHeader>

        {editing ? (
          <Animated.View entering={FadeIn.duration(220)} exiting={FadeOut.duration(140)}>
            <Press onPress={() => setWeekOpen(true)} accessibilityLabel="Change how you train" style={styles.schedule}>
              <Icon name={rotation ? 'loop' : 'calendar'} size={18} tint={color.ember} />
              <View style={{ flex: 1 }}>
                <T v="bodyStrong">{rotation ? 'In order, any day' : 'Fixed days'}</T>
                <T v="small">{rotation ? `${sessions.length} sessions in rotation` : `Starts ${WEEKDAY_LONG[plan.weekStartsOn]} · ${plan.sessions.filter((s) => s.kind !== 'REST').length} training days`}</T>
              </View>
              <Icon name="chevron" size={16} tint={color.faint} />
            </Press>
          </Animated.View>
        ) : null}

        {editing && rotation ? (
          <NestedReorderableList
            data={sessions}
            keyExtractor={(s) => s.id}
            onReorder={({ from, to }) => {
              tap('light')
              const ids = sessions.map((s) => s.id)
              const [moved] = ids.splice(from, 1)
              ids.splice(to, 0, moved)
              saveRotation(ids)
            }}
            renderItem={({ item, index }) => <RotationRow session={item} index={index} onOpen={() => openDay(item)} />}
            scrollEnabled={false}
            contentContainerStyle={{ gap: space.sm }}
          />
        ) : (
        <Rise i={2} style={{ gap: space.sm }}>
          {sessions.map((s, idx) => {
            const slot = slots.find((x) => x.session.id === s.id && !x.carriedFrom)
            const thisWeek = slot?.date ? weekdayOf(slot.date) : rotation ? null : s.weekday
            const state = slot ? slotState(slot, now) : null
            const weekNote = !slot || editing ? null : state === 'done' ? doneNote(slot.doneAt as number, now) : state === 'skipped' ? 'Skipped this week' : state === 'carried' ? 'Moved to next week' : slot.moved && thisWeek !== null ? `${WEEKDAY_LONG[thisWeek]} this week` : null
            const isToday = !rotation && thisWeek === today
            const rest = s.kind === 'REST'
            const label = rotation ? String(idx + 1).padStart(2, '0') : s.weekday !== null ? WEEKDAY_SHORT[s.weekday] : `D${s.dayIndex + 1}`
            return (
              <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <Press disabled={rest && (rotation || !editing)} onPress={() => openDay(s)} onLongPress={editing ? undefined : rotation ? () => setReordering(true) : slot && (state === 'today' || state === 'upcoming' || state === 'missed') ? () => setMoving(slot) : undefined} delayLongPress={350} style={[styles.day, { flex: 1 }, isToday && !editing && styles.dayToday, editing && styles.dayEditing, rest && { opacity: editing ? 0.75 : 0.6 }]}>
                  {editing && s.weekday !== null ? (
                    <Animated.View entering={FadeIn.duration(200)} style={{ width: 60 }}>
                      <Press onPress={() => setMovingAlways(s)} haptic="light" accessibilityLabel={`Move ${s.name}, now on ${WEEKDAY_LONG[s.weekday]}`} hitSlop={8} style={styles.dayChip}>
                        <T v="eyebrow" style={{ color: color.chalk, letterSpacing: 0.8 }}>{WEEKDAY_SHORT[s.weekday]}</T>
                        <Icon name="down" size={11} tint={color.muted} />
                      </Press>
                    </Animated.View>
                  ) : (
                    <View style={{ width: 44 }}>
                      <T v="eyebrow" style={{ color: isToday ? color.ember : color.muted }}>{label}</T>
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <T v="bodyStrong" numberOfLines={1}>{s.name}</T>
                    <T v="small" numberOfLines={1}>{rest ? 'Steps, mobility, protein' : `${s.exercises.length} exercises · ${s.estimatedMinutes} min${s.subtitle ? ` · ${s.subtitle}` : ''}`}</T>
                    {weekNote ? <T v="small" style={{ color: state === 'done' ? color.sage : color.amber, marginTop: 2 }}>{weekNote}</T> : null}
                  </View>
                  {rest ? null : <Icon name="chevron" size={18} tint={color.faint} />}
                </Press>
              </View>
            )
          })}
        </Rise>
        )}

        {editing ? (
          <Animated.View entering={FadeIn.duration(260)} style={styles.fromDoc}>
            <T v="small">
              <T v="small" style={{ color: color.chalk }}>Rules, nutrition and notes</T> stay as your plan wrote them. To change one,{' '}
              <T v="small" style={{ color: color.ember }} onPress={() => openPro('/coach', 'coach')} accessibilityRole="link">ask your coach</T>.
            </T>
          </Animated.View>
        ) : null}

        {editing ? null : (<>
        {plan.guidance?.warmup.length || plan.progressionRules || plan.milestones?.length ? (
          <GroupHeader i={3} title="Training rules">From your plan. These apply to every session.</GroupHeader>
        ) : null}

        {plan.guidance?.warmup.length ? (
          <Section i={3} title="Warm-up" subtitle="Every session, about 5 minutes">
            {plan.guidance.warmup.map((w, i) => (
              <View key={i} style={styles.stepRow}>
                <View style={styles.stepDot}><T v="numberSmall" style={{ fontSize: 12, color: color.ember }}>{i + 1}</T></View>
                <T v="body" style={{ flex: 1 }}>{w}</T>
              </View>
            ))}
          </Section>
        ) : null}

        {plan.progressionRules ? (
          <Section i={3} title="How you progress" subtitle={plan.progressionRules.kind === 'double_progression' ? 'Double progression: reps first, then weight' : undefined}>
            {plan.progressionRules.incrementLbCompound || plan.progressionRules.incrementLbIsolation ? (
              <View style={{ flexDirection: 'row', gap: space.md, marginBottom: space.md }}>
                {plan.progressionRules.incrementLbCompound ? <Stat value={`+${plan.progressionRules.incrementLbCompound}`} unit="lb" label="compounds" /> : null}
                {plan.progressionRules.incrementLbIsolation ? <Stat value={`+${plan.progressionRules.incrementLbIsolation}`} unit="lb" label="isolations" /> : null}
                {plan.progressionRules.stallWeeks ? <Stat value={`${plan.progressionRules.stallWeeks}`} unit="wk" label="stall = swap" /> : null}
              </View>
            ) : null}
            {plan.progressionRules.rules.map((r, i) => (
              <T key={i} v="body" style={{ color: color.muted, marginTop: i ? space.sm : 0 }}>{r}</T>
            ))}
          </Section>
        ) : null}
        {plan.milestones?.length ? (
          <Section i={4} title="Milestones">
            {plan.milestones.map((m, i) => {
              const now = plan.currentWeek >= m.weekStart && plan.currentWeek <= m.weekEnd
              return (
                <View key={i} style={styles.milestone}>
                  <View style={[styles.rail, now && { backgroundColor: color.ember }]} />
                  <View style={{ flex: 1, paddingBottom: space.lg }}>
                    <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
                      <T v="bodyStrong">Weeks {m.weekStart}–{m.weekEnd}</T>
                      {now ? <Chip label="Now" tone="ember" /> : null}
                    </View>
                    <T v="body" style={{ color: color.muted, marginTop: 4 }}>{m.text}</T>
                  </View>
                </View>
              )
            })}
          </Section>
        ) : null}

        {plan.guidance?.dailyTargets.length || plan.guidance?.supplements.length ? (
          <GroupHeader i={5} title="Nutrition and recovery">From your plan, as written.</GroupHeader>
        ) : null}

        {plan.guidance?.dailyTargets.length ? (
          <Section i={5} title="Daily targets">
            {plan.guidance.dailyTargets.map((t, i) => (
              <View key={i} style={[styles.kv, i > 0 && styles.kvRule]}>
                <T v="body" style={{ flex: 1 }}>{t.label}</T>
                {t.value ? <T v="bodyStrong" style={{ maxWidth: '50%', textAlign: 'right' }}>{t.value}</T> : null}
              </View>
            ))}
          </Section>
        ) : null}

        {plan.guidance?.supplements.length ? (
          <Section i={6} title="Supplements">
            {plan.guidance.supplements.map((s, i) => (
              <View key={i} style={[{ paddingVertical: space.sm }, i > 0 && styles.kvRule]}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.md }}>
                  <T v="bodyStrong" style={{ flex: 1 }}>{s.name}</T>
                  {s.dose ? <T v="small" style={{ color: color.chalk, maxWidth: '50%', textAlign: 'right' }}>{s.dose}</T> : null}
                </View>
                {s.note ? <T v="small" style={{ marginTop: 2 }}>{s.note}</T> : null}
              </View>
            ))}
          </Section>
        ) : null}

        {plan.guidance?.restDayNote ? (
          <Section i={6} title="Rest days">
            <T v="body" style={{ color: color.muted }}>{plan.guidance.restDayNote}</T>
          </Section>
        ) : null}

        {plan.guidance?.checkIn ? (
          <>
            <GroupHeader i={7} title="Check-in">How you know it's working.</GroupHeader>
            <Section i={7} title={plan.guidance.checkIn.everyWeeks ? `Every ${plan.guidance.checkIn.everyWeeks} weeks` : 'What to check'}>
              {plan.guidance.checkIn.metrics.map((m, i) => (
                <View key={i} style={styles.bullet}><View style={styles.bulletDot} /><T v="body" style={{ flex: 1 }}>{m}</T></View>
              ))}
              {plan.guidance.checkIn.rules.length ? <Divider style={{ marginVertical: space.md }} /> : null}
              {plan.guidance.checkIn.rules.map((r, i) => (
                <T key={i} v="body" style={{ color: color.muted, marginTop: i ? space.sm : 0 }}>{r}</T>
              ))}
            </Section>
          </>
        ) : null}

        {plan.guidance?.notes.length ? <GroupHeader i={8} title="Notes from your plan">Tap a note to read it.</GroupHeader> : null}
        {plan.guidance?.notes.map((n, i) => (
          <Section key={n.title} i={8 + i} title={n.title} collapsible>
            <T v="body" style={{ color: color.muted }}>{n.text}</T>
          </Section>
        ))}

        <Rise i={10} style={{ marginTop: space.xxl }}>
          <Button label="Import a new plan" kind="secondary" onPress={() => router.push('/import')} icon={<Icon name="upload" size={18} />} />
          <Press onPress={() => router.push('/library')} accessibilityLabel="Exercise library" style={styles.libraryRow}>
            <Icon name="library" size={20} tint={color.ember} />
            <View style={{ flex: 1 }}>
              <T v="bodyStrong">Exercise library</T>
              <T v="small">Every exercise, with its 3D demo and cues</T>
            </View>
            <Icon name="chevron" size={16} tint={color.faint} />
          </Press>
          {me.data?.isLibraryReviewer ? (
            <>
              <Press onPress={() => router.push('/figures')} accessibilityLabel="Review the 3D exercise demos" style={{ alignSelf: 'center', padding: space.md, marginTop: space.sm }}>
                <T v="small" style={{ color: color.muted }}>Review the 3D exercise demos</T>
              </Press>
              <Press onPress={() => router.push('/library-review')} accessibilityLabel="Review new exercises from Claude" style={{ alignSelf: 'center', padding: space.md }}>
                <T v="small" style={{ color: color.amber }}>Review new exercises from Claude</T>
              </Press>
            </>
          ) : null}
        </Rise>
        </>)}
      </Screen>

      <NotTodaySheet plan={plan} workouts={data?.recentWorkouts ?? []} slot={moving} onClose={() => setMoving(null)} onSaved={() => setMoveError(null)} onFailed={setMoveError} />
      <MoveSessionSheet plan={plan} session={movingAlways} onClose={() => setMovingAlways(null)} />
      <PlansSheet open={plansOpen} current={plan} onClose={() => setPlansOpen(false)} />
      <ReorderSheet
        open={reordering}
        title="Session order"
        items={sessions.map((s) => ({ id: s.id, label: s.name, sub: `${s.exercises.length} exercises` }))}
        onClose={() => setReordering(false)}
        onSave={saveRotation}
      />
      <WeekSheet open={weekOpen} plan={plan} onClose={() => setWeekOpen(false)} onSave={(choice) => {
        edit.mutate([{ type: 'schedule.set', ...choice }])
        setWeekOpen(false)
      }} />
    </View>
  )
}

function RotationRow({ session, index, onOpen }: { session: Session; index: number; onOpen: () => void }) {
  const drag = useReorderableDrag()
  const active = useIsActive()
  return (
    <View style={[styles.day, styles.dayEditing, { paddingVertical: 0, paddingRight: space.sm }, active && styles.dayActive]}>
      <View style={{ width: 44 }}>
        <T v="eyebrow">{String(index + 1).padStart(2, '0')}</T>
      </View>
      <Press onPress={onOpen} haptic="light" accessibilityLabel={`Edit ${session.name}`} style={{ flex: 1, paddingVertical: space.lg }}>
        <T v="bodyStrong" numberOfLines={1}>{session.name}</T>
        <T v="small" numberOfLines={1}>{`${session.exercises.length} exercises · ${session.estimatedMinutes} min`}</T>
      </Press>
      <Press haptic={null} onPressIn={() => { tap('medium'); drag() }} accessibilityLabel={`Move ${session.name}, position ${index + 1}`} style={styles.handle}>
        {[0, 1, 2].map((i) => <View key={i} style={styles.handleLine} />)}
      </Press>
    </View>
  )
}

function weekPos(s: Session, weekStartsOn: number) {
  return s.weekday === null ? 7 + s.dayIndex : weekPosition(s.weekday, weekStartsOn)
}

function WeekSheet({ open, plan, onClose, onSave }: { open: boolean; plan: Plan; onClose: () => void; onSave: (c: WeekChoice) => void }) {
  const [choice, setChoice] = useState<WeekChoice>(() => currentWeekChoice(plan))
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setChoice(currentWeekChoice(plan))
  }
  return (
    <Sheet open={open} onClose={onClose} title="How do you train?" footer={<View style={{ paddingTop: space.md }}><Button label="Save" disabled={choice.mode === 'FIXED' && choice.trainingDays.length === 0} onPress={() => onSave(choice)} /></View>}>
      <WeekSetup plan={plan} value={choice} onChange={setChoice} />
      {weekChangesLost(plan) && changesWeek(plan, choice) ? (
        <T v="small" style={{ color: color.amber, marginTop: space.md }}>{weekChangesLost(plan)} will be cleared, since the days they were on change.</T>
      ) : null}
    </Sheet>
  )
}

function weekChangesLost(plan: Plan): string | null {
  const thisWeek = dateKey(startOfWeek(new Date(), plan.weekStartsOn))
  const nextWeek = dateKey(addDays(startOfWeek(new Date(), plan.weekStartsOn), 7))
  const weeks = new Set((plan.weekMoves ?? []).filter((m) => m.weekOf >= thisWeek).map((m) => m.weekOf))
  if (weeks.size === 0) return null
  if (weeks.size === 1 && weeks.has(thisWeek)) return 'This week’s moves and skips'
  if (weeks.size === 1 && weeks.has(nextWeek)) return 'Next week’s moves and skips'
  return 'Your moves and skips for the coming weeks'
}

function changesWeek(plan: Plan, choice: WeekChoice): boolean {
  const now = currentWeekChoice(plan)
  return now.mode !== choice.mode || now.weekStartsOn !== choice.weekStartsOn || [...now.trainingDays].sort().join() !== [...choice.trainingDays].sort().join()
}

function GroupHeader({ i, title, children, action }: { i: number; title: string; children?: React.ReactNode; action?: { label: string; icon: IconName; onPress: () => void } }) {
  return (
    <Rise i={i} style={styles.group}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <View style={styles.groupRule} />
          <T v="heading" style={{ fontSize: 22, lineHeight: 28 }}>{title}</T>
        </View>
        {action ? (
          <Press onPress={action.onPress} accessibilityLabel={`${action.label} ${title}`} style={styles.groupAction}>
            <Icon name={action.icon} size={15} tint={color.ember} />
            <T v="bodyStrong" style={{ color: color.ember, fontSize: 14 }}>{action.label}</T>
          </Press>
        ) : null}
      </View>
      {children ? <T v="small" style={{ marginTop: 4 }}>{children}</T> : null}
    </Rise>
  )
}

function WeekProgress({ plan }: { plan: Plan }) {
  const weeks = Array.from({ length: plan.weeksTotal }, (_, i) => i + 1)
  return (
    <View style={{ flexDirection: 'row', gap: 4, marginTop: space.lg }}>
      {weeks.map((w) => (
        <View key={w} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: w < plan.currentWeek ? color.chalk : w === plan.currentWeek ? color.ember : color.line }} />
      ))}
    </View>
  )
}

function Stat({ value, unit, label }: { value: string; unit: string; label: string }) {
  return (
    <View style={styles.stat}>
      <T v="numberSmall" style={{ fontSize: 22, lineHeight: 26 }}>
        {value}
        <T v="small"> {unit}</T>
      </T>
      <T v="small" style={{ fontSize: 12 }}>{label}</T>
    </View>
  )
}

function Section({ i, title, subtitle, children, collapsible }: { i: number; title: string; subtitle?: string; children: React.ReactNode; collapsible?: boolean }) {
  const [open, setOpen] = useState(!collapsible)
  return (
    <Rise i={i} style={{ marginTop: space.lg }}>
      <Animated.View layout={LinearTransition.springify().damping(20)}>
        <Card>
          <Press haptic={collapsible ? 'light' : null} disabled={!collapsible} onPress={() => setOpen(!open)} style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <T v="heading">{title}</T>
              {subtitle ? <T v="small" style={{ marginTop: 2 }}>{subtitle}</T> : null}
            </View>
            {collapsible ? <View style={{ transform: [{ rotate: open ? '90deg' : '0deg' }] }}><Icon name="chevron" size={18} tint={color.muted} /></View> : null}
          </Press>
          {open ? <Animated.View entering={FadeIn.duration(220)} style={{ marginTop: space.lg }}>{children}</Animated.View> : null}
        </Card>
      </Animated.View>
    </Rise>
  )
}

const styles = StyleSheet.create({
  libraryRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.lg, padding: space.lg, borderRadius: radius.md, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  coach: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.lg, padding: space.lg, borderRadius: radius.md, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: '#FF5B2433' },
  day: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.md, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  dayToday: { borderColor: '#FF5B2466', backgroundColor: '#1A1210' },
  stepRow: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start', marginBottom: space.md },
  stepDot: { width: 24, height: 24, borderRadius: 12, backgroundColor: color.emberSoft, alignItems: 'center', justifyContent: 'center', marginTop: -1 },
  stat: { flex: 1, backgroundColor: color.raised, borderRadius: radius.sm, padding: space.md },
  milestone: { flexDirection: 'row', gap: space.lg },
  rail: { width: 3, borderRadius: 2, backgroundColor: color.line, marginTop: 4 },
  editBtn: { paddingVertical: space.xs, paddingLeft: space.md },
  titleBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: space.sm, alignSelf: 'flex-start' },
  dayEditing: { backgroundColor: color.raised, borderColor: color.lineStrong },
  dayActive: { borderColor: '#FF5B2488', backgroundColor: '#22160F', shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 16, shadowOffset: { width: 0, height: 8 } },
  dayChip: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start', paddingVertical: 5, paddingLeft: 8, paddingRight: 5, borderRadius: radius.sm - 2, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.lineStrong },
  schedule: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, marginBottom: space.sm, borderRadius: radius.md, backgroundColor: color.raised, borderWidth: StyleSheet.hairlineWidth, borderColor: color.lineStrong },
  fromDoc: { marginTop: space.xl, padding: space.lg, borderRadius: radius.md, borderWidth: 1, borderStyle: 'dashed', borderColor: color.lineStrong },
  handle: { gap: 3, paddingHorizontal: space.md, paddingVertical: space.lg },
  handleLine: { width: 18, height: 2, borderRadius: 1, backgroundColor: color.faint },
  undo: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 4 },
  group: { marginTop: space.xxl, marginBottom: space.md },
  groupRule: { width: 24, height: 3, borderRadius: 2, backgroundColor: color.ember, marginBottom: space.sm },
  groupAction: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.pill, backgroundColor: color.emberSoft },
  kv: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  kvRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.line },
  bullet: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start', marginBottom: space.sm },
  bulletDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: color.ember, marginTop: 9 },
})

/**
 * When this week's place was done. A moved week start can put it before the week began, so a
 * bare weekday could read as the one coming up: past days carry their date.
 */
function doneNote(doneAt: number, now: Date): string {
  const at = new Date(doneAt)
  if (dateKey(at) === dateKey(now)) return 'Done today'
  if (dateKey(at) === dateKey(addDays(now, -1))) return 'Done yesterday'
  return `Done ${WEEKDAY_LONG[weekdayOf(at)]}, ${at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
}
