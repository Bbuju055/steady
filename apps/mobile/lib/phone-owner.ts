/**
 * Whose sets this phone may send right now. Queued sets go out with the signed-in account's
 * sign-in, so while the phone hasn't confirmed that the signed-in account is the one its queue
 * belongs to (see account-guard), sending waits.
 */
let sessionUser: string | null | undefined
let claimed: string | null = null

/** The account signed in to Supabase right now, null when signed out. */
export function noteSession(userId: string | null) {
  sessionUser = userId
}

/** The account the phone's workout and queue now belong to. */
export function noteClaimed(userId: string) {
  claimed = userId
}

export function canSend(): boolean {
  // Unknown (tests, the demo build): nothing to guard.
  if (sessionUser === undefined) return true
  return sessionUser !== null && sessionUser === claimed
}
