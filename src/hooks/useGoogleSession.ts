import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AuthError,
  markSignedIn,
  markSignedOut,
  requestToken,
  revokeToken,
  wasSignedIn,
  type Session,
} from '../lib/google'

export type SessionState =
  | { status: 'boot' }
  | { status: 'out'; error: string | null }
  | { status: 'in'; session: Session }

/** Re-request a token silently this long before expiry. */
const REFRESH_BEFORE_MS = 5 * 60_000

export function useGoogleSession() {
  const [state, setState] = useState<SessionState>({ status: 'boot' })
  const signingIn = useRef(false)
  const booted = useRef(false)

  // Boot: try a silent token if the user signed in before.
  useEffect(() => {
    if (booted.current) return
    booted.current = true
    if (!wasSignedIn()) {
      setState({ status: 'out', error: null })
      return
    }
    requestToken()
      .then((session) => setState({ status: 'in', session }))
      .catch(() => {
        markSignedOut()
        setState({ status: 'out', error: null })
      })
  }, [])

  // Schedule the silent refresh just before each token expires.
  useEffect(() => {
    if (state.status !== 'in') return
    const { session } = state
    const delay = Math.max(
      15_000,
      session.expiresAt - Date.now() - REFRESH_BEFORE_MS,
    )
    const t = setTimeout(() => {
      requestToken()
        .then((fresh) => setState({ status: 'in', session: fresh }))
        .catch(() => {
          markSignedOut()
          setState({ status: 'out', error: 'Session expired — sign in again.' })
        })
    }, delay)
    return () => clearTimeout(t)
  }, [state])

  const signIn = useCallback(async () => {
    if (signingIn.current) return
    signingIn.current = true
    try {
      const session = await requestToken()
      markSignedIn()
      setState({ status: 'in', session })
    } catch (e) {
      const msg = e instanceof AuthError ? e.message : 'Sign-in failed.'
      setState({ status: 'out', error: msg })
    } finally {
      signingIn.current = false
    }
  }, [])

  const signOut = useCallback(() => {
    setState((prev) => {
      if (prev.status === 'in') revokeToken(prev.session)
      return { status: 'out', error: null }
    })
    markSignedOut()
  }, [])

  /** Drop back to signed-out when the token is rejected by the API. */
  const expire = useCallback(() => {
    markSignedOut()
    setState({ status: 'out', error: 'Session expired — sign in again.' })
  }, [])

  return { state, signIn, signOut, expire }
}
