import assert from 'node:assert/strict'
import test from 'node:test'
import { createCalendarApi } from '../src/calendar-api.js'

test('lists all event pages and includes the bounded recurring-event query', async () => {
  const requests = []
  const calendarApi = createCalendarApi({
    getAccessToken: async () => 'access-token',
    fetchImpl: async (url, options) => {
      requests.push({ url: new URL(url), options })
      const pageToken = new URL(url).searchParams.get('pageToken')
      return new Response(
        JSON.stringify(
          pageToken
            ? { items: [{ id: 'second' }] }
            : { items: [{ id: 'first' }], nextPageToken: 'next-page' },
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    },
  })

  const items = await calendarApi.listEvents(
    'person@example.com',
    {
      timeMin: '2026-12-29T12:00:00.000Z',
      timeMax: '2027-01-02T12:00:00.000Z',
    },
  )

  assert.deepEqual(items.map((item) => item.id), ['first', 'second'])
  assert.equal(requests.length, 2)
  assert.equal(
    requests[0].url.pathname,
    '/calendar/v3/calendars/person%40example.com/events',
  )
  assert.equal(requests[0].url.searchParams.get('singleEvents'), 'true')
  assert.equal(requests[0].url.searchParams.get('orderBy'), 'startTime')
  assert.equal(requests[0].url.searchParams.get('maxResults'), '2500')
  assert.equal(requests[1].url.searchParams.get('pageToken'), 'next-page')
  assert.equal(requests[0].options.headers.Authorization, 'Bearer access-token')
})

test('incremental sync carries only the saved token, stable parameters, and last-page checkpoint', async () => {
  const requests = []
  const calendarApi = createCalendarApi({
    getAccessToken: async () => 'access-token',
    fetchImpl: async (url) => {
      const parsed = new URL(url)
      requests.push(parsed)
      return new Response(
        JSON.stringify(
          parsed.searchParams.has('pageToken')
            ? { items: [{ id: 'changed' }], nextSyncToken: 'next-token' }
            : { items: [], nextPageToken: 'next-page' },
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    },
  })

  const result = await calendarApi.syncEvents(
    'person@example.com',
    'saved-token',
  )

  assert.deepEqual(result, {
    items: [{ id: 'changed' }],
    nextSyncToken: 'next-token',
  })
  assert.equal(requests.length, 2)
  for (const request of requests) {
    assert.equal(request.searchParams.get('singleEvents'), 'false')
    assert.equal(request.searchParams.get('showDeleted'), 'true')
    assert.equal(request.searchParams.get('syncToken'), 'saved-token')
    assert.equal(request.searchParams.has('timeMin'), false)
    assert.equal(request.searchParams.has('timeMax'), false)
    assert.equal(request.searchParams.has('orderBy'), false)
  }
  assert.equal(requests[1].searchParams.get('pageToken'), 'next-page')
})

test('preserves HTTP status for invalid or expired sync tokens', async () => {
  const calendarApi = createCalendarApi({
    getAccessToken: async () => 'access-token',
    fetchImpl: async () =>
      new Response('expired token', { status: 410 }),
  })

  await assert.rejects(calendarApi.syncEvents('person@example.com', 'expired'), {
    status: 410,
  })
})

test('registers a public watch channel with a token and renewal TTL', async () => {
  let request
  const calendarApi = createCalendarApi({
    getAccessToken: async () => 'access-token',
    fetchImpl: async (url, options) => {
      request = { url: new URL(url), options }
      return new Response(
        JSON.stringify({
          resourceId: 'resource-1',
          expiration: '1798653600000',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    },
  })
  const response = await calendarApi.watchEvents('person@example.com', {
    id: '123e4567-e89b-42d3-a456-426614174000',
    token: 'a'.repeat(64),
    address: 'https://calendar-sync.example.run.app/webhook',
    ttlSeconds: 604800,
  })

  assert.equal(response.resourceId, 'resource-1')
  assert.equal(request.options.method, 'POST')
  assert.equal(
    request.url.pathname,
    '/calendar/v3/calendars/person%40example.com/events/watch',
  )
  assert.deepEqual(JSON.parse(request.options.body), {
    id: '123e4567-e89b-42d3-a456-426614174000',
    type: 'web_hook',
    address: 'https://calendar-sync.example.run.app/webhook',
    token: 'a'.repeat(64),
    params: { ttl: '604800' },
  })
})
