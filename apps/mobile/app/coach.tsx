import AsyncStorage from '@react-native-async-storage/async-storage'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Redirect, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import Animated, { FadeInUp } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon } from '../components/Icon'
import { TopBar } from '../components/TopBar'
import { Button, Press, Spinner, T, tap } from '../components/ui'
import { api, needsPro, type Me, type Plan } from '../lib/api'
import { askCoach, coachContext, describeEdit, useCoach, type CoachMessage } from '../lib/coach'
import { parseInline } from '../lib/inline-markdown'
import { PRO_KEY, useHasPro } from '../lib/pro'
import { keys, useMe, usePlanEdit, useProgress, useToolContext, useWatched } from '../lib/queries'
import { displayName } from '../lib/session-helpers'
import { color, font, radius, space } from '../lib/theme'

const STARTERS = ['Why did my bench press stall?', 'Make my Friday session shorter', 'Swap something easier on my lower back', 'Am I doing enough for my legs?']
const EMPTY: CoachMessage[] = []
/** The coach sends more than an import does (messages, plan, recent workouts), so it asks on its own. */
const COACH_CONSENT_KEY = 'steady.coachConsent.v1'

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** Chat with the coach about your plan. Changes it suggests only happen when you tap Apply. */
export default function Coach() {
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const qc = useQueryClient()
  const hasPro = useHasPro()
  const plan = useToolContext().data?.activePlan ?? null
  const progress = useProgress()
  const { data: me } = useMe()
  const kg = (me?.displayWeightUnit ?? 'LBS') === 'KG'
  const watched = useWatched()
  const messages = useCoach((s) => (plan ? s.threads[plan.id] : undefined)) ?? EMPTY
  const { add, mark, clear } = useCoach()
  const [draft, setDraft] = useState('')
  const scroll = useRef<ScrollView>(null)
  // null while loading. Nothing is sent to Anthropic until the person agrees once.
  const [consent, setConsent] = useState<boolean | null>(null)

  useEffect(() => {
    AsyncStorage.getItem(COACH_CONSENT_KEY)
      .then((v) => setConsent(v === 'yes'))
      .catch(() => setConsent(false))
  }, [])

  const agree = () => {
    tap('light')
    setConsent(true)
    void AsyncStorage.setItem(COACH_CONSENT_KEY, 'yes').catch(() => undefined)
  }

  const send = useMutation({
    mutationFn: async (text: string) => {
      if (!plan) throw new Error('Pick a plan first.')
      const mine: CoachMessage = { id: newId(), role: 'user', content: text }
      add(plan.id, mine)
      const res = await askCoach([...messages, mine], coachContext(plan, progress.data?.workouts ?? [], kg, watched))
      add(plan.id, { id: newId(), role: 'assistant', content: res.reply, ...(res.proposal ? { proposal: res.proposal } : {}), ...(res.watch ? { watch: res.watch } : {}) })
    },
    onError: (e) => {
      // Pro lapsed since the screen opened: the server said so, so show the paywall instead.
      if (needsPro(e)) {
        void qc.invalidateQueries({ queryKey: PRO_KEY })
        router.replace({ pathname: '/pro/paywall', params: { feature: 'coach' } })
      }
    },
  })

  useEffect(() => {
    const t = setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 60)
    return () => clearTimeout(t)
  }, [messages.length, send.isPending])

  if (!hasPro) return <Redirect href={{ pathname: '/pro/paywall', params: { feature: 'coach' } }} />
  if (!plan) return <Spinner />

  const submit = (text = draft) => {
    const t = text.trim()
    if (!t || send.isPending || !consent) return
    setDraft('')
    tap('light')
    send.mutate(t)
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: color.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={{ paddingTop: insets.top + space.sm, paddingHorizontal: space.xl }}>
        <TopBar
          title="Coach"
          right={messages.length ? (
            <Press onPress={() => clear(plan.id)} accessibilityLabel="Start a new conversation" style={{ padding: space.sm }}>
              <T v="small" style={{ color: color.chalk }}>New</T>
            </Press>
          ) : undefined}
        />
      </View>

      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ padding: space.xl, gap: space.md, flexGrow: 1 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
        {messages.length === 0 ? (
          <View style={{ flex: 1, justifyContent: 'flex-end', gap: space.md }}>
            <T v="title">Ask about your training</T>
            <T v="body" style={{ color: color.muted }}>The coach knows your plan and recent workouts. It can suggest changes; nothing changes until you tap Apply, and you can undo from History.</T>
            <View style={{ gap: space.sm, marginTop: space.md }}>
              {STARTERS.map((s) => (
                <Press key={s} onPress={() => submit(s)} disabled={!consent} accessibilityLabel={`Ask: ${s}`} style={[styles.starter, !consent && { opacity: 0.4 }]}>
                  <T v="body">{s}</T>
                </Press>
              ))}
            </View>
          </View>
        ) : (
          messages.map((m) => <Bubble key={m.id} message={m} plan={plan} onDone={(status) => mark(plan.id, m.id, status)} />)
        )}
        {send.isPending ? (
          <View style={[styles.bubble, styles.theirs, { flexDirection: 'row', gap: space.sm, alignItems: 'center' }]}>
            <T v="small">Thinking…</T>
          </View>
        ) : null}
        {send.error ? <T v="small" style={{ color: color.danger }}>{(send.error as Error).message}</T> : null}
      </ScrollView>

      {consent === false ? (
        <View style={[styles.consent, { paddingBottom: Math.max(insets.bottom, space.md) }]}>
          <T v="small" style={{ color: color.muted }}>
            To answer, Steady sends your messages, your plan and a summary of your recent workouts to Anthropic, whose AI model Claude writes the reply. Anthropic doesn't use them to train models. Your name, photos and Apple Health data are never sent.
          </T>
          <Button label="I agree" onPress={agree} />
        </View>
      ) : (
      <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, space.md) }]}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder="Ask the coach…"
          placeholderTextColor={color.faint}
          selectionColor={color.ember}
          multiline
          maxLength={2000}
          style={styles.input}
          accessibilityLabel="Message to the coach"
        />
        <Press onPress={() => submit()} disabled={!draft.trim() || send.isPending} accessibilityLabel="Send" style={[styles.send, (!draft.trim() || send.isPending) && { opacity: 0.4 }]}>
          <Icon name="up" size={18} tint="#140600" strokeWidth={2.4} />
        </Press>
      </View>
      )}
    </KeyboardAvoidingView>
  )
}

/** The coach's suggested watch list, applied only on Apply. */
function WatchCard({ message: m, plan, onDone }: { message: CoachMessage; plan: Plan; onDone: (status: 'applied' | 'declined') => void }) {
  const qc = useQueryClient()
  const name = (id: string) => {
    for (const s of plan.sessions) for (const e of s.exercises) if (e.exerciseId === id) return displayName(e)
    return qc.getQueryData<Me>(keys.me)?.watched?.find((w) => w.exerciseId === id)?.name ?? 'A lift'
  }
  const apply = useMutation({
    mutationFn: () => api.setWatched(m.watch!.exerciseIds),
    onSuccess: (res) => {
      const me = qc.getQueryData<Me>(keys.me)
      if (me) qc.setQueryData<Me>(keys.me, { ...me, watched: res.watched })
      onDone('applied')
    },
  })
  const ids = m.watch!.exerciseIds
  return (
    <View style={styles.proposal}>
      <T v="eyebrow" style={{ color: color.ember }}>Watch lifts</T>
      <T v="bodyStrong" style={{ marginTop: 4 }}>{m.watch!.summary}</T>
      <View style={{ marginTop: space.sm, gap: 4 }}>
        {ids.length ? ids.map((id) => <T key={id} v="small">• {name(id)}</T>) : <T v="small">• Stop watching every lift</T>}
      </View>
      {m.status ? (
        <T v="small" style={{ marginTop: space.md, color: m.status === 'applied' ? color.sage : color.muted }}>
          {m.status === 'applied' ? 'Done. Change it any time from a lift’s page.' : 'Not applied.'}
        </T>
      ) : (
        <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md }}>
          <Button label="Apply" loading={apply.isPending} style={{ flex: 1, height: 46 }} onPress={() => apply.mutate()} />
          <Button label="Not now" kind="secondary" style={{ flex: 1, height: 46 }} onPress={() => onDone('declined')} />
        </View>
      )}
      {apply.error ? <T v="small" style={{ color: color.danger, marginTop: space.sm }}>{(apply.error as Error).message}</T> : null}
    </View>
  )
}

function Bubble({ message: m, plan, onDone }: { message: CoachMessage; plan: Plan; onDone: (status: 'applied' | 'declined') => void }) {
  const edit = usePlanEdit()
  const mine = m.role === 'user'
  return (
    <Animated.View entering={FadeInUp.duration(220)} style={[styles.bubble, mine ? styles.mine : styles.theirs]}>
      <T v="body" style={{ color: mine ? color.bg : color.chalk }}>
        {mine
          ? m.content
          : parseInline(m.content).map((r, i) => (r.bold ? <T key={i} v="body" style={{ fontFamily: font.semibold, color: color.chalk }}>{r.text}</T> : r.text))}
      </T>
      {m.proposal ? (
        <View style={styles.proposal}>
          <T v="eyebrow" style={{ color: color.ember }}>Suggested change</T>
          <T v="bodyStrong" style={{ marginTop: 4 }}>{m.proposal.summary}</T>
          <View style={{ marginTop: space.sm, gap: 4 }}>
            {m.proposal.edits.map((e, i) => (
              <T key={i} v="small">• {describeEdit(e, plan)}</T>
            ))}
          </View>
          {m.status ? (
            <T v="small" style={{ marginTop: space.md, color: m.status === 'applied' ? color.sage : color.muted }}>
              {m.status === 'applied' ? 'Applied. Undo it from the plan’s History.' : 'Not applied.'}
            </T>
          ) : (
            <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md }}>
              <Button label="Apply" loading={edit.isPending} style={{ flex: 1, height: 46 }} onPress={() => edit.mutate(m.proposal!.edits, { onSuccess: () => onDone('applied') })} />
              <Button label="Not now" kind="secondary" style={{ flex: 1, height: 46 }} onPress={() => onDone('declined')} />
            </View>
          )}
          {edit.error ? <T v="small" style={{ color: color.danger, marginTop: space.sm }}>{(edit.error as Error).message}</T> : null}
        </View>
      ) : null}
      {m.watch ? <WatchCard message={m} plan={plan} onDone={onDone} /> : null}
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  starter: { padding: space.lg, borderRadius: radius.md, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  bubble: { maxWidth: '88%', paddingHorizontal: space.lg, paddingVertical: space.md, borderRadius: radius.md },
  mine: { alignSelf: 'flex-end', backgroundColor: color.chalk, borderBottomRightRadius: 6 },
  theirs: { alignSelf: 'flex-start', backgroundColor: color.surface, borderBottomLeftRadius: 6 },
  proposal: { marginTop: space.md, padding: space.md, borderRadius: radius.sm, backgroundColor: color.raised, borderWidth: 1, borderColor: '#FF5B2440' },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.line, backgroundColor: color.bg },
  input: { flex: 1, minHeight: 44, maxHeight: 140, borderRadius: 22, backgroundColor: color.surface, paddingHorizontal: space.lg, paddingTop: 12, paddingBottom: 12, color: color.chalk, fontFamily: font.regular, fontSize: 16 },
  consent: { gap: space.md, paddingHorizontal: space.xl, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.line, backgroundColor: color.bg },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: color.ember, alignItems: 'center', justifyContent: 'center' },
})
