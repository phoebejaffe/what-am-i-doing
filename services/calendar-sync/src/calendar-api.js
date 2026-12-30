const API_ROOT = 'https://www.googleapis.com/calendar/v3'
const TRANSIENT_STATUSES = new Set([429, 500, 502, 503, 504])

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function createCalendarApi({ getAccessToken, fetchImpl = fetch }) {
  async function request(path, { method = 'GET', params, body } = {}) {
    const url = new URL(`${API_ROOT}${path}`)
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value))
      }
    }

    let lastError
    for (let attempt = 0; attempt < 4; attempt++) {
      const token = await getAccessToken()
      const response = await fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })

      if (response.ok) {
        if (response.status === 204) return null
        return response.json()
      }

      const text = await response.text()
      lastError = new Error(
        `Calendar API ${response.status}: ${text.slice(0, 400)}`,
      )
      lastError.status = response.status
      if (!TRANSIENT_STATUSES.has(response.status) || attempt === 3) {
        throw lastError
      }
      await sleep(300 * 2 ** attempt)
    }
    throw lastError ?? new Error('Calendar API request failed')
  }

  async function listEvents(calendarId, window) {
    const items = []
    let pageToken
    do {
      const page = await request(
        `/calendars/${encodeURIComponent(calendarId)}/events`,
        {
          params: {
            singleEvents: true,
            orderBy: 'startTime',
            maxResults: 2500,
            timeMin: window.timeMin,
            timeMax: window.timeMax,
            pageToken,
          },
        },
      )
      items.push(...(page.items ?? []))
      pageToken = page.nextPageToken
    } while (pageToken)
    return items
  }

  async function syncEvents(calendarId, syncToken) {
    const items = []
    let pageToken
    let nextSyncToken
    do {
      const page = await request(
        `/calendars/${encodeURIComponent(calendarId)}/events`,
        {
          params: {
            singleEvents: false,
            showDeleted: true,
            maxResults: 2500,
            syncToken,
            pageToken,
          },
        },
      )
      items.push(...(page.items ?? []))
      pageToken = page.nextPageToken
      if (!pageToken) nextSyncToken = page.nextSyncToken
    } while (pageToken)

    if (!nextSyncToken) {
      throw new Error(`Calendar omitted nextSyncToken for ${calendarId}`)
    }
    return { items, nextSyncToken }
  }

  function getCalendar(calendarId) {
    return request(`/calendars/${encodeURIComponent(calendarId)}`)
  }

  function watchEvents(calendarId, channel) {
    return request(
      `/calendars/${encodeURIComponent(calendarId)}/events/watch`,
      {
        method: 'POST',
        body: {
          id: channel.id,
          type: 'web_hook',
          address: channel.address,
          token: channel.token,
          params: { ttl: String(channel.ttlSeconds) },
        },
      },
    )
  }

  function stopChannel(channelId, resourceId) {
    return request('/channels/stop', {
      method: 'POST',
      body: { id: channelId, resourceId },
    })
  }

  return { getCalendar, listEvents, syncEvents, watchEvents, stopChannel }
}
