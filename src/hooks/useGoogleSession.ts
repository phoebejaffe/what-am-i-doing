import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AuthError,
  SessionRevokedError,
  hasStoredSession,
  refreshSession,
  restoreSession,
  signInWithGoogle,
  signOutFromGoogle,
  type Session,
} from '../lib/google'

export type SessionState =
  | { status: 'boot' }
  | { status: 'out'; error: string | null }
  | { status: 'in'; session: Session }

/** Re-request a token silently this long before expiry. */
const REFRESH_BEFORE_MS = 30 * 60_000
const REFRESH_CHECK_MS = 60_000
const AUTH_RECOVERY_MIN_INTERVAL_MS = 30_000

export function useGoogleSession() {
  const [state, setState] = useState<SessionState>({ status: 'boot' })
  const signingIn = useRef(false)
  const recoveryInFlight = useRef(false)
  const lastRecoveryAt = useRef(0)

  // Boot: restore the saved backend-backed session if one exists.
  useEffect(() => {
    let cancelled = false
    restoreSession()
      .then((session) => {
        if (cancelled) return
        setState(
          session
            ? { status: 'in', session }
            : { status: 'out', error: null },
        )
      })
      .catch((e) => {
        if (cancelled) return
        const msg =
          e instanceof SessionRevokedError
            ? null
            : e instanceof AuthError
              ? e.message
              : 'Could not restore the saved session.'
        setState({ status: 'out', error: msg })
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Refresh before expiry while open, and soon after the window regains focus.
  useEffect(() => {
    if (state.status !== 'in') return
    let cancelled = false

    const check = () => {
      if (state.session.expiresAt - Date.now() > REFRESH_BEFORE_MS) return
      refreshSession('steady')
        .then((session) => {
          if (!cancelled) setState({ status: 'in', session })
        })
        .catch((e) => {
          if (cancelled) return
          if (e instanceof SessionRevokedError) {
            setState({
              status: 'out',
              error: 'Session expired — sign in again.',
            })
          }
        })
    }

    const onVisible = () => {
      if (document.visibilityState === 'visible') check()
    }

    const interval = window.setInterval(check, REFRESH_CHECK_MS)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', onVisible)
    check()
    return () => {
      cancelled = true
      window.clearInterval(interval)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [state])

  const signIn = useCallback(async () => {
    if (signingIn.current) return
    signingIn.current = true
    try {
      if (state.status !== 'in' && hasStoredSession()) {
        try {
          const session = await refreshSession('steady')
          setState({ status: 'in', session })
          return
        } catch (e) {
          if (!(e instanceof SessionRevokedError)) throw e
        }
      }
      const session = await signInWithGoogle()
      setState({ status: 'in', session })
    } catch (e) {
      const msg = e instanceof AuthError ? e.message : 'Sign-in failed.'
      setState({ status: 'out', error: msg })
    } finally {
      signingIn.current = false
    }
  }, [state.status])

  const signOut = useCallback(() => {
    signOutFromGoogle()
    setState({ status: 'out', error: null })
  }, [])

  /** Try the saved refresh token when the Calendar API rejects the access token. */
  const expire = useCallback(() => {
    const now = Date.now()
    if (
      recoveryInFlight.current ||
      now - lastRecoveryAt.current < AUTH_RECOVERY_MIN_INTERVAL_MS
    ) {
      return
    }
    recoveryInFlight.current = true
    lastRecoveryAt.current = now
    refreshSession('steady')
      .then((session) => setState({ status: 'in', session }))
      .catch((e) => {
        if (e instanceof SessionRevokedError) {
          setState({
            status: 'out',
            error: 'Session expired — sign in again.',
          })
        }
      })
      .finally(() => {
        recoveryInFlight.current = false
      })
  }, [])

  return { state, signIn, signOut, expire }
}
