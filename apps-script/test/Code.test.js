import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../Code.gs', import.meta.url), 'utf8')
const cloudRunUrl = 'https://calendar-sync-abc-uw.a.run.app'
const regionalCloudRunUrl = 'https://calendar-sync-161246733760.us-west1.run.app'
const sharedKey = 'relay-test-secret'

function loadScript(properties, response = {}) {
  const requests = []
  const cacheStore = new Map()
  const cacheTtls = []
  const formatCalls = []
  const logs = []
  const scriptScopeCalls = []
  const context = {
    PropertiesService: {
      getScriptProperties() {
        return {
          getProperty(name) {
            return properties[name] || ''
          },
        }
      },
    },
    ContentService: {
      MimeType: { JAVASCRIPT: 'javascript', JSON: 'json' },
      createTextOutput(content) {
        return {
          content,
          mimeType: '',
          setMimeType(mimeType) {
            this.mimeType = mimeType
            return this
          },
        }
      },
    },
    UrlFetchApp: {
      fetch(url, options) {
        requests.push({ url, options })
        return {
          getResponseCode: () => response.status ?? 200,
          getContentText: () => response.body ?? '',
          getHeaders: () => response.headers ?? {},
          getBlob: () => response.blob ?? {},
        }
      },
    },
    CacheService: {
      getScriptCache() {
        return {
          get: (key) => cacheStore.get(key) ?? null,
          put(key, value, ttl) {
            cacheStore.set(key, value)
            cacheTtls.push(ttl)
          },
          remove: (key) => cacheStore.delete(key),
        }
      },
    },
    LockService: {
      getScriptLock() {
        return { waitLock() {}, releaseLock() {} }
      },
    },
    Utilities: {
      formatDate(date, timeZone, format) {
        formatCalls.push({ date, timeZone, format })
        return response.localTime || '1200'
      },
      ungzip() {
        return { getDataAsString: () => response.decompressedBody ?? '' }
      },
    },
    Logger: {
      log(message) {
        logs.push(String(message))
      },
    },
    ScriptApp: {
      AuthMode: { FULL: 'FULL' },
      requireScopes(authMode, scopes) {
        scriptScopeCalls.push({ authMode, scopes })
      },
    },
    CalendarApp: {
      GuestStatus: { NO: 'NO' },
      getDefaultCalendar() {
        return {
          getName: () => 'Primary',
          getId: () => 'primary',
          getEvents: () => [],
        }
      },
      getAllCalendars: () => [],
    },
  }
  runInNewContext(source, context)
  return {
    doGet: context.doGet,
    diagnoseCloudRunRelay: context.diagnoseCloudRunRelay,
    requests,
    cacheTtls,
    formatCalls,
    logs,
    scriptScopeCalls,
  }
}

test('payload mode serves the hosted design script as JavaScript', () => {
  const script = loadScript(
    { KINDLE_ACCESS_KEY: sharedKey, CLOUD_RUN_URL: cloudRunUrl },
    { body: 'var WAID_TEST = 1;' },
  )
  const response = script.doGet({
    parameter: { key: sharedKey, waidPage: '1' },
  })
  assert.equal(response.mimeType, 'javascript')
  assert.equal(response.content, 'var WAID_TEST = 1;')

  const denied = script.doGet({
    parameter: { key: 'wrong', waidPage: '1' },
  })
  assert.notEqual(denied.content, 'var WAID_TEST = 1;')
})

test('payload mode returns a self-healing retry stub when upstream fails', () => {
  const script = loadScript(
    { KINDLE_ACCESS_KEY: sharedKey, CLOUD_RUN_URL: cloudRunUrl },
    { status: 500, body: '' },
  )
  const response = script.doGet({
    parameter: { key: sharedKey, waidPage: '1' },
  })
  assert.equal(response.mimeType, 'javascript')
  assert.match(response.content, /location\.reload/)
})

test('relay fetches the shared snapshot with the secret in a header, not the URL', () => {
  const snapshot = { ok: true, now: 123, events: [{ id: 'event-1' }] }
  const script = loadScript(
    { KINDLE_ACCESS_KEY: sharedKey, CLOUD_RUN_URL: cloudRunUrl },
    {
      body: `waidRelayCallback(${JSON.stringify(snapshot)});`,
    },
  )

  const response = script.doGet({
    parameter: { key: sharedKey, callback: 'waidKindleCallback' },
  })
  const payload = JSON.parse(
    response.content.replace(/^waidKindleCallback\((.*)\);$/, '$1'),
  )

  assert.equal(response.mimeType, 'javascript')
  assert.equal(payload.ok, snapshot.ok)
  assert.ok(payload.now > snapshot.now)
  assert.deepEqual(payload.events, snapshot.events)
  assert.equal(script.requests.length, 1)
  assert.equal(
    script.requests[0].url,
    `${cloudRunUrl}/kindle/events?callback=waidRelayCallback`,
  )
  assert.equal(
    script.requests[0].options.headers['X-Kindle-Access-Key'],
    sharedKey,
  )
  assert.equal(script.requests[0].options.headers['Accept-Encoding'], 'gzip')
  assert.equal(script.requests[0].url.includes(sharedKey), false)
  assert.equal(script.cacheTtls[0], 30)
  assert.equal(script.formatCalls[0].timeZone, 'America/Los_Angeles')
})

test('relay decodes a gzip-compressed Cloud Run response', () => {
  const snapshot = { ok: true, now: 123, events: [{ id: 'compressed-event' }] }
  const script = loadScript(
    { KINDLE_ACCESS_KEY: sharedKey, CLOUD_RUN_URL: cloudRunUrl },
    {
      body: 'compressed bytes',
      headers: { 'Content-Encoding': 'gzip' },
      decompressedBody: `waidRelayCallback(${JSON.stringify(snapshot)});`,
    },
  )

  const response = script.doGet({
    parameter: { key: sharedKey, callback: 'waidKindleCallback' },
  })

  assert.match(response.content, /compressed-event/)
})

test('editor diagnostic reports success without logging keys or event data', () => {
  const snapshot = { ok: true, now: 123, events: [{ id: 'private-event' }] }
  const script = loadScript(
    { KINDLE_ACCESS_KEY: sharedKey, CLOUD_RUN_URL: cloudRunUrl },
    { body: `waidRelayCallback(${JSON.stringify(snapshot)});` },
  )

  const result = script.diagnoseCloudRunRelay()

  assert.equal(result, 'PASS status=200 events=1')
  assert.equal(script.requests.length, 1)
  assert.equal(script.scriptScopeCalls.length, 1)
  assert.equal(script.scriptScopeCalls[0].authMode, 'FULL')
  assert.equal(
    script.scriptScopeCalls[0].scopes[0],
    'https://www.googleapis.com/auth/script.external_request',
  )
  assert.match(script.logs[0], /PASS status=200 events=1/)
  assert.equal(script.logs.join('').includes(sharedKey), false)
  assert.equal(script.logs.join('').includes('private-event'), false)
})

test('editor diagnostic identifies an upstream key rejection without exposing the key', () => {
  const script = loadScript(
    { KINDLE_ACCESS_KEY: sharedKey, CLOUD_RUN_URL: cloudRunUrl },
    { status: 401, body: `denied ${sharedKey}` },
  )

  const result = script.diagnoseCloudRunRelay()

  assert.equal(result, 'FAIL upstream_http_401')
  assert.equal(script.logs.join('').includes(sharedKey), false)
  assert.equal(script.logs.join('').includes('denied'), false)
})

test('relay accepts the regional Cloud Run service URL format', () => {
  const snapshot = { ok: true, now: 123, events: [] }
  const script = loadScript(
    {
      KINDLE_ACCESS_KEY: sharedKey,
      CLOUD_RUN_URL: regionalCloudRunUrl,
    },
    { body: `waidRelayCallback(${JSON.stringify(snapshot)});` },
  )

  script.doGet({
    parameter: { key: sharedKey, callback: 'waidKindleCallback' },
  })

  assert.equal(script.requests[0].url, `${regionalCloudRunUrl}/kindle/events?callback=waidRelayCallback`)
})

test('Kindles share a Cloud Run snapshot cache while each response gets a fresh now', () => {
  const snapshot = { ok: true, now: 123, events: [{ id: 'event-1' }] }
  const script = loadScript(
    { KINDLE_ACCESS_KEY: sharedKey, CLOUD_RUN_URL: cloudRunUrl },
    { body: `waidRelayCallback(${JSON.stringify(snapshot)});` },
  )
  const request = {
    parameter: { key: sharedKey, callback: 'waidKindleCallback' },
  }

  const first = JSON.parse(
    script.doGet(request).content.replace(/^waidKindleCallback\((.*)\);$/, '$1'),
  )
  const second = JSON.parse(
    script.doGet(request).content.replace(/^waidKindleCallback\((.*)\);$/, '$1'),
  )

  assert.equal(script.requests.length, 1)
  assert.deepEqual(second.events, first.events)
  assert.ok(first.now > 123)
  assert.ok(second.now > 123)
})

test('relay cache uses a 60-second TTL from 1 AM through 5:59 AM Pacific', () => {
  for (const localTime of ['0100', '0559']) {
    const snapshot = { ok: true, now: 123, events: [] }
    const script = loadScript(
      { KINDLE_ACCESS_KEY: sharedKey, CLOUD_RUN_URL: cloudRunUrl },
      {
        localTime,
        body: `waidRelayCallback(${JSON.stringify(snapshot)});`,
      },
    )
    script.doGet({
      parameter: { key: sharedKey, callback: 'waidKindleCallback' },
    })
    assert.equal(script.cacheTtls[0], 60)
  }
})

test('relay cache uses a 30-second TTL at 6 AM Pacific', () => {
  const snapshot = { ok: true, now: 123, events: [] }
  const script = loadScript(
    { KINDLE_ACCESS_KEY: sharedKey, CLOUD_RUN_URL: cloudRunUrl },
    {
      localTime: '0600',
      body: `waidRelayCallback(${JSON.stringify(snapshot)});`,
    },
  )
  script.doGet({
    parameter: { key: sharedKey, callback: 'waidKindleCallback' },
  })
  assert.equal(script.cacheTtls[0], 30)
})

test('relay rejects a bad Kindle key before making a Cloud Run request', () => {
  const script = loadScript({
    KINDLE_ACCESS_KEY: sharedKey,
    CLOUD_RUN_URL: cloudRunUrl,
  })

  const response = script.doGet({
    parameter: { key: 'wrong', callback: 'waidKindleCallback' },
  })

  assert.match(response.content, /Missing or incorrect access key/)
  assert.equal(script.requests.length, 0)
})

test('relay hides upstream failures from the public JSONP response', () => {
  const script = loadScript(
    { KINDLE_ACCESS_KEY: sharedKey, CLOUD_RUN_URL: cloudRunUrl },
    { status: 503, body: `failure ${sharedKey}` },
  )

  const response = script.doGet({
    parameter: { key: sharedKey, callback: 'waidKindleCallback' },
  })

  assert.match(response.content, /temporarily unavailable/)
  assert.equal(response.content.includes(sharedKey), false)
  assert.equal(response.content.includes('failure'), false)
})

test('unset Cloud Run URL keeps the legacy direct Calendar fallback', () => {
  const script = loadScript({ KINDLE_ACCESS_KEY: sharedKey })

  const response = script.doGet({
    parameter: { key: sharedKey, callback: 'waidKindleCallback' },
  })

  assert.match(response.content, /^waidKindleCallback\(/)
  assert.match(response.content, /"events":\[\]/)
  assert.equal(script.requests.length, 0)
})
