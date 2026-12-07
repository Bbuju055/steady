import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as AppleAuthentication from 'expo-apple-authentication'
import Constants from 'expo-constants'
import * as Updates from 'expo-updates'
import { useRouter } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Linking, Platform, Share, StyleSheet, TextInput, View } from 'react-native'
import { Sheet } from '../../components/edit'
import { Icon, type IconName } from '../../components/Icon'
import { PlansSheet } from '../../components/PlansSheet'
import { Button, ErrorState, Press, Rise, Screen, Spinner, T, tap } from '../../components/ui'
import { api, SITE_URL, type CalendarProvider, type Me } from '../../lib/api'
import { signOut, useAuth } from '../../lib/auth'
import { CALENDAR_NAMES, calendarsKey, connectCalendar, connectService, useCalendarAccess, useCalendars } from '../../lib/calendar'
import { connectHealth, useHealth } from '../../lib/health'
import { proHint, usePro } from '../../lib/pro'
import { disableLetterPush, enableLetterPush, forgetPushDevice, usePush } from '../../lib/push'
import { keys, useBodyWeight, useConnector, useMe, useToolContext } from '../../lib/queries'
import { color, font, radius, space } from '../../lib/theme'
import { parkForSignOut } from '../../lib/account-guard'
import { clearOfflineCache } from '../../lib/offline-cache'
import { TEST_TOOLS, useTestOffline } from '../../lib/test-offline'
import { useWorkout } from '../../lib/workout-store'
import { restStatus } from '../../modules/rest-activity'
import { clearWatch } from '../../lib/watch'
import { clearWidget } from '../../lib/widget'
import { removeAllPhotos } from '../../lib/check-ins'

/** You: profile, training settings, Apple Health, plans and data, and the account itself. */
export default function You() {
  const router = useRouter()
  const qc = useQueryClient()
  const { email, provider, userId } = useAuth()
  const { data: me, isLoading, error, refetch } = useMe()
  const plan = useToolContext().data?.activePlan ?? null
  const pro = usePro()
  const askEffort = useWorkout((s) => s.askEffort)
  // Logged sets the server hasn't got yet. Signing out would throw them away, so say so first.
  const unsynced = useWorkout((s) => s.pending.length)
  const testOff = useTestOffline((s) => s.on)
  const setTestOff = useTestOffline((s) => s.set)
  const setAskEffort = useWorkout((s) => s.setAskEffort)
  const health = useHealth()
  const kg = (me?.displayWeightUnit ?? 'LBS') === 'KG'
  const weight = useBodyWeight(kg)
  const rest = useQuery({ queryKey: ['rest-status'], queryFn: restStatus, enabled: Platform.OS === 'ios' })

  const [sheet, setSheet] = useState<null | 'name' | 'signout' | 'delete' | 'plans'>(null)
  const [name, setName] = useState('')
  const [typed, setTyped] = useState('')

  const update = useMutation({
    mutationFn: (patch: { name?: string; displayWeightUnit?: 'LBS' | 'KG' }) => api.updateMe(patch),
    onSuccess: (saved) => {
      qc.setQueryData<Me>(keys.me, saved)
      void qc.invalidateQueries({ queryKey: ['history'] })
      void qc.invalidateQueries({ queryKey: ['body-weight'] })
    },
  })
  const connect = useMutation({ mutationFn: connectHealth })
  const push = usePush()
  const togglePush = useMutation({ mutationFn: () => (push.enabled ? disableLetterPush() : enableLetterPush()) })
  const connector = useConnector()
  const claude = connector.data?.links.find((l) => l.client === 'claude' && l.connected) ?? null
  const exportData = useMutation({
    mutationFn: async () => {
      const data = await api.exportAccount()
      await Share.share({ title: 'Steady export', message: JSON.stringify(data, null, 2) })
    },
  })
  // Leaving the account clears what this phone holds for it, so the next person starts clean.
  const leave = async () => {
    qc.clear()
    await clearOfflineCache()

    await parkForSignOut(userId)
    useHealth.getState().setConnected(false)
    useCalendarAccess.getState().setConnected(false)
    await forgetPushDevice().catch(() => undefined)
    clearWidget()
    clearWatch()
    await signOut()
  }
  const out = useMutation({ mutationFn: leave })
  const resend = useMutation({ mutationFn: () => useWorkout.getState().flush() })
  const openSignOut = () => {
    setSheet('signout')
    out.reset()
    if (useWorkout.getState().pending.length) resend.mutate()
  }
  const remove = useMutation({
    mutationFn: async () => {
      // Apple asks apps to unlink Sign in with Apple when an account is deleted, and that needs
      // a fresh code from Apple. Asked first, so cancelling the Apple sheet cancels the delete.
      const appleCode = await freshAppleCode()
      if (appleCode === 'cancelled') return
      // Photos live in storage, outside the database; remove them first while still signed in.
      // The whole folder goes, not just the photos saved check-ins point at. If this fails the
      // account stays, so a retry never leaves photos behind a deleted account.
      await removeAllPhotos()
      await api.deleteAccount(appleCode)
      await leave()
    },
  })

  if (isLoading) return <Spinner />
  if (!me) return <Screen><ErrorState message={(error as Error)?.message ?? 'Could not load your profile.'} onRetry={refetch} /></Screen>

  const version = Constants.expoConfig?.version ?? ''
  const restLine =
    Platform.OS !== 'ios' || !rest.data
      ? null
      : !rest.data.liveActivities
        ? 'Live Activities are off for Steady'
        : rest.data.notifications === 'denied'
          ? 'Rest-done alerts are off'
          : 'On'

  return (
    <Screen>
      <Rise i={0}>
        <T v="eyebrow">You</T>
        <T v="title" numberOfLines={1} style={{ marginTop: space.sm }}>{me.name || 'Your account'}</T>
        <T v="small">{email ?? me.email}{provider === 'apple' ? ' · Signed in with Apple' : ''}</T>
      </Rise>

      <Rise i={1}>
        <Group title="Profile">
          <Row label="Name" onPress={() => { setName(me.name ?? ''); setSheet('name') }} last>
            <T v="small" numberOfLines={1} style={{ maxWidth: 160, color: me.name ? color.muted : color.faint }}>{me.name || 'Add'}</T>
            <Icon name="chevron" size={16} tint={color.faint} />
          </Row>
        </Group>
      </Rise>

      <Rise i={1}>
        <Group>
          <Row icon="spark" label="Steady Pro" hint={pro.data ? proHint(pro.data) : undefined} last onPress={() => router.push('/pro')} />
        </Group>
      </Rise>

      <Rise i={1}>
        <Group title="Training">
          <Row label="Weight unit" last={false}>
            <View style={styles.segment}>
              {(['LBS', 'KG'] as const).map((u) => (
                <Press key={u} onPress={() => { if (me.displayWeightUnit !== u) { tap('light'); update.mutate({ displayWeightUnit: u }) } }} accessibilityRole="radio" accessibilityState={{ selected: me.displayWeightUnit === u }} accessibilityLabel={u === 'LBS' ? 'Pounds' : 'Kilograms'} style={[styles.segBtn, me.displayWeightUnit === u && styles.segOn]}>
                  <T v="small" style={{ color: me.displayWeightUnit === u ? color.bg : color.chalk }}>{u === 'LBS' ? 'lb' : 'kg'}</T>
                </Press>
              ))}
            </View>
          </Row>
          <Row label="Rate each set's effort" hint="Asks how many reps you had left" last={Platform.OS !== 'ios'}>
            <Switch on={askEffort} onChange={setAskEffort} label="Rate each set's effort" />
          </Row>
          {Platform.OS === 'ios' ? (
            <Row label="Lock-screen rest timer" hint={restLine && restLine !== 'On' ? 'Turn it on in Settings › Steady' : 'Shows rest on the lock screen and buzzes when it ends'} last onPress={restLine && restLine !== 'On' ? () => void Linking.openSettings() : undefined}>
              <T v="small" style={{ color: restLine === 'On' ? color.sage : color.amber }}>{restLine ?? '…'}</T>
            </Row>
          ) : null}
        </Group>
        {update.error ? <T v="small" style={{ color: color.danger, marginTop: space.sm }}>{(update.error as Error).message}</T> : null}
      </Rise>

      {Platform.OS === 'ios' ? (
        <Rise i={2}>
          <Group title="Apple Health">
            {health.connected ? (
              <>
                <Row label="Workouts" hint="Finished sessions save as strength training" last={false}>
                  <T v="small" style={{ color: color.sage }}>Connected</T>
                </Row>
                <Row label="Body weight" last={false}>
                  <T v="numberSmall">{weight.data ? `${weight.data.value} ${kg ? 'kg' : 'lb'}` : weight.isLoading ? '…' : '–'}</T>
                </Row>
                <Row label="Sleep and heart" hint="Shape the line on Today. They stay on this phone." last={false}>
                  <T v="small" style={{ color: color.sage }}>On</T>
                </Row>
                <Row label="Stop using Apple Health" hint="Remove access fully in Health › Profile › Apps" last onPress={() => health.setConnected(false)} />
              </>
            ) : (
              <View style={{ padding: space.lg, gap: space.md }}>
                <T v="small">Save your workouts to Apple Health and see your body weight here. Your sleep, heart rate variability and resting heart rate can shape the line on Today; they never leave this phone.</T>
                <Button label="Connect Apple Health" kind="secondary" loading={connect.isPending} onPress={() => connect.mutate()} />
                {connect.error ? <T v="small" style={{ color: color.danger }}>{(connect.error as Error).message}</T> : null}
              </View>
            )}
          </Group>
        </Rise>
      ) : null}

      {Platform.OS === 'ios' ? (
        <Rise i={2}>
          <Group title="Notifications">
            <Row label="Weekly letter" hint="8 AM on the first day of your week, when there's a letter" last onPress={() => togglePush.mutate()}>
              <T v="small" style={{ color: push.enabled ? color.sage : color.muted }}>{togglePush.isPending ? '…' : push.enabled ? 'On' : 'Off'}</T>
            </Row>
          </Group>
          {togglePush.error ? <T v="small" style={{ color: color.danger, marginTop: space.sm }}>{(togglePush.error as Error).message}</T> : null}
        </Rise>
      ) : null}

      <Rise i={3}>
        <Group title="Plans and data">
          {plan ? <Row icon="plan" label="Your plans" hint={plan.name} last={false} onPress={() => setSheet('plans')} /> : null}
          {plan ? <Row icon="undo" label="Plan history" last={false} onPress={() => router.push('/history')} /> : null}
          <Row icon="upload" label={exportData.isPending ? 'Preparing your data…' : 'Export your data'} hint="Every plan, version and workout as one file" last onPress={() => exportData.mutate()} />
        </Group>
        {exportData.error ? <T v="small" style={{ color: color.danger, marginTop: space.sm }}>{(exportData.error as Error).message}</T> : null}
      </Rise>

      <Rise i={4}>
        <Group title="Connected apps">
          {claude ? (
            <Row icon="spark" label="Claude" hint={claude.lastUsedAt ? `Last used ${new Date(claude.lastUsedAt).toLocaleDateString()}` : 'Connected'} last onPress={() => router.push('/claude')}>
              <T v="small" style={{ color: color.sage }}>Connected</T>
              <Icon name="chevron" size={16} tint={color.faint} />
            </Row>
          ) : (
            <Row icon="spark" label="Use Steady from Claude" hint="Build and adjust plans in Claude, approve them here" last onPress={() => void Linking.openURL(`${SITE_URL}/connector`)} />
          )}
        </Group>
        <Calendars />
      </Rise>

      <Rise i={4}>
        {TEST_TOOLS ? (
          <Group title="Test build">
            <Row label="Act offline" hint="Every request fails as if there were no signal" last={false}>
              <Switch on={testOff} onChange={setTestOff} label="Act offline" />
            </Row>
            <Row label="Restart Steady" hint="Starts the app again from what it saved, like a cold launch" last onPress={() => void Updates.reloadAsync()} />
          </Group>
        ) : null}
        <Group>
          <Row label="Sign out" last={false} onPress={openSignOut} />
          <Row label="Delete account" danger last onPress={() => { setTyped(''); setSheet('delete') }} />
        </Group>
        <T v="small" style={{ textAlign: 'center', marginTop: space.lg, color: color.faint }}>Steady {version}</T>
      </Rise>

      <Sheet open={sheet === 'name'} onClose={() => setSheet(null)} title="Your name" footer={<Button label="Save" disabled={!name.trim()} loading={update.isPending} onPress={() => update.mutate({ name: name.trim() }, { onSuccess: () => setSheet(null) })} />}>
        <TextInput value={name} onChangeText={setName} autoFocus maxLength={80} returnKeyType="done" placeholder="Your name" placeholderTextColor={color.faint} selectionColor={color.ember} style={styles.input} accessibilityLabel="Your name" />
      </Sheet>

      <Sheet open={sheet === 'signout'} onClose={() => setSheet(null)} title="Sign out of Steady?">
        <View style={{ gap: space.md }}>
          <T v="body" style={{ color: color.muted }}>Your plans and workouts stay in your account. {provider === 'apple' ? 'Sign in with Apple to get back to them.' : 'Sign in again to get back to them.'}</T>
          {unsynced > 0 ? (
            <View style={styles.warn}>
              <T v="bodyStrong" style={{ color: color.danger }}>
                {resend.isPending ? 'Sending your last sets…' : `${unsynced} ${unsynced === 1 ? 'set hasn’t' : 'sets haven’t'} reached your account yet`}
              </T>
              {!resend.isPending ? <T v="small" style={{ marginTop: 4 }}>They’re only on this phone. If you sign out now, they wait here and go to your account when you sign in on this phone again.</T> : null}
            </View>
          ) : null}
          {unsynced > 0 ? <Button label="Send them now" loading={resend.isPending} onPress={() => resend.mutate()} /> : null}
          <Button label={unsynced > 0 ? 'Sign out anyway' : 'Sign out'} kind={unsynced > 0 ? 'secondary' : 'primary'} loading={out.isPending} disabled={resend.isPending} onPress={() => out.mutate()} />
          <Button label="Cancel" kind="secondary" onPress={() => setSheet(null)} />
          {out.error ? <T v="small" style={{ color: color.danger }}>{(out.error as Error).message}</T> : null}
        </View>
      </Sheet>

      <Sheet open={sheet === 'delete'} onClose={() => setSheet(null)} title="Delete your account?">
        <View style={{ gap: space.md }}>
          <T v="body" style={{ color: color.muted }}>This deletes your plans, history and sign-in for good. It can't be undone, so export your data first if you want a copy. Apple will ask you to confirm once, so Steady can also unlink your Apple ID.</T>
          <T v="small" style={{ color: color.chalk }}>Type DELETE to confirm.</T>
          <TextInput value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} placeholder="DELETE" placeholderTextColor={color.faint} selectionColor={color.danger} style={[styles.input, { letterSpacing: 2 }]} accessibilityLabel="Type DELETE to confirm" />
          <Press onPress={() => remove.mutate()} disabled={typed.trim() !== 'DELETE' || remove.isPending} accessibilityLabel="Delete my account" style={[styles.danger, typed.trim() !== 'DELETE' && { opacity: 0.4 }]}>
            <Icon name="trash" size={18} tint={color.danger} />
            <T v="bodyStrong" style={{ color: color.danger }}>{remove.isPending ? 'Deleting…' : 'Delete my account'}</T>
          </Press>
          {remove.error ? <T v="small" style={{ color: color.danger }}>{(remove.error as Error).message}</T> : null}
        </View>
      </Sheet>

      {plan ? <PlansSheet open={sheet === 'plans'} current={plan} onClose={() => setSheet(null)} /> : null}
    </Screen>
  )
}

/**
 * You › Calendars: this iPhone's calendars, and Google and Outlook connected directly. Each only
 * tells Steady when you're busy, for the look-ahead line. Google and Outlook show only once the
 * server can connect them.
 */
function Calendars() {
  const qc = useQueryClient()
  const phone = useCalendarAccess()
  const calendars = useCalendars()
  const [open, setOpen] = useState<null | 'phone' | CalendarProvider>(null)
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: calendarsKey })
    void qc.invalidateQueries({ queryKey: ['busy-days'] })
  }
  const turnOnPhone = useMutation({ mutationFn: connectCalendar, onSuccess: () => { refresh(); setOpen(null) } })
  const connect = useMutation({
    mutationFn: connectService,
    onSuccess: (connected) => { refresh(); if (connected) setOpen(null) },
  })
  const disconnect = useMutation({
    mutationFn: (p: CalendarProvider) => api.disconnectCalendar(p),
    onSuccess: () => { refresh(); setOpen(null) },
  })
  const services = calendars.data?.available ?? []
  const connection = (p: CalendarProvider) => calendars.data?.connections.find((c) => c.provider === p) ?? null
  const showPhone = Platform.OS === 'ios'
  if (!showPhone && services.length === 0) return null

  const openSheet = (which: 'phone' | CalendarProvider) => {
    turnOnPhone.reset()
    connect.reset()
    disconnect.reset()
    setOpen(which)
  }
  const current = open && open !== 'phone' ? connection(open) : null

  return (
    <>
      <Group title="Calendars">
        {showPhone ? (
          <Row label="This iPhone" hint="Apple, and accounts added in iOS Settings" last={services.length === 0} onPress={() => openSheet('phone')}>
            <T v="small" style={{ color: phone.connected ? color.sage : color.muted }}>{phone.connected ? 'On' : 'Off'}</T>
            <Icon name="chevron" size={16} tint={color.faint} />
          </Row>
        ) : null}
        {services.map((p, i) => {
          const c = connection(p)
          return (
            <Row key={p} label={CALENDAR_NAMES[p]} hint={c?.accountEmail ?? (p === 'google' ? 'Busy times only' : 'Outlook.com or work Microsoft 365')} last={i === services.length - 1} onPress={() => openSheet(p)}>
              <T v="small" style={{ color: !c ? color.muted : c.needsReconnect ? color.amber : color.sage }}>{!c ? 'Connect' : c.needsReconnect ? 'Reconnect' : 'On'}</T>
              <Icon name="chevron" size={16} tint={color.faint} />
            </Row>
          )
        })}
      </Group>
      <T v="small" style={{ marginTop: space.sm, marginHorizontal: 4, color: color.faint }}>Used to notice when a training day is packed, the evening before.</T>

      <Sheet open={open === 'phone'} onClose={() => setOpen(null)} title="This iPhone's calendars">
        <View style={{ gap: space.md }}>
          <T v="body" style={{ color: color.muted }}>Steady reads when events start and end, on this phone, to notice when a training day is packed. Never titles or people, and nothing leaves this phone.</T>
          {phone.connected ? (
            <>
              <Button label="Stop using this iPhone's calendars" kind="secondary" onPress={() => { phone.setConnected(false); refresh(); setOpen(null) }} />
              <T v="small" style={{ color: color.faint }}>To remove access fully, go to Settings › Steady.</T>
            </>
          ) : (
            <Button label="Turn on" loading={turnOnPhone.isPending} onPress={() => turnOnPhone.mutate()} />
          )}
          {turnOnPhone.error ? <T v="small" style={{ color: color.danger }}>{(turnOnPhone.error as Error).message}</T> : null}
        </View>
      </Sheet>

      <Sheet open={open === 'google' || open === 'microsoft'} onClose={() => setOpen(null)} title={open && open !== 'phone' ? CALENDAR_NAMES[open] : ''}>
        {open && open !== 'phone' ? (
          <View style={{ gap: space.md }}>
            {current && !current.needsReconnect ? (
              <>
                <View style={styles.calCard}>
                  <T v="bodyStrong" numberOfLines={1}>{current.accountEmail ?? CALENDAR_NAMES[open]}</T>
                  <T v="small">{open === 'google' ? 'Main calendar' : 'Default calendar'}{current.lastCheckedAt ? ` · checked ${new Date(current.lastCheckedAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}</T>
                </View>
                <T v="small" style={{ color: color.muted }}>Steady sees only when you're busy. Busy times aren't stored.</T>
                <Press onPress={() => disconnect.mutate(open)} disabled={disconnect.isPending} accessibilityLabel={`Disconnect ${CALENDAR_NAMES[open]}`} style={styles.danger}>
                  <T v="bodyStrong" style={{ color: color.danger }}>{disconnect.isPending ? 'Disconnecting…' : 'Disconnect'}</T>
                </Press>
                {open === 'microsoft' ? <T v="small" style={{ color: color.faint }}>Microsoft keeps Steady listed until you remove it at account.microsoft.com, under Privacy › App access.</T> : null}
              </>
            ) : (
              <>
                {current?.needsReconnect ? <T v="body" style={{ color: color.amber }}>{CALENDAR_NAMES[open]} stopped letting Steady in. Connect again to keep the look-ahead.</T> : null}
                <View style={{ gap: space.sm }}>
                  <T v="body">✓  When you're busy, for the next 8 days</T>
                  <T v="body" style={{ color: color.muted }}>✕  Event titles, places, notes or people</T>
                  <T v="body" style={{ color: color.muted }}>✕  Changing or adding anything</T>
                </View>
                <T v="small" style={{ color: color.muted }}>Busy times aren't stored. Disconnect any time{open === 'google' ? ' and Steady’s access is revoked at Google' : ''}.</T>
                <Button label={`Continue with ${open === 'google' ? 'Google' : 'Microsoft'}`} loading={connect.isPending} onPress={() => connect.mutate(open)} />
                <Button label="Not now" kind="secondary" onPress={() => setOpen(null)} />
              </>
            )}
            {connect.error ? <T v="small" style={{ color: color.danger }}>{(connect.error as Error).message}</T> : null}
            {disconnect.error ? <T v="small" style={{ color: color.danger }}>{(disconnect.error as Error).message}</T> : null}
          </View>
        ) : null}
      </Sheet>
    </>
  )
}

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <View style={{ marginTop: space.xl }}>
      {title ? <T v="eyebrow" style={{ marginBottom: space.sm, marginLeft: 4 }}>{title}</T> : null}
      <View style={styles.group}>{children}</View>
    </View>
  )
}

function Row({ label, hint, icon, children, onPress, danger, last }: { label: string; hint?: string; icon?: IconName; children?: ReactNode; onPress?: () => void; danger?: boolean; last: boolean }) {
  const body = (
    <>
      {icon ? <Icon name={icon} size={18} tint={color.muted} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <T v="bodyStrong" style={danger ? { color: color.danger } : undefined}>{label}</T>
        {hint ? <T v="small" numberOfLines={2}>{hint}</T> : null}
      </View>
      {children}
      {onPress && !children ? <Icon name="chevron" size={16} tint={color.faint} /> : null}
    </>
  )
  const style = [styles.row, !last && styles.rowLine]
  return onPress ? (
    <Press onPress={onPress} accessibilityLabel={label} style={style}>{body}</Press>
  ) : (
    <View style={style}>{body}</View>
  )
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <Press onPress={() => { tap('light'); onChange(!on) }} accessibilityRole="switch" accessibilityState={{ checked: on }} accessibilityLabel={label} style={[styles.switch, on && { backgroundColor: color.ember }]}>
      <View style={[styles.knob, on && { alignSelf: 'flex-end' }]} />
    </Press>
  )
}

const styles = StyleSheet.create({
  group: { borderRadius: radius.md, backgroundColor: color.surface, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, paddingHorizontal: space.lg, paddingVertical: space.md },
  rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line },
  segment: { flexDirection: 'row', padding: 3, borderRadius: radius.pill, backgroundColor: color.raised },
  segBtn: { paddingHorizontal: space.md, height: 30, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', minWidth: 44 },
  segOn: { backgroundColor: color.chalk },
  switch: { width: 46, height: 28, borderRadius: 14, padding: 3, backgroundColor: color.line },
  knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: color.chalk },
  input: { height: 50, borderRadius: radius.sm, backgroundColor: color.raised, paddingHorizontal: space.lg, color: color.chalk, fontFamily: font.medium, fontSize: 16 },
  warn: { padding: space.md, borderRadius: radius.md, backgroundColor: '#FF6B6B1A' },
  calCard: { padding: space.md, borderRadius: radius.md, backgroundColor: color.raised, gap: 2 },
  danger: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, height: 52, borderRadius: radius.md, backgroundColor: '#FF6B6B1A' },
})

/**
 * A one-time Sign in with Apple authorization code for unlinking the Apple ID on delete.
 * 'cancelled' when the person closes the Apple sheet; null when Apple isn't available here
 * (the account is still deleted, just without the unlink).
 */
async function freshAppleCode(): Promise<string | null | 'cancelled'> {
  if (Platform.OS !== 'ios' || !(await AppleAuthentication.isAvailableAsync().catch(() => false))) return null
  try {
    const credential = await AppleAuthentication.signInAsync({ requestedScopes: [] })
    return credential.authorizationCode ?? null
  } catch (error) {
    if ((error as { code?: string }).code === 'ERR_REQUEST_CANCELED') return 'cancelled'
    return null
  }
}
