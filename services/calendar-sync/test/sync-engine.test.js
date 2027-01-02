import assert from 'node:assert/strict'
import test from 'node:test'
import { createSyncEngine } from '../src/sync-engine.js'

function setup({ eventsByCalendar = null, calendarSummaries = {} } = {}) {
  let clock = Date.now()
  let state = {
    refreshGeneration: 0,
    appliedGeneration: -1,
    events: [],
    calendars: [],
    refreshedAt: 0,
  }
  const channels = new Map()
  const syncTokens = new Map()
  const snapshots = []
  const queuedTasks = []
  const apiCalls = []
  let expireTokenCalendar = null
  const store = {
    async getState() {
      return structuredClone(state)
    },
    async bumpGeneration() {
      state.refreshGeneration += 1
      return state.refreshGeneration
    },
    async getSyncToken(id) {
      return syncTokens.get(id) ?? null
    },
    async saveSnapshot(generation, snapshot, tokenUpdates = {}) {
      if (state.refreshGeneration !== generation) return false
      state = {
        ...state,
        ...structuredClone(snapshot),
        refreshedAt: clock,
        appliedGeneration: generation,
      }
      for (const [id, token] of Object.entries(tokenUpdates)) {
        syncTokens.set(id, token)
      }
      snapshots.push(structuredClone(snapshot))
      return true
    },
    async getChannel(id) {
      return channels.get(id) ?? null
    },
    async listChannels() {
      return [...channels.values()]
    },
    async saveChannel(channel) {
      channels.set(channel.id, channel)
    },
    async deleteChannel(id) {
      channels.delete(id)
    },
  }
  const calendarApi = {
    async getCalendar(id) {
      apiCalls.push(['getCalendar', id])
      return { summary: calendarSummaries[id] ?? id.split('@')[0] }
    },
    async listEvents(id, window) {
      apiCalls.push(['listEvents', id, window])
      if (eventsByCalendar) return eventsByCalendar[id] ?? []
      return [
        {
          id: `event-${id}`,
          summary: 'Team sync',
          start: { dateTime: '2026-12-30T10:00:00-08:00' },
          end: { dateTime: '2026-12-30T10:30:00-08:00' },
        },
      ]
    },
    async syncEvents(id, token) {
      apiCalls.push(['syncEvents', id, token])
      if (token && expireTokenCalendar === id) {
        expireTokenCalendar = null
        const error = new Error('Sync token expired')
        error.status = 410
        throw error
      }
      return {
        items: token ? [{ id: 'changed-event' }] : [{ id: 'initial-event' }],
        nextSyncToken: `sync-${id}-${apiCalls.length}`,
      }
    },
    async watchEvents(id, channel) {
      apiCalls.push(['watchEvents', id, channel.id])
      return {
        resourceId: `resource-${id}`,
        expiration: String(clock + 7 * 24 * 60 * 60 * 1000),
      }
    },
    async stopChannel(id) {
      apiCalls.push(['stopChannel', id])
    },
  }
  const tasksClient = {
    queuePath: (...parts) => parts.join('/'),
    async createTask(request) {
      queuedTasks.push(request)
    },
  }
  const config = {
    projectId: 'kindle-screen',
    location: 'us-west1',
    taskQueue: 'calendar-sync-refresh',
    runtimeServiceAccount: 'calendar-sync-runtime@kindle-screen.iam.gserviceaccount.com',
    publicUrl: 'https://calendar-sync.example.run.app',
    calendarIds: ['one@example.com', 'two@example.com'],
    allowedEmails: ['owner@example.com'],
    lookbackHours: 24,
    lookaheadHours: 72,
    timeZone: 'America/Los_Angeles',
    maxEvents: 100,
    debounceMs: 5000,
    reconciliationMs: 6 * 60 * 60 * 1000,
    watchRenewalMs: 36 * 60 * 60 * 1000,
  }
  const syncEngine = createSyncEngine({
    calendarApi,
    config,
    store,
    tasksClient,
    now: () => clock,
  })
  return {
    advance(ms) {
      clock += ms
    },
    expireNextToken(calendarId) {
      expireTokenCalendar = calendarId
    },
    apiCalls,
    channels,
    queuedTasks,
    snapshots,
    state: () => state,
    store,
    syncEngine,
  }
}

test('coalesces older webhook tasks and fetches one current snapshot', async () => {
  const ctx = setup()
  await ctx.syncEngine.bootstrap()
  assert.equal(ctx.state().events.length, 1)
  assert.equal(ctx.state().appliedGeneration, 1)

  const channel = [...ctx.channels.values()][0]
  const headers = {
    'x-goog-channel-id': channel.id,
    'x-goog-resource-id': channel.resourceId,
    'x-goog-channel-token': channel.token,
    'x-goog-resource-state': 'exists',
  }
  const first = await ctx.syncEngine.handleNotification(headers)
  const second = await ctx.syncEngine.handleNotification(headers)
  assert.equal(first.generation, 2)
  assert.equal(second.generation, 3)
  assert.equal(ctx.queuedTasks.length, 2)

  assert.deepEqual(await ctx.syncEngine.refreshGeneration(2), { status: 'stale' })
  assert.deepEqual(await ctx.syncEngine.refreshGeneration(3), { status: 'refreshed' })
  assert.equal(ctx.state().appliedGeneration, 3)
  assert.equal(ctx.snapshots.length, 2)

  const latestTask = ctx.queuedTasks.at(-1).task
  assert.equal(
    latestTask.httpRequest.url,
    'https://calendar-sync.example.run.app/tasks/refresh',
  )
  assert.equal(
    latestTask.httpRequest.oidcToken.serviceAccountEmail,
    'calendar-sync-runtime@kindle-screen.iam.gserviceaccount.com',
  )
})

test('rejects notifications with a mismatched token or resource id', async () => {
  const ctx = setup()
  await ctx.syncEngine.bootstrap()
  const channel = [...ctx.channels.values()][0]

  const result = await ctx.syncEngine.handleNotification({
    'x-goog-channel-id': channel.id,
    'x-goog-resource-id': 'wrong-resource',
    'x-goog-channel-token': channel.token,
    'x-goog-resource-state': 'exists',
  })
  assert.equal(result.accepted, false)
  assert.equal(ctx.queuedTasks.length, 0)
})

test('maintenance reconciles stale snapshots and keeps current watch channels', async () => {
  const ctx = setup()
  await ctx.syncEngine.bootstrap()
  ctx.advance(7 * 60 * 60 * 1000)
  const result = await ctx.syncEngine.maintain()
  assert.equal(result.refresh.status, 'refreshed')
  assert.equal(result.channels.length, 2)
  assert.equal(ctx.state().appliedGeneration, 2)
  assert.equal(ctx.snapshots.length, 2)
})

test('a 410 sync-token response performs a full calendar sync before rebuilding the window', async () => {
  const ctx = setup()
  await ctx.syncEngine.bootstrap()
  ctx.expireNextToken('one@example.com')
  const generation = await ctx.store.bumpGeneration()

  const result = await ctx.syncEngine.refreshGeneration(generation)

  assert.deepEqual(result, { status: 'refreshed' })
  const syncCalls = ctx.apiCalls.filter(
    ([name, calendarId]) =>
      name === 'syncEvents' && calendarId === 'one@example.com',
  )
  assert.equal(syncCalls.at(-2)[2].startsWith('sync-one@example.com-'), true)
  assert.equal(syncCalls.at(-1)[2], null)
  assert.equal(ctx.state().appliedGeneration, generation)
})

test('labels an event with both owners when both are invited from one calendar', async () => {
  const ctx = setup({
    calendarSummaries: {
      'one@example.com': 'Phoebe',
      'two@example.com': 'Masumi',
    },
    eventsByCalendar: {
      'one@example.com': [
        {
          id: 'shared-event',
          summary: 'Shared event',
          start: { dateTime: '2026-12-30T10:00:00-08:00' },
          end: { dateTime: '2026-12-30T10:30:00-08:00' },
          attendees: [
            { email: 'one@example.com' },
            { email: 'two@example.com' },
          ],
        },
      ],
      'two@example.com': [],
    },
  })

  await ctx.syncEngine.bootstrap()

  const [event] = ctx.state().events
  assert.deepEqual(event.ownerLabels, ['Phoebe', 'Masumi'])
  assert.equal('invitedCalendarIds' in event, false)
})
