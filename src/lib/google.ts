/// <reference types="google.accounts" />

// Same GCP project + web client as Time Block — read-only granular scopes:
// events.list/get and calendarList.list.
export const SCOPES =
  'https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly'

export type Session = {
  accessToken: string
  expiresAt: number
}

export class AuthError extends Error {}

const AUTHED_KEY = 'waid.signed-in'

export function wasSignedIn(): boolean {
  return localStorage.getItem(AUTHED_KEY) === '1'
}

export function markSignedIn(): void {
  localStorage.setItem(AUTHED_KEY, '1')
}

export function markSignedOut(): void {
  localStorage.removeItem(AUTHED_KEY)
}

function clientId(): string {
  const id = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined
  if (!id || id.includes('your-client-id')) {
    throw new Error(
      'Missing VITE_GOOGLE_CLIENT_ID. Copy .env.example to .env and set your OAuth client ID.',
    )
  }
  return id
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

/**
 * Request an access token via the GIS token (implicit) flow — no backend
 * needed since the app only reads. `prompt: ''` stays silent when prior
 * consent exists; inside a user gesture it surfaces consent when required.
 * Tokens last ~1h; the caller re-requests silently before expiry.
 */
export async function requestToken(): Promise<Session> {
  await loadGis()
  return new Promise<Session>((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId(),
      scope: SCOPES,
      prompt: '',
      callback: (resp) => {
        if (resp.error) {
          reject(new AuthError(resp.error_description ?? resp.error))
        } else {
          resolve({
            accessToken: resp.access_token,
            expiresAt: Date.now() + Number(resp.expires_in ?? 3600) * 1000,
          })
        }
      },
      error_callback: (err) => {
        reject(
          new AuthError(
            err.type === 'popup_closed'
              ? 'Sign-in popup closed before finishing.'
              : err.type,
          ),
        )
      },
    })
    client.requestAccessToken()
  })
}

export function revokeToken(session: Session): void {
  google.accounts?.oauth2.revoke(session.accessToken, () => {})
}
