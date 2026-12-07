import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { Keyboard, StyleSheet, View } from 'react-native'
import { reorderItems } from 'react-native-reorderable-list'
import { NameField } from '../../components/edit'
import { EditExerciseList } from '../../components/EditExerciseList'
import { AddExerciseSheet, ExerciseEditSheet } from '../../components/ExerciseEditSheet'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ExerciseCard } from '../../components/ExerciseCard'
import { Icon } from '../../components/Icon'
import { TopBar } from '../../components/TopBar'
import { Button, Card, Chip, ErrorState, Press, Rise, Screen, Spinner, T } from '../../components/ui'
import { usePlanEdit, useSession } from '../../lib/queries'
import { sections, supersetLabel, swapNote } from '../../lib/session-helpers'
import { color, radius, space, WEEKDAY_LONG } from '../../lib/theme'

export default function SessionScreen() {
  const { id, edit: startEditing } = useLocalSearchParams<{ id: string; edit?: string }>()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { data: session, isLoading, error, refetch } = useSession(id)
  const edit = usePlanEdit()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  // Edit mode, as on iOS: the page stays clean until Edit, then names, order and exercises
  // become editable. A new order is kept here while dragging and saved once, on Done.
  // Opened from the Plan tab's Edit, the day starts in Edit too.
  const [editing, setEditing] = useState(startEditing === '1')
  const [order, setOrder] = useState<string[] | null>(null)

  if (isLoading) return <Spinner />
  if (!session) return <Screen bar={<TopBar />}><ErrorState message={(error as Error)?.message ?? 'Session not found.'} onRetry={refetch} /></Screen>

  const totalSets = session.exercises.reduce((n, e) => n + e.sets, 0)
  const ids = session.exercises.map((e) => e.id)

  const orderedIds = order ? [...order.filter((x) => ids.includes(x)), ...ids.filter((x) => !order.includes(x))] : ids
  const editItems = orderedIds.map((x) => session.exercises.find((e) => e.id === x)!)
  const finish = () => {
    Keyboard.dismiss()
    if (orderedIds.some((x, i) => x !== ids[i])) edit.mutate([{ type: 'exercise.reorder', sessionId: session.id, orderedIds }])
    setOrder(null)
    setEditing(false)
  }
  const toggle = (
    <Press onPress={editing ? finish : () => { setOrder(null); setEditing(true) }} accessibilityLabel={editing ? 'Done editing' : 'Edit session'} style={styles.toggle}>
      <T v="bodyStrong" style={{ color: color.ember }}>{editing ? 'Done' : 'Edit'}</T>
    </Press>
  )
  return (
    <View style={{ flex: 1, backgroundColor: color.bg }}>
      <Screen reorderable={editing} bottomInset={140} bar={<TopBar title={session.name} right={toggle} onBack={editing ? () => { finish(); router.back() } : undefined} />}>
        <Rise i={0}>
          <T v="eyebrow">{session.weekday !== null ? WEEKDAY_LONG[session.weekday] : `Day ${session.dayIndex + 1}`}</T>
          <View style={{ marginTop: space.sm }}>
            {editing ? (
              <NameField label="Session name" value={session.name} onSave={(name) => edit.mutate([{ type: 'session.update', sessionId: session.id, name }])} />
            ) : (
              <T v="title">{session.name}</T>
            )}
          </View>
          {edit.error ? <T v="small" style={{ color: color.danger, marginTop: space.sm }}>{(edit.error as Error).message}</T> : null}
          {session.subtitle ? <T v="body" style={{ color: color.muted, marginTop: 4 }}>{session.subtitle}</T> : null}
          <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.lg, flexWrap: 'wrap' }}>
            <Chip label={`~${session.estimatedMinutes} min`} />
            <Chip label={`${session.exercises.length} exercises`} />
            <Chip label={`${totalSets} sets`} />
            {session.options?.supersets?.length ? <Chip label={`${session.options.supersets.length} supersets`} tone="amber" /> : null}
          </View>
        </Rise>

        {editing ? (
          <View style={{ marginTop: space.xl }}>
            <EditExerciseList
              items={editItems}
              onReorder={(from, to) => setOrder(reorderItems(orderedIds, from, to))}
              onOpen={setEditingId}
              onRemove={(sessionExerciseId) => edit.mutate([{ type: 'exercise.remove', sessionExerciseId }])}
            />
            <Press onPress={() => setAdding(true)} accessibilityLabel="Add an exercise" style={[styles.add, { marginTop: space.sm }]}>
              <Icon name="plus" size={18} tint={color.ember} />
              <T v="bodyStrong" style={{ color: color.ember }}>Add exercise</T>
            </Press>
          </View>
        ) : (
          sections(session).map((sec, si) => (
            <Rise key={si} i={si + 1} style={{ marginTop: space.xl, gap: space.sm }}>
              {sec.title ? <T v="eyebrow" style={{ marginBottom: 4 }}>{sec.title}</T> : null}
              {sec.items.map(({ item, index }) => (
                <ExerciseCard key={item.id} item={item} index={index} superset={supersetLabel(session, item)} swapNote={swapNote(session, item)} />
              ))}
            </Rise>
          ))
        )}

        {session.note && !editing ? (
          <Rise i={9} style={{ marginTop: space.xl }}>
            <Card>
              <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
                <Icon name="info" size={18} tint={color.ember} />
                <T v="heading">Why this session looks like this</T>
              </View>
              <T v="body" style={{ color: color.muted, marginTop: space.md }}>{session.note}</T>
            </Card>
          </Rise>
        ) : null}
      </Screen>

      <ExerciseEditSheet session={session} item={session.exercises.find((e) => e.id === editingId) ?? null} onClose={() => setEditingId(null)} onEdit={(edits) => edit.mutate(edits)} />
      <AddExerciseSheet session={session} open={adding} onClose={() => setAdding(false)} onEdit={(edits) => edit.mutate(edits)} />
      {editing ? null : (
        <View style={[styles.dock, { paddingBottom: insets.bottom + space.lg }]}>
          <Button label="Start workout" onPress={() => router.push(`/workout/${session.id}`)} icon={<Icon name="play" size={16} tint="#140600" />} />
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  toggle: { minHeight: 44, justifyContent: 'center', paddingHorizontal: space.xs },
  add: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.lg, borderRadius: radius.md, borderWidth: 1, borderStyle: 'dashed', borderColor: color.lineStrong },
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: space.xl, paddingTop: space.lg, backgroundColor: '#0A0A0BF2', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.line },
})
