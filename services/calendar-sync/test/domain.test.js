import assert from 'node:assert/strict'
import test from 'node:test'
import {
  dedupeAndSortEvents,
  isJsonpCallback,
  normalizeCalendarEvent,
  parseCalendarDate,
  parseCalendarIds,
  snapshotWindow,
} from '../src/domain.js'

test('calendar IDs are trimmed and deduplicated', () => {
  assert.deepEqual(parseCalendarIds(' one@example.com, two@example.com,one@example.com '), [
    'one@example.com',
    'two@example.com',
  ])
  assert.throws(() => parseCalendarIds(' , '), /CALENDAR_IDS/)
})

test('all-day dates use Pacific midnight across daylight-saving changes', () => {
  assert.equal(
    new Date(parseCalendarDate('2026-03-08', 'America/Los_Angeles')).toISOString(),
    '2026-03-08T08:00:00.000Z',
  )
  assert.equal(
    new Date(parseCalendarDate('2026-03-09', 'America/Los_Angeles')).toISOString(),
    '2026-03-09T07:00:00.000Z',
  )
  assert.equal(
    new Date(parseCalendarDate('2026-11-02', 'America/Los_Angeles')).toISOString(),
    '2026-11-02T08:00:00.000Z',
  )
})

test('normalizes timed and all-day events and preserves owner RSVP', () => {
  const event = normalizeCalendarEvent(
    {
      id: 'event-1',
      summary: 'Appointment',
      start: { dateTime: '2026-12-30T10:00:00-08:00' },
      end: { dateTime: '2026-12-30T10:30:00-08:00' },
      attendees: [{ email: 'owner@example.com', responseStatus: 'tentative' }],
    },
    'calendar@example.com',
    ['owner@example.com'],
    'America/Los_Angeles',
  )
  assert.equal(event.start, Date.parse('2026-12-30T18:00:00.000Z'))
  assert.equal(event.rsvp, 'tentative')
  assert.equal(event.allDay, false)
})

test('deduplicates different event IDs by title and interval while merging ownership', () => {
  const events = [
    { title: 'Later', start: 20, end: 30 },
    {
      id: 'event-a',
      title: 'Same',
      start: 10,
      end: 15,
      calendarId: 'a',
      calendar: 'A calendar',
      rsvpByEmail: { 'one@example.com': null },
    },
    {
      id: 'event-b',
      title: 'Same',
      start: 10,
      end: 15,
      calendarId: 'b',
      calendar: 'B calendar',
      rsvpByEmail: { 'two@example.com': 'tentative' },
    },
    { id: 'event-c', title: 'Same', start: 10, end: 16 },
  ]
  const result = dedupeAndSortEvents(events, 2)
  assert.deepEqual(
    result.map((event) => [event.id, event.title, event.end]),
    [
      ['event-a', 'Same', 15],
      ['event-c', 'Same', 16],
    ],
  )
  assert.deepEqual(result[0].calendarIds, ['a', 'b'])
  assert.deepEqual(result[0].calendars, ['A calendar', 'B calendar'])
  assert.equal(result[0].rsvpByEmail['two@example.com'], 'tentative')
})

test('JSONP callbacks allow identifiers only', () => {
  assert.equal(isJsonpCallback('waidCallback_1'), true)
  assert.equal(isJsonpCallback('alert(1)'), false)
})

test('snapshot window uses configured relative bounds', () => {
  const window = snapshotWindow(Date.parse('2026-12-30T12:00:00Z'), 24, 72)
  assert.equal(window.timeMin, '2026-12-29T12:00:00.000Z')
  assert.equal(window.timeMax, '2027-01-02T12:00:00.000Z')
})
