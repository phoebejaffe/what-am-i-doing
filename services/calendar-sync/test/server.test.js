import assert from 'node:assert/strict'
import { createServer, request as httpRequest } from 'node:http'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { createHandler } from '../src/server.js'

async function withServer(run, title = 'Appointment') {
  const state = {
    refreshedAt: 1,
    events: [
      {
        id: 'event-1',
        calendarId: 'calendar@example.com',
        calendarIds: ['calendar@example.com', 'second@example.com'],
        calendar: 'Personal',
        calendars: ['Personal', 'Second'],
        title,
        start: 1,
        end: 2,
        allDay: false,
        rsvp: null,
        rsvpByEmail: {
          'owner@example.com': 'declined',
          'guest@example.com': 'tentative',
        },
      },
    ],
    calendars: [
      {
        id: 'calendar@example.com',
        summary: 'Personal',
        color: '#8e8e93',
        primary: true,
      },
    ],
  }
  const calls = []
  const handler = createHandler({
    config: {
      allowedOrigins: ['https://phoebejaffe.github.io'],
      kindleAccessKey: 'kindle-secret',
      kindleRsvpEmail: 'owner@example.com',
      adminToken: 'admin-secret',
    },
    store: {
      async getState() {
        return state
      },
    },
    syncEngine: {
      async handleNotification(headers) {
        calls.push(['webhook', headers['x-goog-channel-id']])
        return { accepted: true }
      },
      async refreshGeneration(generation) {
        calls.push(['refresh', generation])
        return { status: 'refreshed' }
      },
      async bootstrap() {
        calls.push(['bootstrap'])
        return { refresh: { status: 'refreshed' } }
      },
      async maintain() {
        calls.push(['maintain'])
        return { refresh: { status: 'recent' } }
      },
    },
    async verifyUserToken(token) {
      if (token === 'forbidden-user-token') {
        const error = new Error('Account is not allowed')
        error.status = 403
        throw error
      }
      if (token !== 'valid-user-token') {
        const error = new Error('Invalid user token')
        error.status = 401
        throw error
      }
      return { email: 'owner@example.com' }
    },
    async verifyTaskIdentity(token) {
      if (token !== 'valid-task-token') {
        const error = new Error('Invalid task token')
        error.status = 401
        throw error
      }
    },
    async kindlePageUpstream() {
      calls.push(['kindle-page'])
      return Buffer.from(
        '<html><script>var WAID_PAGE_VERSION = \'test-v1\';</script>proxied kindle page</html>',
      )
    },
    logger: { error() {} },
  })
  const server = createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  try {
    await run(`http://127.0.0.1:${address.port}`, calls)
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    )
  }
}

function rawRequest(url, headers) {
  return new Promise((resolve, reject) => {
    const request = httpRequest(url, { headers }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () =>
        resolve({
          status: response.statusCode,
          headers: response.headers,
          body: Buffer.concat(chunks),
        }),
      )
    })
    request.on('error', reject)
    request.end()
  })
}

test('Kindle endpoint requires its key and returns JSONP for a valid callback', async () => {
  await withServer(async (baseUrl) => {
    const denied = await fetch(`${baseUrl}/kindle/events?key=wrong`)
    assert.equal(denied.status, 401)

    const response = await fetch(
      `${baseUrl}/kindle/events?key=kindle-secret&callback=waidKindleCallback`,
    )
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), /javascript/)
    const body = await response.text()
    assert.match(body, /^waidKindleCallback\(/)
    assert.match(body, /"title":"Appointment"/)
    assert.match(body, /"pageVersion":"test-v1"/)

    const relayed = await fetch(
      `${baseUrl}/kindle/events?callback=waidRelayCallback`,
      { headers: { 'X-Kindle-Access-Key': 'kindle-secret' } },
    )
    assert.equal(relayed.status, 200)
    assert.match(await relayed.text(), /^waidRelayCallback\(/)

    const deniedRelay = await fetch(
      `${baseUrl}/kindle/events?callback=waidRelayCallback`,
      { headers: { 'X-Kindle-Access-Key': 'wrong' } },
    )
    assert.equal(deniedRelay.status, 401)
  })
})

test('Kindle page proxy serves cached HTML from the upstream Pages file', async () => {
  await withServer(async (baseUrl, calls) => {
    const response = await fetch(`${baseUrl}/kindle.html`)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), /text\/html/)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.match(await response.text(), /proxied kindle page/)

    const alias = await fetch(`${baseUrl}/kindle`)
    assert.equal(alias.status, 200)

    const pageCalls = calls.filter((call) => call[0] === 'kindle-page')
    assert.equal(pageCalls.length, 1)
  })
})

test('large JSON and JSONP responses use gzip when the client accepts it', async () => {
  const longTitle = 'Appointment '.repeat(200)
  await withServer(async (baseUrl) => {
    const jsonp = await rawRequest(
      `${baseUrl}/kindle/events?callback=waidKindleCallback`,
      {
        'Accept-Encoding': 'gzip',
        'X-Kindle-Access-Key': 'kindle-secret',
      },
    )
    assert.equal(jsonp.status, 200)
    assert.equal(jsonp.headers['content-encoding'], 'gzip')
    assert.match(
      gunzipSync(jsonp.body).toString(),
      /^waidKindleCallback\(/,
    )

    const web = await rawRequest(`${baseUrl}/v1/events`, {
      'Accept-Encoding': 'gzip',
      Authorization: 'Bearer valid-user-token',
      Origin: 'https://phoebejaffe.github.io',
    })
    assert.equal(web.status, 200)
    assert.equal(web.headers['content-encoding'], 'gzip')
    const payload = JSON.parse(gunzipSync(web.body).toString())
    assert.equal(payload.events[0].title, longTitle)
  }, longTitle)
})

test('health endpoint returns the service status', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/health`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true })
  })
})

test('Calendar webhook is acknowledged after the sync engine handles it', async () => {
  await withServer(async (baseUrl, calls) => {
    const response = await fetch(`${baseUrl}/webhook`, {
      method: 'POST',
      headers: {
        'X-Goog-Channel-Id': 'channel-1',
        'X-Goog-Resource-Id': 'resource-1',
        'X-Goog-Channel-Token': 'channel-token',
        'X-Goog-Resource-State': 'exists',
      },
    })
    assert.equal(response.status, 204)
    assert.deepEqual(calls, [['webhook', 'channel-1']])
  })
})

test('web snapshot requires a valid Google bearer token and allows configured CORS', async () => {
  await withServer(async (baseUrl) => {
    const denied = await fetch(`${baseUrl}/v1/events`)
    assert.equal(denied.status, 401)

    const forbidden = await fetch(`${baseUrl}/v1/events`, {
      headers: { Authorization: 'Bearer forbidden-user-token' },
    })
    assert.equal(forbidden.status, 403)

    const response = await fetch(`${baseUrl}/v1/events`, {
      headers: {
        Authorization: 'Bearer valid-user-token',
        Origin: 'https://phoebejaffe.github.io',
      },
    })
    assert.equal(response.status, 200)
    assert.equal(
      response.headers.get('access-control-allow-origin'),
      'https://phoebejaffe.github.io',
    )
    const body = await response.json()
    assert.equal(body.events[0].calendarId, 'calendar@example.com')
    assert.deepEqual(body.events[0].calendarIds, [
      'calendar@example.com',
      'second@example.com',
    ])
    assert.equal(body.events[0].rsvp, 'declined')
    assert.equal('rsvpByEmail' in body.events[0], false)
  })
})

test('admin endpoints and refresh tasks require their respective credentials', async () => {
  await withServer(async (baseUrl, calls) => {
    const denied = await fetch(`${baseUrl}/admin/bootstrap`, { method: 'POST' })
    assert.equal(denied.status, 401)

    const admin = await fetch(`${baseUrl}/admin/bootstrap`, {
      method: 'POST',
      headers: { 'X-Admin-Token': 'admin-secret' },
    })
    assert.equal(admin.status, 200)

    const task = await fetch(`${baseUrl}/tasks/refresh`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-task-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ generation: 7 }),
    })
    assert.equal(task.status, 200)
    assert.deepEqual(calls, [
      ['bootstrap'],
      ['refresh', 7],
    ])
  })
})
