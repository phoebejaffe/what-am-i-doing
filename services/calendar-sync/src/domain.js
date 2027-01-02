const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events.readonly'
const CALENDAR_METADATA_SCOPE =
  'https://www.googleapis.com/auth/calendar.calendars.readonly'

export function parseCalendarIds(value) {
  const ids = String(value ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)

  if (ids.length === 0) {
    throw new Error('CALENDAR_IDS must contain at least one calendar ID')
  }

  return [...new Set(ids)]
}

function dateParts(dateText) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText)
  if (!match) throw new Error(`Invalid Calendar date: ${dateText}`)
  const [, year, month, day] = match.map(Number)
  const check = new Date(Date.UTC(year, month - 1, day))
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`Invalid Calendar date: ${dateText}`)
  }
  return { year, month, day }
}

function localDateTimeParts(value) {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/.exec(value)
  if (!match) throw new Error(`Invalid local Calendar date-time: ${value}`)
  const [, year, month, day, hour, minute, second, fraction = ''] = match
  return {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour),
    minute: Number(minute),
    second: Number(second),
    millisecond: Number((fraction + '000').slice(0, 3)),
  }
}

function offsetAt(epochMs, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(epochMs))
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  const localAsUtc = Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day),
    Number(values.hour),
    Number(values.minute),
    Number(values.second),
  )
  return localAsUtc - Math.floor(epochMs / 1000) * 1000
}

function zonedLocalToEpoch(parts, timeZone) {
  const localAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour ?? 0,
    parts.minute ?? 0,
    parts.second ?? 0,
    parts.millisecond ?? 0,
  )
  let epochMs = localAsUtc
  for (let i = 0; i < 3; i++) {
    epochMs = localAsUtc - offsetAt(epochMs, timeZone)
  }
  return epochMs
}

export function parseCalendarDate(value, timeZone) {
  const parts = dateParts(value)
  return zonedLocalToEpoch(parts, timeZone)
}

function parseCalendarDateTime(value, timeZone) {
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(value)) {
    return Date.parse(value)
  }
  return zonedLocalToEpoch(localDateTimeParts(value), timeZone)
}

function responseStatusForOwner(attendees, ownerEmail) {
  const owner = ownerEmail.toLowerCase()
  const self = attendees?.find(
    (attendee) => String(attendee.email ?? '').toLowerCase() === owner,
  )
  if (self?.responseStatus === 'declined') return 'declined'
  if (self?.responseStatus === 'tentative') return 'tentative'
  return null
}

export function normalizeCalendarEvent(
  item,
  calendarId,
  ownerEmails,
  timeZone,
  ownerCalendarIds = [],
) {
  if (
    !item ||
    item.status === 'cancelled' ||
    !item.id ||
    !item.start ||
    !item.end
  ) {
    return null
  }

  const allDay = !item.start.dateTime
  let start
  let end
  try {
    start = allDay
      ? parseCalendarDate(item.start.date, timeZone)
      : parseCalendarDateTime(
          item.start.dateTime,
          item.start.timeZone || timeZone,
        )
    end = allDay
      ? parseCalendarDate(item.end.date, timeZone)
      : parseCalendarDateTime(item.end.dateTime, item.end.timeZone || timeZone)
  } catch {
    return null
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return null
  }
  const rsvpByEmail = Object.fromEntries(
    ownerEmails.map((email) => [
      email.toLowerCase(),
      responseStatusForOwner(item.attendees, email),
    ]),
  )
  const participantEmails = new Set([
    ...(item.attendees ?? []).map((attendee) =>
      String(attendee.email ?? '').toLowerCase(),
    ),
    String(item.organizer?.email ?? '').toLowerCase(),
  ])
  participantEmails.delete('')
  const invitedCalendarIds = ownerCalendarIds.filter((id) =>
    participantEmails.has(id.toLowerCase()),
  )

  return {
    id: item.id,
    calendarId,
    title: item.summary || '(no title)',
    start,
    end,
    allDay,
    rsvp: rsvpByEmail[ownerEmails[0]?.toLowerCase()] ?? null,
    rsvpByEmail,
    ...(invitedCalendarIds.length ? { invitedCalendarIds } : {}),
  }
}

function appendUnique(values, value) {
  if (value && !values.includes(value)) values.push(value)
}

function calendarValues(event, pluralKey, singularKey) {
  const values = []
  if (Array.isArray(event[pluralKey])) {
    for (const value of event[pluralKey]) appendUnique(values, value)
  }
  appendUnique(values, event[singularKey])
  return values
}

function mergeCalendarCopy(target, source) {
  const calendarIds = [
    ...calendarValues(target, 'calendarIds', 'calendarId'),
    ...calendarValues(source, 'calendarIds', 'calendarId'),
  ]
  const calendars = [
    ...calendarValues(target, 'calendars', 'calendar'),
    ...calendarValues(source, 'calendars', 'calendar'),
  ]
  target.calendarIds = [...new Set(calendarIds)]
  target.calendars = [...new Set(calendars)]
  target.calendarId = target.calendarId || source.calendarId
  target.calendar = target.calendar || source.calendar
  target.ownerLabels = [
    ...new Set([...(target.ownerLabels ?? []), ...(source.ownerLabels ?? [])]),
  ]
  target.rsvp = target.rsvp ?? source.rsvp ?? null
  if (source.rsvpByEmail) {
    const merged = { ...target.rsvpByEmail }
    for (const [email, status] of Object.entries(source.rsvpByEmail)) {
      if (merged[email] == null) merged[email] = status
    }
    target.rsvpByEmail = merged
  }
}

export function dedupeAndSortEvents(events, limit = 100) {
  const byKey = new Map()
  const unique = []
  for (const event of events) {
    const key = JSON.stringify([event.title, event.start, event.end])
    const existing = byKey.get(key)
    if (existing) {
      mergeCalendarCopy(existing, event)
      continue
    }
    mergeCalendarCopy(event, {})
    byKey.set(key, event)
    unique.push(event)
  }
  unique.sort((a, b) => a.start - b.start || a.end - b.end)
  return unique.slice(0, limit)
}

export function isJsonpCallback(value) {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(String(value ?? ''))
}

export function snapshotWindow(now, lookbackHours = 24, lookaheadHours = 72) {
  return {
    timeMin: new Date(now - lookbackHours * 3_600_000).toISOString(),
    timeMax: new Date(now + lookaheadHours * 3_600_000).toISOString(),
  }
}

export function hasCalendarScope(scopes) {
  return Array.isArray(scopes) && scopes.includes(CALENDAR_SCOPE)
}

export { CALENDAR_METADATA_SCOPE, CALENDAR_SCOPE }
