import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Image, StyleSheet, View } from 'react-native'
import { Sheet } from '../components/edit'
import { Icon } from '../components/Icon'
import { TopBar } from '../components/TopBar'
import { Button, Card, ErrorState, Press, Rise, Screen, Spinner, T } from '../components/ui'
import { api, type CheckIn } from '../lib/api'
import { removePhotos } from '../lib/check-ins'
import { useCheckIns, useMe, usePhotoUrls } from '../lib/queries'
import { color, radius, space } from '../lib/theme'
import { fromKg } from '../lib/units'

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })

/** Every check-in, newest first, with first-versus-latest photos side by side. */
export default function CheckIns() {
  const router = useRouter()
  const qc = useQueryClient()
  const { data: me } = useMe()
  const kg = (me?.displayWeightUnit ?? 'LBS') === 'KG'
  const u = kg ? 'kg' : 'lb'
  const list = useCheckIns()
  const all = list.data ?? []
  const urls = usePhotoUrls(all.flatMap((c) => c.photoPaths))
  const [deleting, setDeleting] = useState<CheckIn | null>(null)

  const remove = useMutation({
    mutationFn: async (c: CheckIn) => {
      const { photoPaths } = await api.deleteCheckIn(c.id)
      await removePhotos(photoPaths)
    },
    onSuccess: async () => {
      setDeleting(null)
      await qc.invalidateQueries({ queryKey: ['check-ins'] })
    },
  })

  if (list.isLoading) return <Spinner />
  if (list.error) return <Screen bar={<TopBar title="Check-ins" />}><ErrorState message={(list.error as Error).message} onRetry={() => void list.refetch()} /></Screen>

  const withPhotos = all.filter((c) => c.photoPaths.length)
  const first = withPhotos.at(-1)
  const latest = withPhotos[0]
  const src = (path: string | undefined) => (path && urls.data?.[path] ? { uri: urls.data[path] } : undefined)

  return (
    <Screen bar={<TopBar title="Check-ins" right={<Press onPress={() => router.push('/check-in')} accessibilityLabel="New check-in" style={styles.new}><Icon name="plus" size={18} /></Press>} />}>
      {all.length === 0 ? (
        <View style={{ marginTop: space.xl, gap: space.md }}>
          <T v="title">No check-ins yet</T>
          <T v="body" style={{ color: color.muted }}>Once a week, log your weight, a few photos and a note. Seeing them side by side is the best motivation there is.</T>
          <Button label="Check in now" onPress={() => router.push('/check-in')} />
        </View>
      ) : null}

      {first && latest && first.id !== latest.id ? (
        <Rise i={0}>
          <Card>
            <T v="heading">Then and now</T>
            <View style={styles.compare}>
              {[first, latest].map((c) => (
                <View key={c.id} style={{ flex: 1, gap: 6 }}>
                  <View style={styles.big}>{src(c.photoPaths[0]) ? <Image source={src(c.photoPaths[0])} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}</View>
                  <T v="small">{day(c.date)}{c.bodyWeightKg != null ? ` · ${fromKg(c.bodyWeightKg, kg)} ${u}` : ''}</T>
                </View>
              ))}
            </View>
          </Card>
        </Rise>
      ) : null}

      <Rise i={1} style={{ marginTop: space.lg, gap: space.md }}>
        {all.map((c, i) => {
          const before = all.slice(i + 1).find((x) => x.bodyWeightKg != null)
          const diff = c.bodyWeightKg != null && before?.bodyWeightKg != null ? Math.round((fromKg(c.bodyWeightKg, kg) - fromKg(before.bodyWeightKg, kg)) * 10) / 10 : null
          return (
            <Card key={c.id}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={{ flex: 1 }}>
                  <T v="bodyStrong">{day(c.date)}</T>
                  {c.bodyWeightKg != null ? (
                    <T v="small">
                      {fromKg(c.bodyWeightKg, kg)} {u}
                      {diff ? <T v="small" style={{ color: color.muted }}>{`  ${diff > 0 ? '+' : ''}${diff} since last`}</T> : null}
                    </T>
                  ) : null}
                </View>
                <Press onPress={() => setDeleting(c)} accessibilityLabel={`Delete the check-in from ${day(c.date)}`} style={{ padding: space.sm }}>
                  <Icon name="trash" size={16} tint={color.faint} />
                </Press>
              </View>
              {c.photoPaths.length ? (
                <View style={styles.thumbs}>
                  {c.photoPaths.map((p) => (
                    <View key={p} style={styles.thumb}>{src(p) ? <Image source={src(p)} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}</View>
                  ))}
                </View>
              ) : null}
              {c.note ? <T v="body" style={{ marginTop: space.sm, color: color.muted }}>{c.note}</T> : null}
            </Card>
          )
        })}
        {urls.error ? <T v="small" style={{ color: color.danger }}>Photos couldn't load: {(urls.error as Error).message}</T> : null}
      </Rise>

      <Sheet open={!!deleting} onClose={() => setDeleting(null)} title="Delete this check-in?">
        <View style={{ gap: space.md }}>
          <T v="body" style={{ color: color.muted }}>Its weight, note and photos are deleted for good.</T>
          <Button label="Delete check-in" loading={remove.isPending} onPress={() => deleting && remove.mutate(deleting)} />
          <Button label="Cancel" kind="secondary" onPress={() => setDeleting(null)} />
          {remove.error ? <T v="small" style={{ color: color.danger }}>{(remove.error as Error).message}</T> : null}
        </View>
      </Sheet>
    </Screen>
  )
}

const styles = StyleSheet.create({
  new: { width: 44, height: 44, borderRadius: radius.pill, backgroundColor: color.surface, alignItems: 'center', justifyContent: 'center' },
  compare: { flexDirection: 'row', gap: space.md, marginTop: space.md },
  big: { aspectRatio: 3 / 4, borderRadius: radius.md, backgroundColor: color.raised, overflow: 'hidden' },
  thumbs: { flexDirection: 'row', gap: space.sm, marginTop: space.md },
  thumb: { width: 72, aspectRatio: 3 / 4, borderRadius: radius.sm, backgroundColor: color.raised, overflow: 'hidden' },
})
