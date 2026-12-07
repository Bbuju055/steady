import { useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'
import type { Exercise, PlanEdit, Session, SessionExercise } from '../lib/api'
import { NAME_MAX, REPS_MAX, REST_MAX_SECONDS, SETS_MAX, WARMUPS_MAX } from '../lib/plan-edits'
import { rampPreview } from '../lib/warmups'
import { useExerciseSearch } from '../lib/queries'
import { displayName, storeNoteSupersets, supersetMates } from '../lib/session-helpers'
import { color, font, radius, space } from '../lib/theme'
import { FieldLabel, NoteInput, NumberRow, Sheet } from './edit'
import { Icon } from './Icon'
import { Button, Press, T } from './ui'

const restLabel = (s: number) => (s === 0 ? 'none' : s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`)

interface Draft {
  customName: string
  sets: number
  repsMin: number
  repsMax: number
  restSeconds: number
  warmupSets: number
  notes: string
  perSide: boolean
}

const draftOf = (item: SessionExercise): Draft => ({
  customName: item.customName ?? '',
  sets: item.sets,
  repsMin: item.amrap ? Math.max(1, item.repsMin) : item.repsMin,
  repsMax: item.amrap ? Math.max(1, item.repsMax || item.repsMin) : item.repsMax,
  restSeconds: item.restSeconds,
  warmupSets: item.warmupSets ?? 0,
  notes: item.notes ?? '',
  perSide: item.perSide,
})

/**
 * Everything about one exercise in this session: its name, sets, reps, rest, notes,
 * swapping it for another, moving it and removing it. Saves as one change.
 */
export function ExerciseEditSheet({ session, item, onClose, onEdit }: { session: Session; item: SessionExercise | null; onClose: () => void; onEdit: (edits: PlanEdit[]) => void }) {
  const router = useRouter()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [forId, setForId] = useState<string | null>(null)
  const [swapping, setSwapping] = useState(false)
  const [pairing, setPairing] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  if (item && item.id !== forId) {
    setForId(item.id)
    setDraft(draftOf(item))
    setSwapping(false)
    setPairing(false)
    setConfirmRemove(false)
  }
  if (!item || !draft) return <Sheet open={false} onClose={onClose} title=""><View /></Sheet>

  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch })
  const index = session.exercises.findIndex((e) => e.id === item.id)
  const ids = session.exercises.map((e) => e.id)
  const move = (dir: -1 | 1) => {
    const j = index + dir
    if (j < 0 || j >= ids.length) return
    const next = [...ids]
    ;[next[index], next[j]] = [next[j], next[index]]
    onEdit([{ type: 'exercise.reorder', sessionId: session.id, orderedIds: next }])
  }

  const save = () => {
    const before = draftOf(item)
    const name = draft.customName.trim()
    const sameName = name === '' || name === item.exercise.name ? null : name
    const edit: Extract<PlanEdit, { type: 'exercise.update' }> = { type: 'exercise.update', sessionExerciseId: item.id }
    if (sameName !== (item.customName ?? null)) edit.customName = sameName
    if (draft.sets !== before.sets) edit.sets = draft.sets
    if (!item.amrap && (draft.repsMin !== before.repsMin || draft.repsMax !== before.repsMax)) {
      edit.repsMin = draft.repsMin
      edit.repsMax = draft.repsMax
    }
    if (draft.restSeconds !== before.restSeconds) edit.restSeconds = draft.restSeconds
    if (draft.warmupSets !== before.warmupSets) edit.warmupSets = draft.warmupSets
    if (draft.notes.trim() !== before.notes.trim()) edit.notes = draft.notes.trim() || null
    if (draft.perSide !== before.perSide) edit.perSide = draft.perSide
    if (Object.keys(edit).length > 2) onEdit([edit])
    onClose()
  }

  const mates = supersetMates(session, item)
  if (pairing) {
    const others = session.exercises.filter((e) => e.id !== item.id)
    return (
      <Sheet open onClose={() => setPairing(false)} title={`Superset ${displayName(item)} with`}>
        <T v="small" style={{ marginBottom: space.md }}>You'll do them back to back, then rest.</T>
        <View style={{ gap: 6 }}>
          {others.map((e) => (
            <Press
              key={e.id}
              onPress={() => {
                const group = [e, ...supersetMates(session, e)].map((x) => x.id)
                onEdit([...storeNoteSupersets(session), { type: 'exercise.superset', sessionId: session.id, sessionExerciseIds: [...group, item.id] }])
                onClose()
              }}
              style={styles.option}
              accessibilityLabel={`Superset with ${displayName(e)}`}
            >
              <View style={{ flex: 1 }}>
                <T v="bodyStrong">{displayName(e)}</T>
                {supersetMates(session, e).length ? <T v="small">Already with {supersetMates(session, e).map(displayName).join(', ')}</T> : null}
              </View>
              <Icon name="plus" size={18} tint={color.ember} />
            </Press>
          ))}
        </View>
      </Sheet>
    )
  }

  if (swapping) {
    return (
      <Sheet open onClose={() => setSwapping(false)} title={`Swap ${displayName(item)}`}>
        <ExercisePicker
          exclude={item.exerciseId}
          onPick={(e) => {
            onEdit([{ type: 'exercise.swap', sessionExerciseId: item.id, exerciseId: e.id }])
            onClose()
          }}
        />
      </Sheet>
    )
  }

  return (
    <Sheet open onClose={onClose} title="Edit exercise" footer={<View style={{ paddingTop: space.md }}><Button label="Save" onPress={save} /></View>}>
      <FieldLabel>Name</FieldLabel>
      <TextInput
        value={draft.customName}
        onChangeText={(customName) => set({ customName })}
        placeholder={item.exercise.name}
        placeholderTextColor={color.faint}
        returnKeyType="done"
        maxLength={NAME_MAX}
        selectionColor={color.ember}
        style={styles.input}
        accessibilityLabel="Exercise name"
      />
      {draft.customName.trim() && draft.customName.trim() !== item.exercise.name ? (
        <T v="small" style={{ marginTop: 6 }}>Demo and cues stay from {item.exercise.name}.</T>
      ) : null}

      <FieldLabel>Prescription</FieldLabel>
      <NumberRow label="Sets" value={draft.sets} min={1} max={SETS_MAX} onChange={(sets) => set({ sets })} />
      {item.amrap ? (
        <T v="small" style={{ paddingVertical: space.sm }}>Reps: as many as you can</T>
      ) : (
        <>
          <NumberRow label="Reps, low" value={draft.repsMin} min={1} max={REPS_MAX} onChange={(repsMin) => set({ repsMin, repsMax: Math.max(repsMin, draft.repsMax) })} />
          <NumberRow label="Reps, high" value={draft.repsMax} min={1} max={REPS_MAX} onChange={(repsMax) => set({ repsMax, repsMin: Math.min(repsMax, draft.repsMin) })} />
        </>
      )}
      <NumberRow label="Rest" value={draft.restSeconds} step={15} min={0} max={REST_MAX_SECONDS} format={restLabel} onChange={(restSeconds) => set({ restSeconds })} />
      <NumberRow label="Warm-ups" value={draft.warmupSets} min={0} max={WARMUPS_MAX} format={(n) => (n === 0 ? 'none' : String(n))} onChange={(warmupSets) => set({ warmupSets })} />
      {draft.warmupSets ? (
        <T v="small" style={{ marginTop: -2, marginBottom: space.sm }}>
          <T v="small" style={{ color: color.amber }}>Ramp · </T>
          {rampPreview(draft.warmupSets)} of your working weight, 1 min rest each.
        </T>
      ) : null}
      <Press onPress={() => set({ perSide: !draft.perSide })} accessibilityRole="switch" accessibilityState={{ checked: draft.perSide }} style={styles.toggle}>
        <T v="body" style={{ flex: 1 }}>Reps are per side</T>
        <View style={[styles.switch, draft.perSide && styles.switchOn]}><View style={[styles.knob, draft.perSide && { alignSelf: 'flex-end' }]} /></View>
      </Press>

      <FieldLabel>Your note</FieldLabel>
      <NoteInput value={draft.notes} onChange={(notes) => set({ notes })} placeholder="Tempo, grip, seat height…" />

      <FieldLabel>More</FieldLabel>
      <View style={{ gap: space.sm }}>
        <Row icon="progress" label="See history" onPress={() => { onClose(); router.push({ pathname: '/exercise/[id]', params: { id: item.exerciseId, name: displayName(item) } }) }} />
        <Row icon="swap" label="Swap for another exercise" onPress={() => setSwapping(true)} />
        {mates.length ? (
          <Row
            icon="loop"
            label={`Take out of superset with ${mates.map(displayName).join(', ')}`}
            onPress={() => {
              onEdit([...storeNoteSupersets(session), { type: 'exercise.unsuperset', sessionExerciseId: item.id }])
              onClose()
            }}
          />
        ) : session.exercises.length > 1 ? (
          <Row icon="loop" label="Superset with another exercise" onPress={() => setPairing(true)} />
        ) : null}
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Row icon="up" label="Move up" disabled={index <= 0} onPress={() => move(-1)} flex />
          <Row icon="down" label="Move down" disabled={index >= ids.length - 1} onPress={() => move(1)} flex />
        </View>
        {confirmRemove ? (
          <Row icon="trash" label={`Remove ${displayName(item)} from ${session.name}`} danger onPress={() => {
            onEdit([{ type: 'exercise.remove', sessionExerciseId: item.id }])
            onClose()
          }} />
        ) : (
          <Row icon="trash" label="Remove from this session" danger onPress={() => setConfirmRemove(true)} />
        )}
      </View>
    </Sheet>
  )
}

/** Add an exercise from the library to the end of a session. */
export function AddExerciseSheet({ session, open, onClose, onEdit }: { session: Session; open: boolean; onClose: () => void; onEdit: (edits: PlanEdit[]) => void }) {
  return (
    <Sheet open={open} onClose={onClose} title={`Add to ${session.name}`}>
      <ExercisePicker
        onPick={(e) => {
          onEdit([{ type: 'exercise.add', sessionId: session.id, exerciseId: e.id, sets: 3, repsMin: 8, repsMax: 12, restSeconds: 90 }])
          onClose()
        }}
      />
      <T v="small" style={{ marginTop: space.md }}>Added as 3 × 8–12 with 90s rest. Tap it afterwards to change that.</T>
    </Sheet>
  )
}

function ExercisePicker({ exclude, onPick }: { exclude?: string; onPick: (e: Exercise) => void }) {
  const [q, setQ] = useState('')
  const search = useExerciseSearch(q)
  const results = (search.data ?? []).filter((e) => e.id !== exclude)
  return (
    <View>
      <TextInput
        value={q}
        onChangeText={setQ}
        returnKeyType="search"
        placeholder="Search exercises"
        placeholderTextColor={color.faint}
        selectionColor={color.ember}
        style={styles.input}
        accessibilityLabel="Search exercises"
      />
      <View style={{ marginTop: space.md, gap: 6 }}>
        {search.error ? <T v="small" style={{ color: color.danger }}>{(search.error as Error).message}</T> : null}
        {results.map((e) => (
          <Press key={e.id} onPress={() => onPick(e)} style={styles.option} accessibilityLabel={`Choose ${e.name}`}>
            <View style={{ flex: 1 }}>
              <T v="bodyStrong">{e.name}</T>
              <T v="small">{[...e.muscleGroups.slice(0, 2), ...e.equipment.slice(0, 1)].join(' · ')}</T>
            </View>
            <Icon name="plus" size={18} tint={color.ember} />
          </Press>
        ))}
        {!search.isLoading && !results.length && !search.error ? <T v="small">No exercises match "{q}".</T> : null}
      </View>
    </View>
  )
}

function Row({ icon, label, onPress, danger, disabled, flex }: { icon: 'swap' | 'up' | 'down' | 'trash' | 'loop' | 'progress'; label: string; onPress: () => void; danger?: boolean; disabled?: boolean; flex?: boolean }) {
  const tint = danger ? color.danger : color.chalk
  return (
    <Press onPress={onPress} disabled={disabled} accessibilityLabel={label} style={[styles.row, flex && { flex: 1 }, disabled && { opacity: 0.35 }]}>
      <Icon name={icon} size={18} tint={tint} />
      <T v="bodyStrong" style={{ color: tint, flexShrink: 1 }}>{label}</T>
    </Press>
  )
}

const styles = StyleSheet.create({
  input: { height: 50, borderRadius: radius.sm, backgroundColor: color.raised, paddingHorizontal: space.lg, color: color.chalk, fontFamily: font.medium, fontSize: 16 },
  toggle: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.md },
  switch: { width: 50, height: 30, borderRadius: 15, backgroundColor: color.lineStrong, padding: 3 },
  switchOn: { backgroundColor: color.ember },
  knob: { width: 24, height: 24, borderRadius: 12, backgroundColor: color.chalk },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.sm, backgroundColor: color.raised },
  option: { flexDirection: 'row', alignItems: 'center', padding: space.md, borderRadius: radius.sm, backgroundColor: color.raised },
})
