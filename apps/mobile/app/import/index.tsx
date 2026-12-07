import AsyncStorage from '@react-native-async-storage/async-storage'
import * as DocumentPicker from 'expo-document-picker'
import { useRouter } from 'expo-router'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Image, Keyboard, type ScrollView, StyleSheet, TextInput, View } from 'react-native'
import Animated, { FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated'
import { Icon } from '../../components/Icon'
import { Hero3D } from '../../components/three/Hero3D'
import { TopBar } from '../../components/TopBar'
import { Button, Chip, Press, Rise, Screen, T, tap } from '../../components/ui'
import { api, needsPro } from '../../lib/api'
import { MAX_PLAN_PHOTOS, PhotoAccessError, pickPlanPhotos, type PlanPhoto } from '../../lib/plan-photos'
import { PRO_KEY, usePro } from '../../lib/pro'
import { color, font, radius, space } from '../../lib/theme'

const TYPES = [
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/pdf',
  'text/plain',
  'text/markdown',
]

/** Remembered once the person agrees to the AI step, so they're asked only once. */
const AI_CONSENT_KEY = 'steady.aiConsent.v1'

const PHOTO_STAGES = ['Reading your photos', 'Finding your training days', 'Reading every set, rep and rest', 'Matching exercises to demos', 'Keeping your notes and progression']
const STAGES = ['Reading your document', 'Finding your training days', 'Reading every set, rep and rest', 'Matching exercises to demos', 'Keeping your notes and progression']

export default function ImportStart() {
  const router = useRouter()
  const qc = useQueryClient()
  const pro = usePro()

  const locked = !!pro.data && !pro.data.pro && !pro.data.freeImportAvailable
  const toPaywall = () => router.push({ pathname: '/pro/paywall', params: { feature: 'import' } })
  const [mode, setMode] = useState<'pick' | 'photos' | 'paste'>('pick')
  // Kept after a failed read, so trying again doesn't mean retaking every page.
  const [photos, setPhotos] = useState<PlanPhoto[]>([])

  const [preparing, setPreparing] = useState(0)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [consent, setConsent] = useState(false)
  const scroller = useRef<ScrollView>(null)
  const pasteBox = useRef<View>(null)
  const scrollY = useRef(0)
  const keyboardTop = useRef<number | null>(null)
  const typing = useRef(false)

  const fitAboveKeyboard = (animated: boolean) => {
    const top = keyboardTop.current
    if (!typing.current || top === null) return
    pasteBox.current?.measureInWindow((_x, y, _w, h) => {
      const shift = y + h - (top - space.md)
      if (Math.abs(shift) > 1) scroller.current?.scrollTo({ y: Math.max(0, scrollY.current + shift), animated })
    })
  }
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      keyboardTop.current = e.endCoordinates.screenY
      fitAboveKeyboard(true)
    })
    const hide = Keyboard.addListener('keyboardDidHide', () => (keyboardTop.current = null))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])

  useEffect(() => {
    AsyncStorage.getItem(AI_CONSENT_KEY)
      .then((v) => v === 'yes' && setConsent(true))
      .catch(() => undefined)
  }, [])

  function toggleConsent() {
    const next = !consent
    setConsent(next)
    void (next ? AsyncStorage.setItem(AI_CONSENT_KEY, 'yes') : AsyncStorage.removeItem(AI_CONSENT_KEY)).catch(() => undefined)
  }

  async function run(work: () => Promise<{ id: string; status: string; error: string | null }>) {
    setError(null)
    try {
      let view = await work()
      // The plan is read in the background; check back until it's ready. Leaving this screen
      // loses nothing: the import waits in Your plans and on its own screen.
      const until = Date.now() + 150_000
      while (view.status === 'PARSING' && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 2000))
        view = await api.getImport(view.id).catch(() => view)
      }
      if (view.status === 'FAILED') {
        setBusy(null)
        setError(view.error ?? "That file didn't look like a workout plan.")
        return
      }
      router.replace(`/import/${view.id}`)
    } catch (e) {
      setBusy(null)
      if (needsPro(e)) {
        void qc.invalidateQueries({ queryKey: PRO_KEY })
        toPaywall()
        return
      }
      setError((e as Error).message)
    }
  }

  async function pickFile() {
    if (locked) return toPaywall()
    if (!consent) {
      setError('Tick the box above first, so Claude can read your plan.')
      return
    }
    const res = await DocumentPicker.getDocumentAsync({ type: TYPES, copyToCacheDirectory: true, multiple: false })
    if (res.canceled || !res.assets[0]) return
    const a = res.assets[0]
    if (a.size && a.size > 10 * 1024 * 1024) {
      setError('That file is larger than 10 MB.')
      return
    }
    setBusy(a.name)
    await run(() => api.createImportFromFile({ uri: a.uri, name: a.name, mimeType: a.mimeType, webFile: (a as { file?: File }).file }))
  }

  async function addPhotos(from: 'camera' | 'library') {
    if (locked) return toPaywall()
    if (!consent) {
      setError('Tick the box above first, so Claude can read your plan.')
      return
    }
    setError(null)
    try {
      const added = await pickPlanPhotos(from, MAX_PLAN_PHOTOS - photos.length, setPreparing).finally(() => setPreparing(0))
      if (!added.length) return
      setPhotos((p) => [...p, ...added].slice(0, MAX_PLAN_PHOTOS))
      tap('light')
    } catch (e) {
      setError(e instanceof PhotoAccessError ? e.message : "Couldn't open that photo. Try another.")
    }
  }

  async function submitPhotos() {
    if (locked) return toPaywall()
    if (!consent) {
      setError('Tick the box above first, so Claude can read your plan.')
      return
    }
    setBusy(photos.length === 1 ? 'your photo' : 'your photos')
    await run(() => api.createImportFromPhotos(photos))
  }

  async function submitText() {
    if (locked) return toPaywall()
    setBusy('your text')
    await run(() => api.createImportFromText(text))
  }

  if (busy) return <Reading name={busy} stages={mode === 'photos' ? PHOTO_STAGES : STAGES} />

  return (
    <Screen bottomInset={40} keyboard scrollRef={scroller} onScrollY={(y) => (scrollY.current = y)} bar={<TopBar icon="close" />}>
        <Rise i={0}>
          <T v="eyebrow" style={{ color: color.ember }}>Import</T>
          <T v="title" style={{ marginTop: space.sm }}>Bring the plan you already follow.</T>
          <T v="body" style={{ color: color.muted, marginTop: space.sm }}>
            From a coach, a Google Doc, a PDF, a photo of a printout or your notes. Steady keeps your sets, reps, rest, supersets, swaps and progression rules exactly as written.
          </T>
        </Rise>

        {locked ? (
          <Rise i={1} style={styles.used}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <T v="bodyStrong" style={{ flex: 1 }}>Your first import was on us</T>
              <Chip label="Used" />
            </View>
            <T v="small" style={{ marginTop: space.xs }}>Imports after the first are part of Steady Pro. Building and editing plans yourself stays free.</T>
          </Rise>
        ) : null}

        <Rise i={1}>
          <Press onPress={toggleConsent} style={styles.consent} accessibilityRole="checkbox" accessibilityState={{ checked: consent }}>
            <View style={[styles.box, consent && styles.boxOn]}>{consent ? <Icon name="check" size={14} tint={color.bg} /> : null}</View>
            <T v="small" style={{ flex: 1, color: color.muted }}>
              I agree that Steady sends my plan (its text, or the photos I add) to Anthropic, whose AI model Claude reads it and maps it into workouts. Anthropic doesn't use it to train models.
            </T>
          </Press>
        </Rise>

        <Rise i={1} style={styles.tabs}>
          {(['pick', 'photos', 'paste'] as const).map((m) => (
            <Press key={m} onPress={() => setMode(m)} style={[styles.tab, mode === m && styles.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: mode === m }}>
              <T v="bodyStrong" style={{ color: mode === m ? color.bg : color.muted }}>{TAB_LABEL[m]}</T>
            </Press>
          ))}
        </Rise>

        {mode === 'pick' ? (
          <Animated.View key="pick" entering={FadeIn.duration(200)}>
            <Press onPress={pickFile} style={styles.drop} accessibilityLabel="Choose a file">
              <View style={styles.dropIcon}><Icon name="doc" size={28} tint={color.ember} /></View>
              <T v="heading" style={{ marginTop: space.lg }}>Choose a file</T>
              <T v="small" style={{ marginTop: 4 }}>.docx, PDF or .txt, up to 10 MB</T>
            </Press>
            {locked ? <Button label="Import with Pro" style={{ marginTop: space.lg }} onPress={toPaywall} /> : null}
            <T v="small" style={{ marginTop: space.lg, textAlign: 'center' }}>
              Google Doc? In Docs, File, then Download, then Microsoft Word.
            </T>
          </Animated.View>
        ) : mode === 'photos' ? (
          <Animated.View key="photos" entering={FadeIn.duration(200)}>
            {photos.length === 0 && preparing === 0 ? (
              <Press onPress={() => addPhotos('camera')} style={styles.drop} accessibilityLabel="Take a photo of your plan">
                <View style={styles.dropIcon}><Icon name="camera" size={28} tint={color.ember} /></View>
                <T v="heading" style={{ marginTop: space.lg }}>Take a photo of your plan</T>
                <T v="small" style={{ marginTop: 4, textAlign: 'center', paddingHorizontal: space.lg }}>A printout, a whiteboard or a notebook page. Up to {MAX_PLAN_PHOTOS} pages.</T>
              </Press>
            ) : (
              <View style={styles.pages}>
                {photos.map((p, i) => (
                  <Animated.View key={p.uri} entering={FadeIn.duration(200)} style={styles.page}>
                    <Image source={{ uri: p.uri }} style={styles.pageImage} resizeMode="cover" accessibilityLabel={`Page ${i + 1}`} />
                    <View style={styles.pageNumber}><T v="small" style={{ color: color.chalk, fontWeight: '600' }}>{i + 1}</T></View>
                    <Press
                      onPress={() => setPhotos((all) => all.filter((x) => x.uri !== p.uri))}
                      style={styles.pageRemove}
                      hitSlop={10}
                      accessibilityLabel={`Remove page ${i + 1}`}
                    >
                      <Icon name="close" size={14} tint={color.chalk} strokeWidth={2.4} />
                    </Press>
                  </Animated.View>
                ))}
                {Array.from({ length: preparing }, (_, i) => (
                  <View key={`preparing-${i}`} style={[styles.page, styles.preparing]} accessibilityLabel="Preparing a page">
                    <ActivityIndicator color={color.muted} />
                  </View>
                ))}
                {preparing === 0 && photos.length < MAX_PLAN_PHOTOS ? (
                  <Press onPress={() => addPhotos('camera')} style={[styles.page, styles.addPage]} accessibilityLabel="Add a page">
                    <Icon name="plus" size={22} tint={color.muted} />
                    <T v="small" style={{ marginTop: 4 }}>Add page</T>
                  </Press>
                ) : null}
              </View>
            )}
            {locked ? (
              <Button label="Import with Pro" style={{ marginTop: space.lg }} onPress={toPaywall} />
            ) : photos.length && !preparing ? (
              <Button label={photos.length === 1 ? 'Read this page' : `Read ${photos.length} pages`} style={{ marginTop: space.lg }} onPress={submitPhotos} disabled={!consent} />
            ) : null}
            {photos.length < MAX_PLAN_PHOTOS && !preparing ? (
              <Press onPress={() => addPhotos('library')} style={styles.library} accessibilityLabel="Choose from your photos">
                <Icon name="upload" size={18} tint={color.ember} />
                <T v="bodyStrong" style={{ color: color.ember }}>Choose from your photos</T>
              </Press>
            ) : null}
            <T v="small" style={{ marginTop: space.md, textAlign: 'center' }}>
              Lay the page flat in good light, with all of it in view. Steady keeps only the plan it reads, not the photos.
            </T>
          </Animated.View>
        ) : (
          <Animated.View key="paste" ref={pasteBox} entering={FadeIn.duration(200)} style={{ gap: space.md }}>
            <TextInput
              value={text}
              onChangeText={setText}
              onFocus={() => {
                typing.current = true
                fitAboveKeyboard(true)
              }}
              onBlur={() => (typing.current = false)}
              onContentSizeChange={() => fitAboveKeyboard(false)}
              multiline
              placeholder={'Day 1 — Push\nIncline Dumbbell Press  4 × 6–10  90 sec\n…'}
              placeholderTextColor={color.faint}
              style={styles.paste}
              textAlignVertical="top"
            />
            <Button label={locked ? 'Import with Pro' : 'Read my plan'} onPress={submitText} disabled={!locked && (!consent || text.trim().length < 20)} />
          </Animated.View>
        )}

        {error ? (
          <Animated.View entering={FadeInDown} style={styles.error}>
            <Icon name="warn" size={18} tint={color.danger} />
            <T v="small" style={{ color: color.chalk, flex: 1 }}>{error}</T>
          </Animated.View>
        ) : null}
    </Screen>
  )
}

function Reading({ name, stages: STAGES }: { name: string; stages: string[] }) {
  const [stage, setStage] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setStage((s) => Math.min(STAGES.length - 1, s + 1)), 2200)
    return () => clearInterval(id)
  }, [])
  return (
    <View style={{ flex: 1, backgroundColor: color.bg, justifyContent: 'center', padding: space.xl }}>
      <Hero3D height={300} speed={3.2} progress={(stage + 1) / STAGES.length} />
      <T v="eyebrow" style={{ textAlign: 'center', color: color.ember }}>Reading {name}</T>
      <View style={{ height: 34, marginTop: space.md, alignItems: 'center' }}>
        <Animated.View key={stage} entering={FadeInDown.springify().damping(18)} exiting={FadeOut.duration(150)}>
          <T v="heading" style={{ textAlign: 'center' }}>{STAGES[stage]}</T>
        </Animated.View>
      </View>
      <View style={{ flexDirection: 'row', gap: 6, justifyContent: 'center', marginTop: space.lg }}>
        {STAGES.map((_, i) => (
          <View key={i} style={{ width: i === stage ? 22 : 6, height: 6, borderRadius: 3, backgroundColor: i <= stage ? color.ember : color.line }} />
        ))}
      </View>
      <T v="small" style={{ textAlign: 'center', marginTop: space.xl }}>This usually takes under a minute.</T>
    </View>
  )
}

const TAB_LABEL = { pick: 'File', photos: 'Photos', paste: 'Paste' } as const

const styles = StyleSheet.create({
  used: { marginTop: space.xl, padding: space.lg, borderRadius: radius.md, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  consent: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start', marginTop: space.xl },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: color.lineStrong, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  boxOn: { backgroundColor: color.ember, borderColor: color.ember },
  tabs: { flexDirection: 'row', backgroundColor: color.surface, borderRadius: radius.pill, padding: 4, marginVertical: space.xl },
  tab: { flex: 1, height: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  tabOn: { backgroundColor: color.chalk },
  drop: { borderRadius: radius.lg, borderWidth: 1.5, borderStyle: 'dashed', borderColor: color.lineStrong, paddingVertical: space.xxxl, alignItems: 'center', backgroundColor: color.surface },
  dropIcon: { width: 64, height: 64, borderRadius: 32, backgroundColor: color.emberSoft, alignItems: 'center', justifyContent: 'center' },
  pages: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  page: { width: '31.5%', aspectRatio: 3 / 4, borderRadius: radius.sm, overflow: 'hidden', backgroundColor: color.surface },
  pageImage: { width: '100%', height: '100%' },
  pageNumber: { position: 'absolute', left: 6, bottom: 6, minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: '#000000A6' },
  pageRemove: { position: 'absolute', right: 6, top: 6, width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#000000A6' },
  preparing: { alignItems: 'center', justifyContent: 'center' },
  addPage: { alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderStyle: 'dashed', borderColor: color.lineStrong },
  library: { flexDirection: 'row', gap: space.sm, alignItems: 'center', justifyContent: 'center', marginTop: space.lg, paddingVertical: space.sm },
  paste: { minHeight: 240, borderRadius: radius.md, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.lineStrong, padding: space.lg, color: color.chalk, fontFamily: font.mono, fontSize: 14, lineHeight: 20 },
  error: { flexDirection: 'row', gap: space.sm, alignItems: 'center', marginTop: space.lg, padding: space.md, borderRadius: radius.sm, backgroundColor: '#FF6B6B1A' },
})
