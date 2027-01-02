import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import {
  dedupeAndSortEvents,
  normalizeCalendarEvent,
  snapshotWindow,
} from './domain.js'

const CHANNEL_TTL_SECONDS = 7 * 24 * 60 * 60

function secureEqual(left, right) {
  const a = Buffer.from(String(left ?? ''))
  const b = Buffer.from(String(right ?? ''))
  return a.length === b.length && timingSafeEqual(a, b)
}

export function createSyncEngine({
  calendarApi,
  config,
  store,
  tasksClient,
  now = () => Date.now(),
}) {
  async function fetchSnapshot(forceWindow) {
    const snapshotNow = now()
    const window = snapshotWindow(
      snapshotNow,
      config.lookbackHours,
      config.lookaheadHours,
    )
    const previous = await store.getState()
    const knownCalendars = new Map(
      (previous.calendars ?? []).map((calendar) => [calendar.id, calendar]),
    )
    const calendarData = await Promise.all(
      config.calendarIds.map(async (calendarId) => {
        const previousToken = await store.getSyncToken(calendarId)
        let delta
        let tokenReset = false
        if (previousToken) {
          try {
            delta = await calendarApi.syncEvents(calendarId, previousToken)
          } catch (error) {
            if (error.status !== 410) throw error
            delta = await calendarApi.syncEvents(calendarId, null)
            tokenReset = true
          }
        } else {
          delta = await calendarApi.syncEvents(calendarId, null)
        }

        const needsWindowRefresh =
          forceWindow ||
          !previous.refreshedAt ||
          !previousToken ||
          tokenReset ||
          delta.items.length > 0
        const known = knownCalendars.has(calendarId)
          ? knownCalendars.get(calendarId)
          : await calendarApi.getCalendar(calendarId)
        const summary = known.summary || calendarId
        const existingEvents = (previous.events ?? []).filter(
          (event) => event.calendarId === calendarId,
        )
        const events = needsWindowRefresh
          ? (await calendarApi.listEvents(calendarId, window))
              .map((item) =>
                normalizeCalendarEvent(
                  item,
                  calendarId,
                  config.allowedEmails,
                  config.timeZone,
                  config.calendarIds,
                ),
              )
              .filter(Boolean)
              .map((event) => ({ ...event, calendar: summary }))
          : existingEvents
        return {
          calendar: {
            id: calendarId,
            summary,
            color: '#8e8e93',
            primary: calendarId === config.calendarIds[0],
          },
          events,
          syncToken: delta.nextSyncToken,
        }
      }),
    )
    const calendarNameById = new Map(
      calendarData.map(({ calendar }) => [
        calendar.id.toLowerCase(),
        calendar.summary,
      ]),
    )
    const events = calendarData.flatMap(({ events: items }) =>
      items.map((event) => {
        const ownerLabels = new Set(event.ownerLabels ?? [])
        if (event.calendar) ownerLabels.add(event.calendar)
        for (const invitedCalendarId of event.invitedCalendarIds ?? []) {
          const label = calendarNameById.get(invitedCalendarId.toLowerCase())
          if (label) ownerLabels.add(label)
        }
        const snapshotEvent = { ...event, ownerLabels: [...ownerLabels] }
        delete snapshotEvent.invitedCalendarIds
        return snapshotEvent
      }),
    )
    return {
      snapshot: {
        now: snapshotNow,
        calendars: calendarData.map((item) => item.calendar),
        events: dedupeAndSortEvents(events, config.maxEvents),
      },
      syncTokens: Object.fromEntries(
        calendarData.map((item) => [item.calendar.id, item.syncToken]),
      ),
    }
  }

  async function refreshGeneration(generation, { forceWindow = false } = {}) {
    const current = await store.getState()
    if (current.refreshGeneration !== generation) {
      return { status: 'stale' }
    }
    if (current.appliedGeneration === generation) {
      return { status: 'already-applied' }
    }

    const { snapshot, syncTokens } = await fetchSnapshot(forceWindow)
    const saved = await store.saveSnapshot(generation, snapshot, syncTokens)
    return { status: saved ? 'refreshed' : 'superseded' }
  }

  async function enqueueRefresh(generation) {
    if (!config.publicUrl) throw new Error('PUBLIC_URL is not configured')
    const parent = tasksClient.queuePath(
      config.projectId,
      config.location,
      config.taskQueue,
    )
    const task = {
      httpRequest: {
        httpMethod: 'POST',
        url: `${config.publicUrl}/tasks/refresh`,
        headers: {
          'Content-Type': 'application/json',
        },
        body: Buffer.from(JSON.stringify({ generation })).toString('base64'),
        oidcToken: {
          serviceAccountEmail: config.runtimeServiceAccount,
          audience: config.publicUrl,
        },
      },
      scheduleTime: {
        seconds: Math.ceil((now() + config.debounceMs) / 1000),
      },
      dispatchDeadline: { seconds: 300 },
    }
    await tasksClient.createTask({ parent, task })
  }

  async function handleNotification(headers) {
    const channelId = headers['x-goog-channel-id']
    const resourceId = headers['x-goog-resource-id']
    const token = headers['x-goog-channel-token']
    if (!channelId || !resourceId || !token) return { accepted: false }
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        channelId,
      ) ||
      !/^[0-9a-f]{64}$/i.test(token)
    ) {
      return { accepted: false }
    }

    const channel = await store.getChannel(channelId)
    if (
      !channel ||
      channel.resourceId !== resourceId ||
      !secureEqual(channel.token, token) ||
      channel.expiration <= now()
    ) {
      return { accepted: false }
    }

    if (headers['x-goog-resource-state'] === 'sync') {
      return { accepted: true, queued: false }
    }

    const generation = await store.bumpGeneration()
    await enqueueRefresh(generation)
    return { accepted: true, queued: true, generation }
  }

  async function renewChannels(force = false) {
    if (!config.publicUrl) throw new Error('PUBLIC_URL is not configured')
    const existing = await store.listChannels()
    const results = []

    for (const old of existing.filter(
      (channel) => !config.calendarIds.includes(channel.calendarId),
    )) {
      try {
        await calendarApi.stopChannel(old.id, old.resourceId)
      } catch {
        // A removed or expired channel does not block cleanup.
      }
      await store.deleteChannel(old.id)
    }

    for (const calendarId of config.calendarIds) {
      const current = existing.find(
        (channel) =>
          channel.calendarId === calendarId &&
          channel.expiration > now() + config.watchRenewalMs,
      )
      if (current && !force) {
        results.push({ calendarId, status: 'current' })
        continue
      }

      const channel = {
        id: randomUUID(),
        token: randomBytes(32).toString('hex'),
        address: `${config.publicUrl}/webhook`,
        ttlSeconds: CHANNEL_TTL_SECONDS,
      }
      const result = await calendarApi.watchEvents(calendarId, channel)
      const expiration = Number(result.expiration)
      if (!result.resourceId || !Number.isFinite(expiration)) {
        throw new Error(`Calendar did not return a valid channel for ${calendarId}`)
      }

      await store.saveChannel({
        id: channel.id,
        calendarId,
        resourceId: result.resourceId,
        token: channel.token,
        expiration,
        createdAt: now(),
      })

      for (const old of existing.filter(
        (item) => item.calendarId === calendarId && item.id !== channel.id,
      )) {
        try {
          await calendarApi.stopChannel(old.id, old.resourceId)
        } catch {
          // An expired or already-stopped channel does not block renewal.
        }
        await store.deleteChannel(old.id)
      }
      results.push({ calendarId, status: 'renewed', expiration })
    }
    return results
  }

  async function bootstrap() {
    const channels = await renewChannels(true)
    const generation = await store.bumpGeneration()
    const refresh = await refreshGeneration(generation, { forceWindow: true })
    return { channels, refresh }
  }

  async function maintain() {
    const channels = await renewChannels(false)
    const state = await store.getState()
    let refresh = { status: 'recent' }
    if (now() - (state.refreshedAt ?? 0) >= config.reconciliationMs) {
      const generation = await store.bumpGeneration()
      refresh = await refreshGeneration(generation, { forceWindow: true })
    }
    return { channels, refresh }
  }

  return {
    bootstrap,
    handleNotification,
    maintain,
    refreshGeneration,
  }
}
