import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Share, StyleSheet, TextInput, View } from 'react-native'
import { api, type ImportView, type Plan, type PlanListItem } from '../lib/api'
import { keys, usePlanEdit } from '../lib/queries'
import { color, font, radius, space } from '../lib/theme'
import { FieldLabel, NumberRow, Sheet } from './edit'
import { Icon } from './Icon'
import { Button, Chip, Press, T } from './ui'
import { currentWeekChoice, WeekSetup, type WeekChoice } from './WeekSetup'

type Mode = 'list' | 'blank' | 'rename' | 'start'

/** Saved for later and never trained: starting it asks how the week runs first. */
const isSaved = (p: PlanListItem) => !p.isActive && p._count.workoutLogs === 0
const sameWeek = (a: WeekChoice, b: WeekChoice) =>
  a.mode === b.mode && a.weekStartsOn === b.weekStartsOn && a.trainingDays.length === b.trainingDays.length && a.trainingDays.every((d) => b.trainingDays.includes(d))

/** Every plan you have: switch between them, rename, copy or share the current one, or start a blank one. */
export function PlansSheet({ open, current, onClose }: { open: boolean; current: Plan; onClose: () => void }) {
  const qc = useQueryClient()
  const router = useRouter()
  const [mode, setMode] = useState<Mode>('list')
  const [name, setName] = useState('')
  const [days, setDays] = useState(3)
  const plans = useQuery({ queryKey: ['plans'], queryFn: api.listPlans, enabled: open })
  // Imports still being read or waiting for a look, so leaving the import screen loses nothing.
  const imports = useQuery({ queryKey: ['imports'], queryFn: api.listImports, enabled: open, select: waitingImports })
  const [startId, setStartId] = useState<string | null>(null)
  const [week, setWeek] = useState<WeekChoice | null>(null)
  const starting = useQuery({ queryKey: ['plan', startId], queryFn: () => api.plan(startId!), enabled: open && !!startId })
  const startingPlan = starting.data

  const done = async () => {
    await qc.invalidateQueries({ queryKey: keys.context })
    await qc.invalidateQueries({ queryKey: ['plans'] })
    setMode('list')
    onClose()
  }
  const activate = useMutation({ mutationFn: api.activatePlan, onSuccess: done })
  const start = useMutation({
    mutationFn: async (choice: WeekChoice) => {
      if (!startingPlan) return
      if (!sameWeek(choice, currentWeekChoice(startingPlan))) {
        await api.editPlan(startingPlan.id, startingPlan.currentVersion, [{ type: 'schedule.set', ...choice }])
      }
      await api.activatePlan(startingPlan.id)
    },
    onSuccess: async () => {
      setStartId(null)
      setWeek(null)
      await done()
    },
  })
  const copy = useMutation({ mutationFn: () => api.duplicatePlan(current.id), onSuccess: done })
  const create = useMutation({ mutationFn: () => api.createPlan(name.trim(), days), onSuccess: done })
  const share = useMutation({
    mutationFn: async () => {
      const { url } = await api.sharePlan(current.id)
      await Share.share({ message: `${current.name}, my training plan on Steady: ${url}`, url })
    },
  })
  const stop = useMutation({ mutationFn: () => api.stopSharing(current.id) })
  const rename = usePlanEdit()
  const error = (activate.error ?? copy.error ?? create.error ?? share.error ?? stop.error) as Error | null

  if (mode === 'start') {
    const back = () => {
      setMode('list')
      setStartId(null)
      setWeek(null)
      start.reset()
    }
    const choice = week ?? (startingPlan ? currentWeekChoice(startingPlan) : null)
    return (
      <Sheet
        open={open}
        onClose={back}
        title="How do you train?"
        footer={
          <View style={{ paddingTop: space.md }}>
            {start.error ? <T v="small" style={{ marginBottom: space.sm, color: color.danger }}>{(start.error as Error).message}</T> : null}
            <Button label="Start this plan" disabled={!choice} loading={start.isPending} onPress={() => { if (choice) start.mutate(choice) }} icon={<Icon name="spark" size={18} tint="#140600" />} />
          </View>
        }
      >
        <T v="small" style={{ marginBottom: space.lg }}>
          {startingPlan ? `${startingPlan.name} becomes your current plan. ${current.name} is kept, and you can switch back any time.` : 'Loading the plan…'}
        </T>
        {starting.error ? <T v="small" style={{ color: color.danger }}>{(starting.error as Error).message}</T> : null}
        {startingPlan && choice ? <WeekSetup plan={startingPlan} value={choice} onChange={setWeek} /> : null}
      </Sheet>
    )
  }

  if (mode === 'rename') {
    const next = name.trim()
    const close = () => {
      setMode('list')
      onClose()
    }
    const save = () => {
      if (next === current.name) close()
      else rename.mutate([{ type: 'plan.update', name: next }], { onSuccess: close })
    }
    return (
      <Sheet open={open} onClose={() => setMode('list')} title="Rename plan" footer={<View style={{ paddingTop: space.md }}><Button label="Save" disabled={!next} loading={rename.isPending} onPress={save} /></View>}>
        <FieldLabel>Name</FieldLabel>
        <TextInput value={name} onChangeText={setName} onSubmitEditing={() => { if (next) save() }} autoFocus selectTextOnFocus maxLength={80} returnKeyType="done" placeholderTextColor={color.faint} selectionColor={color.ember} style={styles.input} accessibilityLabel="Plan name" />
        {rename.error ? <T v="small" style={{ color: color.danger, marginTop: space.md }}>{(rename.error as Error).message}</T> : null}
      </Sheet>
    )
  }

  if (mode === 'blank') {
    return (
      <Sheet open={open} onClose={() => setMode('list')} title="New plan" footer={<View style={{ paddingTop: space.md }}><Button label="Create plan" disabled={!name.trim()} loading={create.isPending} onPress={() => create.mutate()} /></View>}>
        <FieldLabel>Name</FieldLabel>
        <TextInput value={name} onChangeText={setName} autoFocus maxLength={80} returnKeyType="done" placeholder="e.g. Summer strength" placeholderTextColor={color.faint} selectionColor={color.ember} style={styles.input} accessibilityLabel="Plan name" />
        <FieldLabel>Training days</FieldLabel>
        <NumberRow label="Days per week" value={days} min={1} max={7} onChange={setDays} />
        <T v="small" style={{ marginTop: space.sm }}>You'll get {days} empty days to fill. Your current plan is kept; you can switch back any time.</T>
        {error ? <T v="small" style={{ color: color.danger, marginTop: space.md }}>{error.message}</T> : null}
      </Sheet>
    )
  }

  return (
    <Sheet open={open} onClose={onClose} title="Your plans">
      <View style={{ gap: 6 }}>
        {(plans.data ?? []).map((p) => (
          <Press
            key={p.id}
            disabled={p.isActive || activate.isPending}
            onPress={() => {
              if (isSaved(p)) {
                setStartId(p.id)
                setWeek(null)
                setMode('start')
              } else activate.mutate(p.id)
            }}
            accessibilityLabel={p.isActive ? `${p.name}, current plan` : isSaved(p) ? `Start ${p.name}` : `Switch to ${p.name}`}
            style={[styles.row, p.isActive && styles.rowOn]}
          >
            <View style={{ flex: 1 }}>
              <T v="bodyStrong" numberOfLines={1}>{p.name}</T>
              <T v="small">{p.isActive ? 'Current plan' : isSaved(p) ? 'Saved for later · tap to start' : `${p._count.sessions} days · tap to switch`}</T>
            </View>
            {p.isActive ? <Icon name="check" size={18} tint={color.ember} /> : isSaved(p) ? <Chip label="Saved" tone="ember" /> : null}
          </Press>
        ))}
        {(imports.data ?? []).map((i) => (
          <Press
            key={i.id}
            onPress={() => {
              onClose()
              router.push(`/import/${i.id}`)
            }}
            accessibilityLabel={i.status === 'PARSING' ? `${importName(i)}, still being read` : `Review ${importName(i)}`}
            style={styles.row}
          >
            <View style={{ flex: 1 }}>
              <T v="bodyStrong" numberOfLines={1}>{importName(i)}</T>
              <T v="small">{i.status === 'PARSING' ? 'Imported · still reading it' : 'Imported · waiting for your look'}</T>
            </View>
            <Chip label={i.status === 'PARSING' ? 'Reading' : 'Review'} tone="ember" />
          </Press>
        ))}
        {plans.isLoading ? <T v="small">Loading your plans…</T> : null}
        {plans.error ? <T v="small" style={{ color: color.danger }}>{(plans.error as Error).message}</T> : null}
      </View>
      {error ? <T v="small" style={{ color: color.danger, marginTop: space.md }}>{error.message}</T> : null}
      <View style={{ gap: space.sm, marginTop: space.xl }}>
        <Action icon="edit" label="Rename this plan" sub={current.name} onPress={() => { setName(current.name); setMode('rename') }} />
        <Action icon="swap" label={`Copy "${current.name}"`} sub="Try changes without touching the original" busy={copy.isPending} onPress={() => copy.mutate()} />
        <Action icon="plus" label="Start a blank plan" sub="Build one yourself, day by day" onPress={() => { setName(''); setMode('blank') }} />
        <Action icon="upload" label="Import a plan" sub="From a doc, a PDF, photos or pasted text" onPress={() => { onClose(); router.push('/import') }} />
      </View>
      <View style={{ gap: space.sm, marginTop: space.xl }}>
        <Action icon="link" label={`Share "${current.name}"`} sub="A link to the plan as it is now. Your workouts and weights stay private." busy={share.isPending} onPress={() => share.mutate()} />
        {stop.isSuccess ? (
          <T v="small" style={{ textAlign: 'center' }}>{stop.data.revoked ? 'Links to this plan are off. Copies people made are theirs.' : 'This plan had no live links.'}</T>
        ) : (
          <Press onPress={() => stop.mutate()} disabled={stop.isPending} accessibilityLabel="Turn off links to this plan" style={{ alignSelf: 'center', padding: space.sm }}>
            <T v="small" style={{ color: color.muted }}>{stop.isPending ? 'Turning links off…' : 'Turn off links to this plan'}</T>
          </Press>
        )}
      </View>
    </Sheet>
  )
}

const IMPORT_DAYS = 30

function waitingImports(list: ImportView[]): ImportView[] {
  const since = Date.now() - IMPORT_DAYS * 24 * 60 * 60 * 1000
  return list.filter((i) => (i.status === 'PARSING' || i.status === 'NEEDS_REVIEW') && new Date(i.createdAt).getTime() >= since)
}

function importName(i: ImportView): string {
  return i.draft?.program.name?.trim() || i.fileName?.trim() || 'Pasted plan'
}

function Action({ icon, label, sub, onPress, busy }: { icon: 'edit' | 'swap' | 'plus' | 'upload' | 'link'; label: string; sub: string; onPress: () => void; busy?: boolean }) {
  return (
    <Press onPress={onPress} disabled={busy} accessibilityLabel={label} style={[styles.row, busy && { opacity: 0.5 }]}>
      <Icon name={icon} size={18} tint={color.ember} />
      <View style={{ flex: 1 }}>
        <T v="bodyStrong" numberOfLines={1}>{label}</T>
        <T v="small">{sub}</T>
      </View>
    </Press>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.sm, backgroundColor: color.raised, borderWidth: 1, borderColor: 'transparent' },
  rowOn: { borderColor: '#FF5B2466' },
  input: { height: 50, borderRadius: radius.sm, backgroundColor: color.raised, paddingHorizontal: space.lg, color: color.chalk, fontFamily: font.medium, fontSize: 16 },
})
