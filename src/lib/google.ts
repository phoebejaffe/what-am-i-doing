/// <reference types="google.accounts" />

// Same GCP project + web client as Time Block — identity plus read-only
// granular Calendar scopes.
export const SCOPES =
  'openid email https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly'

export type Session = {
  accessToken: string
  expiresAt: number
}

export class AuthError extends Error {}
export class SessionRevokedError extends AuthError {}

type StoredSession = {
  access_token: string
  expires_at: number
  refresh_token?: string
  scope?: string
}

type TokenPayload = {
  access_token?: string
  expires_in?: number
  refresh_token?: string
  scope?: string
  error?: string
  error_description?: string
}

const SESSION_KEY = 'waid.google-session'
const LEGACY_AUTHED_KEY = 'waid.signed-in'
const SYNC_MODE = Boolean(
  (import.meta.env.VITE_CALENDAR_SYNC_URL as string | undefined)?.trim(),
)
const AUTH_ENDPOINT_FALLBACK =
  'https://us-west1-time-blocker-502417.cloudfunctions.net/auth'
const BOOT_REFRESH_TIMEOUT_MS = 45_000
const BOOT_REFRESH_ATTEMPTS = 3
const BOOT_REFRESH_RETRY_DELAY_MS = 1_500
const STEADY_REFRESH_TIMEOUT_MS = 15_000
const INTERACTIVE_AUTH_TIMEOUT_MS = 5 * 60_000
const EXCHANGE_TIMEOUT_MS = 30_000

function clientId(): string {
  const id = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined
  if (!id || id.includes('your-client-id')) {
    throw new Error(
      'Missing VITE_GOOGLE_CLIENT_ID. Copy .env.example to .env and set your OAuth client ID.',
    )
  }
  return id
}

function authEndpoint(): string {
  const url = import.meta.env.VITE_AUTH_ENDPOINT as string | undefined
  return (url || AUTH_ENDPOINT_FALLBACK).replace(/\/+$/, '')
}

function readStoredSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object') return null
    const session = value as Partial<StoredSession>
    if (
      typeof session.access_token !== 'string' ||
      typeof session.expires_at !== 'number'
    ) {
      return null
    }
    return {
      access_token: session.access_token,
      expires_at: session.expires_at,
      refresh_token:
        typeof session.refresh_token === 'string' ? session.refresh_token : undefined,
      scope: typeof session.scope === 'string' ? session.scope : undefined,
    }
  } catch {
    return null
  }
}

function hasSyncIdentityScopes(scope: string | undefined): boolean {
  const granted = new Set((scope ?? '').split(/\s+/))
  const emailGranted =
    granted.has('email') ||
    granted.has('https://www.googleapis.com/auth/userinfo.email')
  return granted.has('openid') && emailGranted
}

export function hasStoredSession(): boolean {
  return readStoredSession() !== null
}

function writeStoredSession(session: StoredSession): void {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session))
    localStorage.removeItem(LEGACY_AUTHED_KEY)
  } catch {
    /* private mode etc. */
  }
}

function clearStoredSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY)
    localStorage.removeItem(LEGACY_AUTHED_KEY)
  } catch {
    /* private mode etc. */
  }
}

function toSession(session: StoredSession): Session {
  return {
    accessToken: session.access_token,
    expiresAt: session.expires_at,
  }
}

function persistTokenPayload(
  payload: TokenPayload,
  previous?: StoredSession,
): Session {
  if (!payload.access_token) {
    throw new AuthError('Auth backend returned no access token')
  }
  const stored: StoredSession = {
    access_token: payload.access_token,
    expires_at: Date.now() + Number(payload.expires_in ?? 3600) * 1000,
    refresh_token: payload.refresh_token ?? previous?.refresh_token,
    scope: payload.scope ?? previous?.scope,
  }
  writeStoredSession(stored)
  return toSession(stored)
}

let gisReady: Promise<void> | null = null

function loadGis(): Promise<void> {
  gisReady ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Failed to load Google sign-in script'))
    document.head.appendChild(script)
  })
  return gisReady
}

async function requestAuthCode(): Promise<string> {
  await loadGis()
  return new Promise<string>((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new AuthError('Authorization timed out'))
    }, INTERACTIVE_AUTH_TIMEOUT_MS)

    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn()
    }

    try {
      const client = google.accounts.oauth2.initCodeClient({
        client_id: clientId(),
        scope: SCOPES,
        include_granted_scopes: false,
        select_account: true,
        ux_mode: 'popup',
        callback: (response) => {
          finish(() => {
            if (response.error) {
              reject(
                new AuthError(
                  response.error_description || response.error || 'Authorization failed',
                ),
              )
            } else {
              resolve(response.code)
            }
          })
        },
        error_callback: (err) => {
          const message =
            (err && typeof err === 'object' && 'message' in err
              ? String((err as { message?: string }).message)
              : null) ||
            (err && typeof err === 'object' && 'type' in err
              ? String((err as { type?: string }).type)
              : null) ||
            'Authorization failed'
          finish(() => reject(new AuthError(message)))
        },
      })
      client.requestCode()
    } catch (err) {
      finish(() =>
        reject(err instanceof Error ? err : new AuthError(String(err))),
      )
    }
  })
}

async function postAuth(
  path: '/exchange' | '/refresh' | '/revoke',
  body: Record<string, string>,
  timeoutMs?: number,
): Promise<TokenPayload> {
  const controller = new AbortController()
  const timer = timeoutMs
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null
  try {
    const resp = await fetch(`${authEndpoint()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    const data = (await resp.json().catch(() => ({}))) as TokenPayload
    if (!resp.ok) {
      const message =
        data.error_description || data.error || `Auth request failed (${resp.status})`
      const error = new AuthError(message) as AuthError & {
        status?: number
        code?: string
      }
      error.status = data.error === 'invalid_grant' ? 401 : resp.status
      error.code = data.error
      throw error
    }
    return data
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new AuthError(`Auth request timed out after ${timeoutMs ?? 0}ms`)
    }
    throw err
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isRevokedRefresh(err: unknown): boolean {
  const status = (err as { status?: number } | null)?.status
  const message = err instanceof Error ? err.message : String(err)
  return status === 401 || /\binvalid_grant\b/.test(message)
}

async function doRefreshSession(kind: 'boot' | 'steady'): Promise<Session> {
  const stored = readStoredSession()
  if (!stored?.refresh_token) {
    throw new SessionRevokedError('No saved Google session')
  }

  const attempts = kind === 'boot' ? BOOT_REFRESH_ATTEMPTS : 1
  const timeoutMs = kind === 'boot' ? BOOT_REFRESH_TIMEOUT_MS : STEADY_REFRESH_TIMEOUT_MS
  let lastError: unknown = null

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const payload = await postAuth(
        '/refresh',
        { refresh_token: stored.refresh_token },
        timeoutMs,
      )
      if (readStoredSession()?.refresh_token !== stored.refresh_token) {
        throw new SessionRevokedError('Saved session changed while refreshing')
      }
      return persistTokenPayload(
        { ...payload, refresh_token: stored.refresh_token },
        stored,
      )
    } catch (err) {
      lastError = err
      if (err instanceof SessionRevokedError || isRevokedRefresh(err)) {
        clearStoredSession()
        throw new SessionRevokedError('Saved Google session expired')
      }
      if (attempt < attempts) {
        await sleep(BOOT_REFRESH_RETRY_DELAY_MS * attempt)
      }
    }
  }

  throw lastError instanceof Error ? lastError : new AuthError('Refresh failed')
}

let refreshInFlight: Promise<Session> | null = null

export function refreshSession(kind: 'boot' | 'steady' = 'steady'): Promise<Session> {
  if (refreshInFlight) return refreshInFlight
  const flight = doRefreshSession(kind)
  refreshInFlight = flight
  return flight.finally(() => {
    if (refreshInFlight === flight) refreshInFlight = null
  })
}

export async function restoreSession(): Promise<Session | null> {
  const stored = readStoredSession()
  if (!stored) return null
  if (SYNC_MODE && !hasSyncIdentityScopes(stored.scope)) {
    clearStoredSession()
    return null
  }
  if (Date.now() < stored.expires_at - 30_000) {
    return toSession(stored)
  }
  try {
    return await refreshSession('boot')
  } catch (err) {
    if (err instanceof SessionRevokedError) throw err
    // Offline, timeout, and cold-backend failures are recoverable. Keep the
    // expired session active so the normal refresh loop can retry silently.
    return toSession(stored)
  }
}

export async function signInWithGoogle(): Promise<Session> {
  const code = await requestAuthCode()
  const payload = await postAuth('/exchange', { code }, EXCHANGE_TIMEOUT_MS)
  if (!payload.refresh_token) {
    throw new AuthError('Google did not return a refresh token')
  }
  return persistTokenPayload({ ...payload, scope: payload.scope ?? SCOPES })
}

export function signOutFromGoogle(): void {
  const stored = readStoredSession()
  const token = stored?.refresh_token ?? stored?.access_token
  if (token) {
    void postAuth('/revoke', { token }, 10_000).catch(() => {})
  }
  clearStoredSession()
}
