import { useMutation, useQueryClient } from '@tanstack/react-query'
import * as ImagePicker from 'expo-image-picker'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Image, StyleSheet, View } from 'react-native'
import { FieldLabel, NoteInput, NumberRow, Sheet } from '../components/edit'
import { Icon } from '../components/Icon'
import { TopBar } from '../components/TopBar'
import { Button, Press, Screen, T, tap } from '../components/ui'
import { api } from '../lib/api'
import { uploadPhotos } from '../lib/check-ins'
import { useBodyWeight, useCheckIns, useMe } from '../lib/queries'
import { dateKey } from '../lib/schedule'
import { color, radius, space } from '../lib/theme'
import { fromKg, toKg } from '../lib/units'

const SLOTS = ['Front', 'Side', 'Back'] as const

/** This week's check-in: weight, up to three photos, and a note. Only you can see it. */
export default function CheckInScreen() {
  const router = useRouter()
  const qc = useQueryClient()
  const { data: me } = useMe()
  const kg = (me?.displayWeightUnit ?? 'LBS') === 'KG'
  const u = kg ? 'kg' : 'lb'
  const health = useBodyWeight(kg)
  const previous = useCheckIns().data?.find((c) => c.bodyWeightKg != null)
  const start = health.data?.value ?? (previous?.bodyWeightKg != null ? fromKg(previous.bodyWeightKg, kg) : kg ? 80 : 175)

  const [weight, setWeight] = useState<number | null>(null)
  const [withWeight, setWithWeight] = useState(true)
  const [photos, setPhotos] = useState<(string | null)[]>([null, null, null])
  const [note, setNote] = useState('')
  const [slot, setSlot] = useState<number | null>(null)
  const [pickError, setPickError] = useState<string | null>(null)
  const shown = weight ?? Math.round(start * 10) / 10

  async function pick(from: 'camera' | 'library') {
    if (slot === null) return
    setPickError(null)
    const perm = from === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) {
      setPickError(from === 'camera' ? 'Steady needs camera access. Turn it on in Settings › Steady.' : 'Steady needs photo access. Turn it on in Settings › Steady.')
      return
    }
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, allowsEditing: true, aspect: [3, 4] }
    const res = from === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options)
    if (res.canceled || !res.assets[0]) return
    const uri = res.assets[0].uri
    setPhotos((p) => p.map((x, i) => (i === slot ? uri : x)))
    setSlot(null)
    tap('light')
  }

  const save = useMutation({
    mutationFn: async () => {
      const picked = photos.filter((p): p is string => !!p)
      const photoPaths = await uploadPhotos(picked)
      return api.createCheckIn({
        date: dateKey(new Date()),
        bodyWeightKg: withWeight ? toKg(shown, kg) : null,
        note: note.trim() || null,
        photoPaths,
      })
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['check-ins'] })
      router.back()
    },
  })

  const empty = !withWeight && !note.trim() && photos.every((p) => !p)

  return (
    <Screen bar={<TopBar title="Check in" />} bottomInset={60}>
      <T v="title">This week's check-in</T>
      <T v="small" style={{ marginTop: 4 }}>Private to you. Photos are stored in your account and deleted with it.</T>

      <FieldLabel>Body weight</FieldLabel>
      {withWeight ? (
        <>
          <NumberRow label={`Weight (${u})`} value={shown} step={kg ? 0.1 : 0.2} min={20} max={kg ? 300 : 660} onChange={(v) => setWeight(Math.round(v * 10) / 10)} format={(v) => v.toFixed(1)} />
          <T v="small" style={{ marginTop: space.sm }}>
            {health.data ? 'From Apple Health. ' : ''}
            <T v="small" style={{ color: color.chalk }} onPress={() => setWithWeight(false)}>Skip weight</T>
          </T>
        </>
      ) : (
        <Press onPress={() => setWithWeight(true)} accessibilityLabel="Add your weight" style={styles.add}>
          <Icon name="plus" size={16} tint={color.ember} />
          <T v="bodyStrong">Add your weight</T>
        </Press>
      )}

      <FieldLabel>Photos</FieldLabel>
      <View style={styles.slots}>
        {SLOTS.map((label, i) => (
          <Press key={label} onPress={() => setSlot(i)} accessibilityLabel={photos[i] ? `${label} photo. Change it` : `Add a ${label.toLowerCase()} photo`} style={styles.slot}>
            {photos[i] ? (
              <Image source={{ uri: photos[i]! }} style={StyleSheet.absoluteFill} resizeMode="cover" />
            ) : (
              <View style={{ alignItems: 'center', gap: 6 }}>
                <Icon name="camera" size={22} tint={color.muted} />
                <T v="small">{label}</T>
              </View>
            )}
          </Press>
        ))}
      </View>
      <T v="small" style={{ marginTop: space.sm }}>Same spot and light each week makes changes easy to see.</T>

      <FieldLabel>Note</FieldLabel>
      <NoteInput value={note} onChange={setNote} placeholder="Energy, sleep, how training felt…" />

      <View style={{ marginTop: space.xl, gap: space.sm }}>
        <Button label="Save check-in" disabled={empty} loading={save.isPending} onPress={() => save.mutate()} />
        {save.error ? <T v="small" style={{ color: color.danger }}>{(save.error as Error).message}</T> : null}
      </View>

      <Sheet open={slot !== null} onClose={() => setSlot(null)} title={slot !== null ? `${SLOTS[slot]} photo` : ''}>
        <View style={{ gap: space.sm }}>
          <Button label="Take a photo" kind="secondary" onPress={() => void pick('camera')} icon={<Icon name="camera" size={18} />} />
          <Button label="Choose from your library" kind="secondary" onPress={() => void pick('library')} />
          {slot !== null && photos[slot] ? (
            <Press onPress={() => { setPhotos((p) => p.map((x, i) => (i === slot ? null : x))); setSlot(null) }} accessibilityLabel="Remove this photo" style={{ alignSelf: 'center', padding: space.sm }}>
              <T v="small" style={{ color: color.danger }}>Remove photo</T>
            </Press>
          ) : null}
          {pickError ? <T v="small" style={{ color: color.danger }}>{pickError}</T> : null}
        </View>
      </Sheet>
    </Screen>
  )
}

const styles = StyleSheet.create({
  slots: { flexDirection: 'row', gap: space.sm },
  slot: { flex: 1, aspectRatio: 3 / 4, borderRadius: radius.md, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  add: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.lg, borderRadius: radius.md, backgroundColor: color.surface },
})
