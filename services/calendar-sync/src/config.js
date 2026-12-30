import { parseCalendarIds } from './domain.js'

function splitCsv(value) {
  return String(value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

function required(env, key) {
  const value = String(env[key] ?? '').trim()
  if (!value) throw new Error(`${key} is required`)
  return value
}

export function loadConfig(env = process.env) {
  const projectId =
    env.GOOGLE_CLOUD_PROJECT || env.GCLOUD_PROJECT || env.PROJECT_ID
  if (!projectId) throw new Error('GOOGLE_CLOUD_PROJECT is required')

  const allowedEmails = splitCsv(required(env, 'ALLOWED_GOOGLE_EMAILS')).map(
    (email) => email.toLowerCase(),
  )
  if (allowedEmails.length === 0) {
    throw new Error('ALLOWED_GOOGLE_EMAILS must contain at least one address')
  }
  const kindleRsvpEmail = String(
    env.KINDLE_RSVP_EMAIL || allowedEmails[0],
  ).toLowerCase()
  if (!allowedEmails.includes(kindleRsvpEmail)) {
    throw new Error('KINDLE_RSVP_EMAIL must be in ALLOWED_GOOGLE_EMAILS')
  }

  return {
    port: Number(env.PORT || 8080),
    projectId,
    location: env.GOOGLE_CLOUD_LOCATION || 'us-west1',
    calendarIds: parseCalendarIds(env.CALENDAR_IDS),
    allowedEmails,
    kindleRsvpEmail,
    runtimeServiceAccount: required(env, 'RUNTIME_SERVICE_ACCOUNT'),
    webClientId: required(env, 'WEB_OAUTH_CLIENT_ID'),
    kindleAccessKey: required(env, 'KINDLE_ACCESS_KEY'),
    adminToken: required(env, 'ADMIN_TOKEN'),
    publicUrl: String(env.PUBLIC_URL ?? '').replace(/\/+$/, ''),
    taskQueue: env.TASK_QUEUE || 'calendar-sync-refresh',
    allowedOrigins: splitCsv(
      env.ALLOWED_WEB_ORIGINS ||
        'https://phoebejaffe.github.io,http://localhost:3470,http://127.0.0.1:3470',
    ),
    timeZone: env.CALENDAR_TIME_ZONE || 'America/Los_Angeles',
    lookbackHours: Number(env.EVENT_LOOKBACK_HOURS || 24),
    lookaheadHours: Number(env.EVENT_LOOKAHEAD_HOURS || 72),
    maxEvents: Number(env.MAX_EVENTS || 500),
    reconciliationMs: Number(env.RECONCILIATION_MS || 6 * 60 * 60 * 1000),
    watchRenewalMs: Number(env.WATCH_RENEWAL_MS || 36 * 60 * 60 * 1000),
    debounceMs: Number(env.DEBOUNCE_MS || 5000),
  }
}
