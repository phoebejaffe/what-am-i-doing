import { timingSafeEqual } from 'node:crypto'
import { isJsonpCallback } from './domain.js'

function sameSecret(left, right) {
  const a = Buffer.from(String(left ?? ''))
  const b = Buffer.from(String(right ?? ''))
  return a.length === b.length && timingSafeEqual(a, b)
}

function json(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}

function readBody(req, limit = 16_384) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let length = 0
    req.on('data', (chunk) => {
      length += chunk.length
      if (length > limit) {
        reject(new Error('Request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch {
        reject(new Error('Invalid JSON body'))
      }
    })
    req.on('error', reject)
  })
}

function applyCors(req, res, allowedOrigins) {
  const origin = req.headers.origin
  if (!origin) return true
  if (!allowedOrigins.includes(origin)) return false

  res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Vary', 'Origin')
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
  res.setHeader('Access-Control-Max-Age', '3600')
  return true
}

function sendJsonp(res, callback, status, value) {
  const body = `${callback}(${JSON.stringify(value)});`
  res.writeHead(status, {
    'Content-Type': 'application/javascript; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}

export function createHandler({
  config,
  store,
  syncEngine,
  verifyTaskIdentity,
  verifyUserToken,
  logger = console,
}) {
  return async function handle(req, res) {
    const url = new URL(req.url, 'https://calendar-sync.invalid')
    const path = url.pathname

    if (path === '/health' && req.method === 'GET') {
      return json(res, 200, { ok: true })
    }

    if (path.startsWith('/v1/')) {
      if (!applyCors(req, res, config.allowedOrigins)) {
        return json(res, 403, { ok: false, error: 'Origin not allowed.' })
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'Cache-Control': 'no-store' })
        return res.end()
      }
      if (req.method !== 'GET') {
        return json(res, 405, { ok: false, error: 'Method not allowed.' })
      }

      try {
        const authorization = req.headers.authorization ?? ''
        const match = /^Bearer ([^\s]+)$/.exec(authorization)
        if (!match) {
          return json(res, 401, { ok: false, error: 'Sign in is required.' })
        }
        const identity = await verifyUserToken(match[1])
        const state = await store.getState()
        if (!state.refreshedAt) {
          return json(res, 503, {
            ok: false,
            error: 'Calendar sync has not been initialized.',
          })
        }
        if (path === '/v1/calendars') {
          return json(res, 200, {
            ok: true,
            calendars: state.calendars ?? [],
          })
        }
        if (path === '/v1/events') {
          return json(res, 200, {
            ok: true,
            now: Date.now(),
            events: (state.events ?? []).map((event) => {
              const { rsvpByEmail, ...publicEvent } = event
              return {
                ...publicEvent,
                rsvp:
                  rsvpByEmail?.[String(identity?.email ?? '').toLowerCase()] ??
                  event.rsvp ??
                  null,
              }
            }),
          })
        }
        return json(res, 404, { ok: false, error: 'Not found.' })
      } catch (error) {
        if (error?.status === 401 || error?.status === 403) {
          return json(res, error.status, {
            ok: false,
            error: error.message || 'Google sign-in is no longer valid.',
          })
        }
        logger.error('Authenticated snapshot request failed', error)
        return json(res, 500, { ok: false, error: 'Could not read calendar data.' })
      }
    }

    if (path === '/kindle/events' && req.method === 'GET') {
      const callback = url.searchParams.get('callback') ?? ''
      const respond = (status, value) => {
        if (isJsonpCallback(callback)) {
          return sendJsonp(res, callback, status, value)
        }
        return json(res, status, value)
      }
      if (!sameSecret(url.searchParams.get('key'), config.kindleAccessKey)) {
        return respond(401, { ok: false, error: 'Missing or incorrect access key.' })
      }
      try {
        const state = await store.getState()
        if (!state.refreshedAt) {
          return respond(503, {
            ok: false,
            error: 'Calendar sync has not been initialized.',
          })
        }
        return respond(200, {
          ok: true,
          now: Date.now(),
          events: (state.events ?? []).map((event) => {
            const { rsvpByEmail, ...publicEvent } = event
            return {
              ...publicEvent,
              rsvp:
                rsvpByEmail?.[config.kindleRsvpEmail] ?? event.rsvp ?? null,
            }
          }),
        })
      } catch (error) {
        logger.error('Kindle snapshot request failed', error)
        return respond(500, {
          ok: false,
          error: 'Could not read calendar data.',
        })
      }
    }

    if (path === '/webhook' && req.method === 'POST') {
      try {
        await syncEngine.handleNotification(req.headers)
        res.writeHead(204, { 'Cache-Control': 'no-store' })
        return res.end()
      } catch (error) {
        logger.error('Calendar webhook handling failed', error)
        return json(res, 503, { ok: false })
      }
    }

    if (path === '/tasks/refresh' && req.method === 'POST') {
      const match = /^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? '')
      if (!match) {
        return json(res, 401, { ok: false, error: 'Unauthorized.' })
      }
      try {
        await verifyTaskIdentity(match[1])
        const body = await readBody(req)
        if (!Number.isSafeInteger(body.generation)) {
          return json(res, 400, { ok: false, error: 'Invalid generation.' })
        }
        const result = await syncEngine.refreshGeneration(body.generation)
        return json(res, 200, { ok: true, ...result })
      } catch (error) {
        if (error?.status === 401 || error?.status === 403) {
          return json(res, 401, { ok: false, error: 'Unauthorized.' })
        }
        logger.error('Debounced refresh failed', error)
        return json(res, 503, { ok: false, error: 'Refresh failed.' })
      }
    }

    if (
      (path === '/admin/bootstrap' || path === '/admin/maintain') &&
      req.method === 'POST'
    ) {
      let authorized = sameSecret(
        req.headers['x-admin-token'],
        config.adminToken,
      )
      if (!authorized && path === '/admin/maintain') {
        const match = /^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? '')
        if (match) {
          try {
            await verifyTaskIdentity(match[1])
            authorized = true
          } catch {
            authorized = false
          }
        }
      }
      if (!authorized) {
        return json(res, 401, { ok: false, error: 'Unauthorized.' })
      }
      try {
        const result =
          path === '/admin/bootstrap'
            ? await syncEngine.bootstrap()
            : await syncEngine.maintain()
        return json(res, 200, { ok: true, ...result })
      } catch (error) {
        logger.error(`Admin operation ${path} failed`, error)
        return json(res, 500, { ok: false, error: 'Calendar sync operation failed.' })
      }
    }

    return json(res, 404, { ok: false, error: 'Not found.' })
  }
}
