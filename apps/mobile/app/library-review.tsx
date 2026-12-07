import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Figure3D } from '../components/figure3d/Figure3D'
import { TopBar } from '../components/TopBar'
import { Button, Card, Chip, ErrorState, Screen, Spinner, T } from '../components/ui'
import { api, type LibraryCandidate } from '../lib/api'
import { useFigures } from '../lib/figures'
import { color, radius, space } from '../lib/theme'

/**
 * Exercises Claude added that the library doesn't have yet. Claude drafts the cues and the
 * 3D figure, the server checks the figure for clipping, and nothing joins the library until
 * a library reviewer approves it here. Approving switches everyone's custom copy to the new exercise.
 */
export default function LibraryReview() {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['library-candidates'], queryFn: api.libraryCandidates, refetchInterval: 20_000 })
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function act(c: LibraryCandidate, action: 'approve' | 'reject' | 'redraft') {
    setBusy(`${c.id}:${action}`)
    setError(null)
    try {
      await api.reviewCandidate(c.id, action)
      if (action === 'approve') void useFigures.getState().refresh()
      await qc.invalidateQueries({ queryKey: ['library-candidates'] })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Screen bottomInset={60} bar={<TopBar title="Library review" />}>
      <T v="eyebrow">Review</T>
      <T v="title" style={{ marginTop: space.sm }}>New exercises</T>
      <T v="body" style={{ color: color.muted, marginTop: 4 }}>
        Added by Claude for someone's plan. Approve only what you'd coach exactly like this.
      </T>
      {error ? <T v="small" style={{ color: color.danger, marginTop: space.md }}>{error}</T> : null}
      {list.isLoading ? <Spinner /> : list.error ? <ErrorState message={(list.error as Error).message} onRetry={() => list.refetch()} /> : null}
      {list.data && !list.data.length ? <T v="small" style={{ marginTop: space.xl }}>Nothing waiting. New ones appear when someone approves a Claude change with an exercise Steady doesn't have.</T> : null}
      {list.data?.map((c) => {
        const d = c.draft
        const problems = c.problems ?? []
        return (
          <View key={c.id} style={{ marginTop: space.lg }}>
            <Card style={{ padding: 0, overflow: 'hidden' }}>
              {d?.spec ? (
                <View style={styles.stage}>
                  <View style={{ flexDirection: 'row' }}>
                    <View style={{ flex: 1 }}><Figure3D spec={d.spec} height={170} still={0} /></View>
                    <View style={{ flex: 1 }}><Figure3D spec={d.spec} height={170} still={1} /></View>
                  </View>
                  <Figure3D spec={d.spec} height={240} />
                </View>
              ) : null}
              <View style={{ padding: space.lg, gap: space.sm }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
                  <T v="heading" style={{ flexShrink: 1 }}>{c.name}</T>
                  <Chip label={statusLabel(c)} tone={c.status === 'DRAFTED' && !problems.length ? 'sage' : c.status === 'FAILED' ? 'ember' : 'amber'} />
                  {c.requests > 1 ? <Chip label={`${c.requests} plans`} /> : null}
                </View>
                {d ? (
                  <>
                    {d.spec ? <T v="small">{d.spec.says}</T> : <T v="small" style={{ color: color.amber }}>No 3D figure: {d.note || 'the drafter could not pose it honestly.'}</T>}
                    <T v="body" style={{ color: color.text }}>{d.rationale}</T>
                    {d.focusCues.map((cue, i) => <T key={i} v="bodyStrong">{i + 1}. {cue}</T>)}
                    <T v="small">{[d.movementPattern, ...d.muscleGroups, ...d.equipment].filter(Boolean).join(' · ')}</T>
                  </>
                ) : c.error ? <T v="small" style={{ color: color.danger }}>{c.error}</T> : <T v="small">Claude is drafting the cues and 3D figure. This takes a few minutes.</T>}
                {problems.length ? (
                  <View style={styles.problems}>
                    <T v="small" style={{ color: color.amber }}>The figure still clips:</T>
                    {problems.slice(0, 6).map((p) => <T key={p} v="small">· {p}</T>)}
                  </View>
                ) : null}
                <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
                  {c.status === 'DRAFTED' && !(d?.spec && problems.length) ? (
                    <Button label="Approve" onPress={() => act(c, 'approve')} disabled={!!busy} style={{ flex: 1 }} />
                  ) : null}
                  {c.status === 'DRAFTED' || c.status === 'FAILED' ? (
                    <Button label="Redraft" kind="secondary" onPress={() => act(c, 'redraft')} disabled={!!busy} style={{ flex: 1 }} />
                  ) : null}
                  <Button label="Reject" kind="secondary" onPress={() => act(c, 'reject')} disabled={!!busy} style={{ flex: 1 }} />
                </View>
              </View>
            </Card>
          </View>
        )
      })}
    </Screen>
  )
}

function statusLabel(c: LibraryCandidate) {
  if (c.status === 'DRAFTED') return c.problems?.length ? 'Needs a redraft' : 'Ready to review'
  if (c.status === 'FAILED') return 'Draft failed'
  if (c.status === 'DRAFTING') return 'Drafting'
  return 'Waiting'
}

const styles = StyleSheet.create({
  stage: { backgroundColor: color.bg },
  problems: { padding: space.md, borderRadius: radius.sm, backgroundColor: color.amberSoft, gap: 2 },
})
