import { useRouter } from 'expo-router'
import { memo, useCallback, useMemo, useRef, useState } from 'react'
import { FlatList, Keyboard, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Sheet } from '../../components/edit'
import { Icon } from '../../components/Icon'
import { LibraryThumb } from '../../components/LibraryThumb'
import { TopBar } from '../../components/TopBar'
import { Button, ErrorState, Press, Spinner, T } from '../../components/ui'
import { isCustom } from '../../lib/api'
import { capitalize, EQUIPMENT, equipmentLine, matchesFilter, planDays, REGIONS, search, sectioned, type Filter, type LibraryItem } from '../../lib/library'
import { figureFor } from '../../lib/figures'
import { useLibrary, useToolContext } from '../../lib/queries'
import { color, font, radius, space } from '../../lib/theme'

const FILTERS: Filter[] = ['All', 'Your plan', ...REGIONS.map((r) => r.label), 'Yours']

type Row = { kind: 'head' } | { kind: 'controls' } | { kind: 'section'; label: string; count: number } | { kind: 'item'; item: LibraryItem; last: boolean } | { kind: 'empty' } | { kind: 'foot'; text: string }

/** Every exercise: search, filter by muscle and equipment, tap one for its demo and cues. */
export default function Library() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const library = useLibrary()
  const plan = useToolContext().data?.activePlan
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('All')
  const [equipment, setEquipment] = useState<Set<string>>(new Set())
  const [equipOpen, setEquipOpen] = useState(false)
  const input = useRef<TextInput>(null)

  const items = useMemo<LibraryItem[]>(() => {
    const used = new Set(planDays(plan).flatMap((d) => d.exerciseIds))
    return (library.data ?? []).map((e) => ({ ...e, custom: isCustom(e), inPlan: used.has(e.id) }))
  }, [library.data, plan])

  const pool = useMemo(() => items.filter((e) => matchesFilter(e, filter, equipment)), [items, filter, equipment])
  const q = query.trim()

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [{ kind: 'head' }, { kind: 'controls' }]
    if (q) {
      const hits = search(pool, q)
      if (!hits.length) return [...out, { kind: 'empty' }]
      out.push({ kind: 'section', label: `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}`, count: 0 })
      hits.forEach((item, i) => out.push({ kind: 'item', item, last: i === hits.length - 1 }))
      return out
    }
    if (!pool.length) return [...out, { kind: 'empty' }]
    const yours = filter === 'Yours' ? [] : pool.filter((e) => e.custom)
    if (yours.length) {
      out.push({ kind: 'section', label: 'Yours', count: yours.length })
      yours.forEach((item, i) => out.push({ kind: 'item', item, last: i === yours.length - 1 }))
    }
    for (const s of sectioned(filter === 'Yours' ? pool : pool.filter((e) => !e.custom))) {
      out.push({ kind: 'section', label: s.label, count: s.items.length })
      s.items.forEach((item, i) => out.push({ kind: 'item', item, last: i === s.items.length - 1 }))
    }
    const demos = items.filter((e) => !e.custom && figureFor(e.slug)).length
    out.push({ kind: 'foot', text: `${demos} of ${items.filter((e) => !e.custom).length} have a 3D demo. New ones are added as they pass review.` })
    return out
  }, [q, pool, filter, items])

  const open = useCallback((item: LibraryItem) => router.push({ pathname: '/library/[id]', params: { id: item.id } }), [router])

  const clearFilters = () => {
    setFilter('All')
    setEquipment(new Set())
  }

  const renderRow = ({ item: row }: { item: Row }) => {
    switch (row.kind) {
      case 'head':
        return (
          <View style={{ paddingBottom: space.sm }}>
            <T v="title">Library</T>
            <T v="small" style={{ marginTop: 2 }}>
              {library.data ? `${items.length} exercises${plan ? ` · ${items.filter((e) => e.inPlan).length} in your plan` : ''}` : ' '}
            </T>
          </View>
        )
      case 'controls':
        return (
          <View style={styles.controls}>
            <Press haptic={null} onPress={() => input.current?.focus()} style={styles.search} accessible={false}>
              <Icon name="search" size={17} tint={color.faint} />
              <TextInput
                ref={input}
                value={query}
                onChangeText={setQuery}
                placeholder={items.length ? `Search ${items.length} exercises` : 'Search exercises'}
                placeholderTextColor={color.faint}
                style={styles.input}
                autoCorrect={false}
                autoCapitalize="none"
                returnKeyType="search"
                clearButtonMode="while-editing"
                accessibilityLabel="Search exercises"
              />
            </Press>
            <View style={styles.chipRow}>
              <Press onPress={() => { Keyboard.dismiss(); setEquipOpen(true) }} style={[styles.chip, styles.equip, equipment.size > 0 && styles.equipOn]} accessibilityLabel={equipment.size ? `Equipment, ${equipment.size} selected` : 'Filter by equipment'}>
                <T v="small" style={{ color: color.chalk, fontSize: 13 }}>Equipment</T>
                {equipment.size ? <T style={styles.count}>{equipment.size}</T> : <Icon name="down" size={12} tint={color.muted} strokeWidth={2.4} />}
              </Press>
              <View style={styles.sep} />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 6, paddingRight: space.xl }} style={{ flex: 1 }}>
                {FILTERS.map((f) => {
                  const on = filter === f
                  return (
                    <Press key={f} onPress={() => { Keyboard.dismiss(); setFilter(on && f !== 'All' ? 'All' : f) }} style={[styles.chip, on && styles.chipOn]} accessibilityState={{ selected: on }} accessibilityLabel={f}>
                      <T v="small" style={{ fontSize: 13, color: on ? color.bg : color.muted, fontFamily: on ? font.semibold : font.medium }}>{f}</T>
                    </Press>
                  )
                })}
              </ScrollView>
            </View>
          </View>
        )
      case 'section':
        return (
          <View style={styles.section}>
            <T v="eyebrow">{row.label}</T>
            {row.count ? <T style={styles.sectionCount}>{row.count}</T> : null}
          </View>
        )
      case 'item':
        return <LibraryRow item={row.item} last={row.last} query={q} onPress={open} />
      case 'empty':
        return q ? (
          <View style={styles.empty}>
            <T v="heading" style={{ textAlign: 'center' }}>Nothing called “{q}”</T>
            <T v="small" style={{ textAlign: 'center', marginTop: space.xs }}>Ask Claude to add it as your own exercise, with cues and a 3D demo drafted for review.</T>
            {filter !== 'All' || equipment.size ? <Button label="Search everything" kind="secondary" onPress={clearFilters} style={{ marginTop: space.lg }} /> : null}
          </View>
        ) : (
          <View style={styles.empty}>
            <T v="heading" style={{ textAlign: 'center' }}>No exercises match</T>
            <T v="small" style={{ textAlign: 'center', marginTop: space.xs }}>Try another muscle, or clear the equipment filter.</T>
            <Button label="Clear filters" kind="secondary" onPress={clearFilters} style={{ marginTop: space.lg }} />
          </View>
        )
      case 'foot':
        return <T v="small" style={styles.foot}>{row.text}</T>
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: color.bg }}>
      <View style={{ paddingTop: insets.top + space.sm, paddingHorizontal: space.xl }}>
        <TopBar />
      </View>
      {library.isLoading ? (
        <Spinner />
      ) : library.error ? (
        <ErrorState message={(library.error as Error).message} onRetry={() => void library.refetch()} />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r, i) => (r.kind === 'item' ? r.item.id : r.kind === 'section' ? `s-${r.label}` : `${r.kind}-${i}`)}
          renderItem={renderRow}
          stickyHeaderIndices={[1]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: space.xl, paddingTop: space.sm, paddingBottom: insets.bottom + space.xxxl }}
          initialNumToRender={20}
        />
      )}

      <Sheet
        open={equipOpen}
        onClose={() => setEquipOpen(false)}
        title="Equipment"
        footer={<Button label={`Show ${pool.length} ${pool.length === 1 ? 'exercise' : 'exercises'}`} onPress={() => setEquipOpen(false)} />}
      >
        <T v="small" style={{ marginBottom: space.md }}>Show exercises that use any of these.</T>
        <View style={styles.eqGrid}>
          {EQUIPMENT.map((k) => {
            const on = equipment.has(k.label)
            const n = items.filter((e) => k.has(e.equipment)).length
            return (
              <Press
                key={k.label}
                onPress={() => setEquipment((s) => { const next = new Set(s); if (on) next.delete(k.label); else next.add(k.label); return next })}
                style={[styles.eq, on && styles.eqOn]}
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${k.label}, ${n} exercises`}
              >
                <T v="bodyStrong" style={{ fontSize: 14, flex: 1 }}>{k.label}</T>
                <T style={[styles.eqCount, on && { color: color.ember }]}>{n}</T>
              </Press>
            )
          })}
        </View>
        {equipment.size ? (
          <Press onPress={() => setEquipment(new Set())} style={{ alignSelf: 'center', padding: space.md }} accessibilityLabel="Clear equipment">
            <T v="small">Clear</T>
          </Press>
        ) : null}
      </Sheet>
    </View>
  )
}

const LibraryRow = memo(function LibraryRow({ item, last, query, onPress }: { item: LibraryItem; last: boolean; query: string; onPress: (item: LibraryItem) => void }) {
  const sub = `${item.muscleGroups.slice(0, 2).map(capitalize).join(', ')} · ${capitalize(equipmentLine(item.equipment))}`
  return (
    <Press onPress={() => onPress(item)} style={[styles.row, last && { borderBottomWidth: 0 }]} accessibilityLabel={`${item.name}${item.custom ? ', yours' : item.inPlan ? ', in your plan' : ''}`}>
      <LibraryThumb exercise={item} size={52} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Highlight text={item.name} query={query} />
        <T v="small" numberOfLines={1} style={{ fontSize: 12, marginTop: 1 }}>{sub}</T>
      </View>
      {item.custom ? <Tag label="Yours" tint={color.amber} bg={color.amberSoft} /> : item.inPlan ? <Tag label="In plan" tint={color.ember} bg={color.emberSoft} /> : null}
    </Press>
  )
})

function Highlight({ text, query }: { text: string; query: string }) {
  const i = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1
  if (i < 0) return <T v="bodyStrong" numberOfLines={1}>{text}</T>
  return (
    <T v="bodyStrong" numberOfLines={1}>
      {text.slice(0, i)}
      <T v="bodyStrong" style={{ color: color.ember }}>{text.slice(i, i + query.length)}</T>
      {text.slice(i + query.length)}
    </T>
  )
}

function Tag({ label, tint, bg }: { label: string; tint: string; bg: string }) {
  return (
    <View style={[styles.tag, { backgroundColor: bg }]}>
      <T style={[styles.tagText, { color: tint }]}>{label}</T>
    </View>
  )
}

const styles = StyleSheet.create({
  controls: { backgroundColor: color.bg, paddingTop: space.sm, paddingBottom: space.sm, marginHorizontal: -space.xl, paddingHorizontal: space.xl },
  search: { flexDirection: 'row', alignItems: 'center', gap: space.sm, height: 42, paddingHorizontal: space.md, borderRadius: 12, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  input: { flex: 1, color: color.chalk, fontFamily: font.regular, fontSize: 15, paddingVertical: 0 },
  chipRow: { flexDirection: 'row', alignItems: 'center', marginTop: space.md, marginRight: -space.xl },
  chip: { paddingHorizontal: 12, height: 32, justifyContent: 'center', borderRadius: radius.pill, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  chipOn: { backgroundColor: color.chalk, borderColor: color.chalk },
  equip: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  equipOn: { borderColor: color.ember, backgroundColor: '#2A1610' },
  count: { fontFamily: font.monoBold, fontSize: 11, color: color.ember },
  sep: { width: StyleSheet.hairlineWidth, height: 20, backgroundColor: color.lineStrong, marginHorizontal: space.sm },
  section: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm, marginTop: space.xl, marginBottom: space.xs },
  sectionCount: { fontFamily: font.mono, fontSize: 11, color: color.faint },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#1C1C1F' },
  tag: { paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6 },
  tagText: { fontFamily: font.semibold, fontSize: 10, letterSpacing: 0.8, textTransform: 'uppercase' },
  empty: { paddingTop: space.xxxl, paddingHorizontal: space.lg },
  foot: { textAlign: 'center', fontSize: 12, color: color.faint, marginTop: space.xl },
  eqGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  eq: { width: '48.5%', flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.md, height: 48, borderRadius: 12, backgroundColor: color.raised, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  eqOn: { backgroundColor: color.emberSoft, borderColor: color.ember },
  eqCount: { fontFamily: font.mono, fontSize: 11, color: color.faint },
})
