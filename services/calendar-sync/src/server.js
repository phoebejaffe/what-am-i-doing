import { timingSafeEqual } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { isJsonpCallback } from './domain.js'

function sameSecret(left, right) {
  const a = Buffer.from(String(left ?? ''))
  const b = Buffer.from(String(right ?? ''))
  return a.length === b.length && timingSafeEqual(a, b)
}

function encodeBody(req, body) {
  const plain = Buffer.from(body)
  const acceptsGzip = /\bgzip\b/i.test(req?.headers?.['accept-encoding'] ?? '')
  if (!acceptsGzip || plain.length < 1024) {
    return { body: plain, headers: {} }
  }
  return {
    body: gzipSync(plain),
    headers: {
      'Content-Encoding': 'gzip',
      Vary: 'Accept-Encoding',
    },
  }
}

function json(res, status, value, req) {
  const encoded = encodeBody(req, JSON.stringify(value))
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...encoded.headers,
    'Content-Length': encoded.body.length,
  })
  res.end(encoded.body)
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

function sendJsonp(req, res, callback, status, value) {
  const encoded = encodeBody(req, `${callback}(${JSON.stringify(value)});`)
  res.writeHead(status, {
    'Content-Type': 'application/javascript; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...encoded.headers,
    'Content-Length': encoded.body.length,
  })
  res.end(encoded.body)
}

const KINDLE_PAGE_URL =
  'https://phoebejaffe.github.io/what-am-i-doing/kindle.html'
const KINDLE_PAGE_CACHE_MS = 60_000

async function fetchKindlePageUpstream() {
  const response = await fetch(KINDLE_PAGE_URL)
  if (!response.ok) {
    throw new Error(`Kindle page upstream returned ${response.status}`)
  }
  return Buffer.from(await response.arrayBuffer())
}

export function createHandler({
  config,
  store,
  syncEngine,
  verifyTaskIdentity,
  verifyUserToken,
  logger = console,
  kindlePageUpstream = fetchKindlePageUpstream,
  now = () => Date.now(),
}) {
  const kindlePageCache = { fetchedAt: 0, body: null, version: null }
  async function kindlePageSnapshot() {
    if (
      kindlePageCache.body &&
      now() - kindlePageCache.fetchedAt < KINDLE_PAGE_CACHE_MS
    ) {
      return kindlePageCache
    }
    const body = await kindlePageUpstream()
    const match = /WAID_PAGE_VERSION\s*=\s*['"]([^'"]+)['"]/.exec(
      body.toString('utf8'),
    )
    kindlePageCache.body = body
    kindlePageCache.version = match ? match[1] : null
    kindlePageCache.fetchedAt = now()
    return kindlePageCache
  }
  async function kindlePageBody() {
    return (await kindlePageSnapshot()).body
  }
  async function kindlePageVersion() {
    try {
      return (await kindlePageSnapshot()).version
    } catch {
      return null
    }
  }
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
          return json(
            res,
            200,
            {
              ok: true,
              calendars: state.calendars ?? [],
            },
            req,
          )
        }
        if (path === '/v1/events') {
          return json(
            res,
            200,
            {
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
            },
            req,
          )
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
          return sendJsonp(req, res, callback, status, value)
        }
        return json(res, status, value)
      }
      const suppliedKey =
        req.headers['x-kindle-access-key'] ?? url.searchParams.get('key')
      if (!sameSecret(suppliedKey, config.kindleAccessKey)) {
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
          pageVersion: await kindlePageVersion(),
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

    if ((path === '/kindle.html' || path === '/kindle') && req.method === 'GET') {
      try {
        const body = await kindlePageBody()
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Length': body.length,
        })
        return res.end(body)
      } catch (error) {
        logger.error('Kindle page proxy failed', error)
        return json(res, 502, {
          ok: false,
          error: 'Could not load the Kindle page.',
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
