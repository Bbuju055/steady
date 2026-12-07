import { useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Figure3D } from '../components/figure3d/Figure3D'
import { FIGURE_SPECS } from '../components/figure3d/specs'
import { TopBar } from '../components/TopBar'
import { Button, Card, Screen, T } from '../components/ui'
import { demoExercises } from '../lib/demo'
import { useFigures } from '../lib/figures'
import { color, radius, space } from '../lib/theme'

// Each figure is its own 3D canvas; phones allow only a handful at once, so show a few per page.
const PER_PAGE = 4

/**
 * Every 3D exercise figure next to its name and what it should show, so each one can be
 * checked by eye. `?only=<slug>` shows one figure; `?still=0|1` freezes the start or end of the
 * rep; `?still=pair` shows start and end side by side.
 */
export default function FiguresReview() {
  const params = useLocalSearchParams<{ only?: string; still?: string; page?: string }>()
  const [page, setPage] = useState(Number(params.page ?? 0))
  const live = useFigures((st) => st.specs)
  const SPECS = { ...FIGURE_SPECS, ...live }
  const names = new Map(demoExercises().map((e) => [e.slug, e.name]))
  const all = Object.keys(SPECS).filter((s) => !params.only || s === params.only)
  const pages = Math.max(1, Math.ceil(all.length / PER_PAGE))
  const slugs = all.slice(page * PER_PAGE, page * PER_PAGE + PER_PAGE)
  const pair = params.still === 'pair'
  const still = params.still !== undefined && !pair ? Number(params.still) : undefined
  return (
    <Screen bottomInset={60} bar={<TopBar title="Exercise demos" />}>
      <View>
        <T v="eyebrow">Review</T>
        <T v="title" style={{ marginTop: space.sm }}>Exercise demos</T>
        <T v="body" style={{ color: color.muted, marginTop: 4 }}>
          {Object.keys(SPECS).length} of {names.size} exercises have a 3D demo. Each one should match how you'd do it in the gym.
        </T>
      </View>
      {slugs.map((slug) => {
        const spec = SPECS[slug]
        return (
          <View key={slug} style={{ marginTop: space.lg }}>
            <Card style={{ padding: 0, overflow: 'hidden' }}>
              <View style={[styles.stage, pair && { flexDirection: 'row' }]}>
                {pair ? (
                  <>
                    <View style={{ flex: 1 }}><Figure3D spec={spec} height={200} still={0} /></View>
                    <View style={{ flex: 1 }}><Figure3D spec={spec} height={200} still={1} /></View>
                  </>
                ) : (
                  <Figure3D spec={spec} height={300} still={still} />
                )}
              </View>
              <View style={{ padding: space.lg }}>
                <T v="heading">{names.get(slug) ?? slug}</T>
                <T v="small" style={{ marginTop: 4 }}>{spec.says}</T>
              </View>
            </Card>
          </View>
        )
      })}
      {pages > 1 ? (
        <View style={styles.pager}>
          <Button label="Previous" kind="secondary" disabled={page === 0} onPress={() => setPage(page - 1)} style={{ flex: 1 }} />
          <T v="small" style={{ width: 64, textAlign: 'center' }}>{page + 1} of {pages}</T>
          <Button label="Next" kind="secondary" disabled={page >= pages - 1} onPress={() => setPage(page + 1)} style={{ flex: 1 }} />
        </View>
      ) : null}
    </Screen>
  )
}

const styles = StyleSheet.create({
  stage: { backgroundColor: color.bg, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  pager: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.xl },
})
