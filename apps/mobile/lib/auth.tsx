import type { Session } from '@supabase/supabase-js'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { claimPhone, phoneOwner } from './account-guard'
import { api } from './api'
import { noteSession } from './phone-owner'
import { isRetryable } from './workout-store'
import { DEMO } from './demo'
import { supabase } from './supabase'

interface AuthState {
  ready: boolean
  signedIn: boolean
  email: string | null

  provider: 'apple' | 'email' | null

  userId: string | null

  error: string | null
}

const AuthContext = createContext<AuthState>({ ready: false, signedIn: false, email: null, provider: null, userId: null, error: null })

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(DEMO)

  const [accountFor, setAccountFor] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (DEMO) return
    supabase.auth.getSession().then(({ data }) => {
      noteSession(data.session?.user.id ?? null)
      setSession(data.session)
      setReady(true)
    })
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      noteSession(next?.user.id ?? null)
      setSession(next)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  const userId = session?.user.id ?? null
  useEffect(() => {
    if (!userId && accountFor) setAccountFor(null)
    if (DEMO || !userId || accountFor === userId) return
    setError(null)
    api
      .me()

      .then(() => claimPhone(userId))
      .then(() => setAccountFor(userId))
      .catch(async (e: unknown) => {
        // No signal (or the server is down) on a phone this account already uses: carry on with
        // what the phone holds, so a workout can start or resume in a gym with no signal. Sets
        // this account left waiting at an in-app sign-out come back too (claiming needs no signal
        // when the phone is already this account's).
        const status = (e as { status?: number }).status ?? 0
        if (status !== 401 && isRetryable(status) && (await phoneOwner()) === userId) {
          await claimPhone(userId)
          setAccountFor(userId)
          return
        }
        setError(e instanceof Error ? e.message : 'Could not set up your account.')
        // Signing out returns to the sign-in screen, where the error is shown and they can retry.
        void supabase.auth.signOut()
      })
  }, [userId, accountFor])

  const value: AuthState = DEMO
    ? { ready: true, signedIn: true, email: 'you@steady.app', provider: 'apple', userId: null, error: null }
    : {
        // Hold the gate while a new sign-in's account is being set up, so no screen asks for data first.
        ready: ready && (!userId || accountFor === userId || error !== null),
        signedIn: !!session && accountFor === userId,
        email: session?.user.email ?? null,
        provider: !session ? null : session.user.app_metadata?.provider === 'apple' ? 'apple' : 'email',
        userId: session && accountFor === userId ? userId : null,
        error,
      }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)

export async function signOut() {
  if (!DEMO) await supabase.auth.signOut()
}
