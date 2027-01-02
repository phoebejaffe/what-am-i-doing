// Minimal REST client for the Google Calendar v3 API — plain fetch with the
// GIS access token, no gapi dependency.
import { AuthError } from './google'

const API = 'https://www.googleapis.com/calendar/v3'

export type CalendarInfo = {
  id: string
  summary: string
  /** Hex color from the calendar list entry (Google palette). */
  color: string
  primary: boolean
}

export type CalEvent = {
  key: string
  calendarId: string
  title: string
  /** ms epoch */
  start: number
  end: number
  color: string
  allDay: boolean
  /** The signed-in user's own RSVP, if they're an attendee. */
  rsvp: 'declined' | 'tentative' | null
}

type CalendarListResponse = {
  items?: {
    id: string
    summary?: string
    summaryOverride?: string
    backgroundColor?: string
    primary?: boolean
    accessRole?: string
  }[]
}

type EventsResponse = {
  items?: {
    id: string
    status?: string
    summary?: string
    start?: { date?: string; dateTime?: string }
    end?: { date?: string; dateTime?: string }
    attendees?: { self?: boolean; responseStatus?: string }[]
  }[]
}

async function api<T>(
  token: string,
  path: string,
  params: Record<string, string> = {},
): Promise<T> {
  const url = `${API}${path}?${new URLSearchParams(params)}`
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (res.status === 401 || res.status === 403) {
    throw new AuthError(`Calendar API ${res.status}`)
  }
  if (!res.ok) throw new Error(`Calendar API ${res.status} on ${path}`)
  return res.json() as Promise<T>
}

export async function listCalendars(token: string): Promise<CalendarInfo[]> {
  const resp = await api<CalendarListResponse>(token, '/users/me/calendarList', {
    maxResults: '250',
    minAccessRole: 'reader',
  })
  return (resp.items ?? []).map((c) => ({
    id: c.id,
    summary: c.summaryOverride || c.summary || c.id,
    color: c.backgroundColor || '#8e8e93',
    primary: Boolean(c.primary),
  }))
}

function toCalEvent(
  item: NonNullable<EventsResponse['items']>[number],
  cal: CalendarInfo,
): CalEvent | null {
  if (item.status === 'cancelled' || !item.start || !item.end) return null
  const allDay = !item.start.dateTime
  // All-day events carry `date` ("2026-12-11"); end.date is exclusive.
  const start = Date.parse(item.start.dateTime ?? `${item.start.date}T00:00:00`)
  const end = Date.parse(item.end.dateTime ?? `${item.end.date}T00:00:00`)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return null
  }
  const self = item.attendees?.find((a) => a.self)
  const rsvp =
    self?.responseStatus === 'declined'
      ? 'declined'
      : self?.responseStatus === 'tentative'
        ? 'tentative'
        : null
  return {
    key: `${cal.id}:${item.id}`,
    calendarId: cal.id,
    title: item.summary || '(no title)',
    start,
    end,
    color: cal.color,
    allDay,
    rsvp,
  }
}

function dedupeEvents(events: CalEvent[]): CalEvent[] {
  const seen = new Set<string>()
  return events.filter((event) => {
    const key = JSON.stringify([event.title, event.start, event.end])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * Timed + all-day events intersecting [now's local day, +48h). The fetch
 * window spills a day past "today" so the bottom bar's now+3h edge has data
 * near midnight; callers filter to what they render. An event spanning
 * midnight is included because timeMin bounds event *end* times.
 */
export async function fetchEvents(
  token: string,
  calendars: CalendarInfo[],
  now: number,
): Promise<CalEvent[]> {
  const dayStart = new Date(now)
  dayStart.setHours(0, 0, 0, 0)
  const timeMin = dayStart.toISOString()
  const timeMax = new Date(dayStart.getTime() + 48 * 3_600_000).toISOString()
  const lists = await Promise.all(
    calendars.map(async (cal) => {
      const resp = await api<EventsResponse>(
        token,
        `/calendars/${encodeURIComponent(cal.id)}/events`,
        {
          singleEvents: 'true',
          orderBy: 'startTime',
          timeMin,
          timeMax,
          maxResults: '250',
        },
      )
      return (resp.items ?? [])
        .map((item) => toCalEvent(item, cal))
        .filter((e): e is CalEvent => e !== null)
    }),
  )
  return dedupeEvents(lists.flat()).sort(
    (a, b) => a.start - b.start || a.end - b.end,
  )
}
