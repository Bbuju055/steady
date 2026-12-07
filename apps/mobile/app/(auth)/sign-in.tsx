import * as AppleAuthentication from 'expo-apple-authentication'
import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, StyleSheet, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Hero3D } from '../../components/three/Hero3D'
import { Button, Press, Rise, T } from '../../components/ui'
import { useAuth } from '../../lib/auth'
import { supabase } from '../../lib/supabase'
import { color, font, radius, space } from '../../lib/theme'

type Mode = 'signIn' | 'signUp'

export default function SignIn() {
  const insets = useSafeAreaInsets()
  const [mode, setMode] = useState<Mode>('signIn')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null)

  const valid = /\S+@\S+\.\S+/.test(email) && password.length >= 8

  async function submit() {
    setBusy(true)
    setMessage(null)
    const creds = { email: email.trim().toLowerCase(), password }
    const { data, error } = mode === 'signIn' ? await supabase.auth.signInWithPassword(creds) : await supabase.auth.signUp(creds)
    setBusy(false)
    if (error) {
      setMessage({ tone: 'error', text: friendly(error.message) })
      return
    }
    if (mode === 'signUp' && !data.session) {
      setMessage({ tone: 'info', text: `Check ${creds.email} for a confirmation link, then sign in.` })
      setMode('signIn')
    }

  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: color.bg }}>
      <View style={[styles.wrap, { paddingTop: insets.top + space.lg, paddingBottom: insets.bottom + space.xl }]}>
        <Rise i={0}>
          <T v="eyebrow" style={{ color: color.ember }}>
            Steady
          </T>
        </Rise>
        <Hero3D height={250} />
        <Rise i={1}>
          <T v="display">Bring your plan.</T>
          <T v="display" style={{ color: color.muted }}>
            Walk in ready.
          </T>
        </Rise>
        <Rise i={2}>
          <T v="body" style={{ color: color.muted, marginTop: space.md, maxWidth: 340 }}>
            Upload the program you already have. Steady maps every day, every set and every rest, with a demo for each exercise.
          </T>
        </Rise>

        {Platform.OS === 'ios' && process.env.EXPO_PUBLIC_EMAIL_SIGN_IN !== '1' ? (
          <Rise i={3} style={{ gap: space.md, marginTop: space.xl }}>
            <AppleSignIn />
          </Rise>
        ) : (
        <Rise i={3} style={{ gap: space.md, marginTop: space.xl }}>
          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="Email"
            placeholderTextColor={color.faint}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            style={styles.input}
          />
          <TextInput
            value={password}
            onChangeText={setPassword}
            placeholder={mode === 'signUp' ? 'Password (8+ characters)' : 'Password'}
            placeholderTextColor={color.faint}
            secureTextEntry
            autoComplete={mode === 'signUp' ? 'new-password' : 'current-password'}
            textContentType={mode === 'signUp' ? 'newPassword' : 'password'}
            onSubmitEditing={() => valid && submit()}
            style={styles.input}
          />
          {message ? (
            <T v="small" style={{ color: message.tone === 'error' ? color.danger : color.sage }}>
              {message.text}
            </T>
          ) : null}
          <Button label={mode === 'signIn' ? 'Sign in' : 'Create account'} onPress={submit} loading={busy} disabled={!valid} />
          <Press onPress={() => setMode(mode === 'signIn' ? 'signUp' : 'signIn')} style={{ alignSelf: 'center', padding: space.sm }}>
            <T v="small">
              {mode === 'signIn' ? 'New here? ' : 'Have an account? '}
              <T v="small" style={{ color: color.chalk }}>
                {mode === 'signIn' ? 'Create an account' : 'Sign in'}
              </T>
            </T>
          </Press>
        </Rise>
        )}
      </View>
    </KeyboardAvoidingView>
  )
}

/**
 * Sign in with Apple, the only way in on iPhone. Apple hands back an identity token and
 * Supabase turns it into a Steady session; the auth gate then routes into the app.
 */
function AppleSignIn() {
  const [available, setAvailable] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const account = useAuth().error

  useEffect(() => {
    AppleAuthentication.isAvailableAsync()
      .then(setAvailable)
      .catch(() => setAvailable(false))
  }, [])

  async function signIn() {
    setBusy(true)
    setError(null)
    try {
      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
      })
      if (!credential.identityToken) {
        setError("Apple didn't send a sign-in token. Try again.")
        return
      }
      const { error: authError } = await supabase.auth.signInWithIdToken({ provider: 'apple', token: credential.identityToken })
      if (authError) setError(friendly(authError.message))
    } catch (e) {
      if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return
      setError(e instanceof Error ? e.message : 'Sign in with Apple failed. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (available === false) return <T v="small" style={{ color: color.danger }}>Sign in with Apple isn't available on this device.</T>
  return (
    <View style={{ gap: space.sm, opacity: busy || available === null ? 0.6 : 1 }} pointerEvents={busy || available === null ? 'none' : 'auto'}>
      <AppleAuthentication.AppleAuthenticationButton
        buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
        buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
        cornerRadius={radius.lg}
        style={{ height: 56, width: '100%' }}
        onPress={signIn}
      />
      {error ?? account ? <T v="small" style={{ color: color.danger }}>{error ?? account}</T> : <T v="small" style={{ textAlign: 'center' }}>Your plan and workouts sync to your Apple ID.</T>}
    </View>
  )
}

function friendly(message: string) {
  if (/provider is not enabled|unsupported provider/i.test(message)) return 'Sign in with Apple is not switched on for Steady yet.'
  if (/invalid login/i.test(message)) return 'That email and password do not match.'
  if (/already registered/i.test(message)) return 'That email already has an account. Sign in instead.'
  if (/rate limit/i.test(message)) return 'Too many tries. Wait a minute and try again.'
  return message
}

const styles = StyleSheet.create({
  wrap: { flex: 1, paddingHorizontal: space.xl, justifyContent: 'flex-end' },
  input: {
    height: 56,
    borderRadius: radius.md,
    backgroundColor: color.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.lineStrong,
    paddingHorizontal: space.lg,
    color: color.chalk,
    fontFamily: font.medium,
    fontSize: 16,
  },
})
