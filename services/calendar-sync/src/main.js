import { createServer } from 'node:http'
import { Firestore } from '@google-cloud/firestore'
import { CloudTasksClient } from '@google-cloud/tasks'
import { GoogleAuth, OAuth2Client } from 'google-auth-library'
import { createCalendarApi } from './calendar-api.js'
import { loadConfig } from './config.js'
import {
  CALENDAR_METADATA_SCOPE,
  CALENDAR_SCOPE,
  hasCalendarScope,
} from './domain.js'
import { createFirestoreStore } from './firestore-store.js'
import { createHandler } from './server.js'
import { createSyncEngine } from './sync-engine.js'

const config = loadConfig()
const db = new Firestore({ projectId: config.projectId })
const tasksClient = new CloudTasksClient()
const googleAuth = new GoogleAuth({
  scopes: [CALENDAR_SCOPE, CALENDAR_METADATA_SCOPE],
})
const oauthClient = new OAuth2Client()
const tokenInfoCache = new Map()
const store = createFirestoreStore(db)

const authClientPromise = googleAuth.getClient()
const calendarApi = createCalendarApi({
  async getAccessToken() {
    const authClient = await authClientPromise
    const result = await authClient.getAccessToken()
    const token = typeof result === 'string' ? result : result?.token
    if (!token) throw new Error('Google Cloud did not provide an access token')
    return token
  },
})

function unauthorized(message) {
  const error = new Error(message)
  error.status = 401
  return error
}

function forbidden(message) {
  const error = new Error(message)
  error.status = 403
  return error
}

function hasEmailScope(scopes) {
  return (
    Array.isArray(scopes) &&
    scopes.some(
      (scope) =>
        scope === 'email' ||
        scope === 'https://www.googleapis.com/auth/userinfo.email',
    )
  )
}

async function verifyUserToken(accessToken) {
  const cached = tokenInfoCache.get(accessToken)
  if (cached && cached.expiresAt > Date.now()) return cached.info

  let info
  try {
    info = await oauthClient.getTokenInfo(accessToken)
  } catch {
    tokenInfoCache.delete(accessToken)
    throw unauthorized('Google sign-in expired. Sign out and sign in again.')
  }

  const audience = info.aud
  const email = String(info.email ?? '').toLowerCase()
  if (audience !== config.webClientId || !info.email_verified) {
    throw unauthorized(
      'Google sign-in expired or is for a different app. Sign out and sign in again.',
    )
  }
  if (!hasEmailScope(info.scopes) || !hasCalendarScope(info.scopes)) {
    throw forbidden(
      'Calendar sync needs the email and calendar read-only scopes. Sign out and sign in again.',
    )
  }
  if (!config.allowedEmails.includes(email)) {
    throw forbidden('This Google account is not allowed to read this snapshot.')
  }

  if (tokenInfoCache.size > 100) tokenInfoCache.clear()
  tokenInfoCache.set(accessToken, {
    info,
    expiresAt: Math.min(
      info.expiry_date - 30_000,
      Date.now() + 60_000,
    ),
  })
  return info
}

async function verifyTaskIdentity(idToken) {
  if (!config.publicUrl) {
    const error = new Error('PUBLIC_URL is not configured')
    error.status = 503
    throw error
  }
  let payload
  try {
    const ticket = await oauthClient.verifyIdToken({
      idToken,
      audience: config.publicUrl,
    })
    payload = ticket.getPayload()
  } catch {
    const error = new Error('Task identity is invalid')
    error.status = 401
    throw error
  }
  if (
    String(payload?.email ?? '').toLowerCase() !==
      config.runtimeServiceAccount.toLowerCase()
  ) {
    const error = new Error('Task identity is not the runtime service account')
    error.status = 403
    throw error
  }
}

const syncEngine = createSyncEngine({
  calendarApi,
  config,
  store,
  tasksClient,
})
const handler = createHandler({
  config,
  store,
  syncEngine,
  verifyTaskIdentity,
  verifyUserToken,
})

const server = createServer((req, res) => {
  void handler(req, res).catch((error) => {
    console.error('Unhandled request error', error)
    if (res.headersSent) {
      res.destroy()
      return
    }
    res.writeHead(500, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end('{"ok":false,"error":"Internal server error."}')
  })
})

server.listen(config.port, '0.0.0.0', () => {
  console.log(`Calendar sync listening on ${config.port}`)
})
