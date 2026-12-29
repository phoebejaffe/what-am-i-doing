// Demo mode (`?demo` in the URL): fake calendars and events relative to now,
// so the display can be exercised without OAuth.
import type { CalendarInfo, CalEvent } from './calendar'

const QUERY = new URLSearchParams(window.location.search)
export const DEMO = QUERY.has('demo')
const OVERLAP = QUERY.has('overlap')

export function demoCalendars(): CalendarInfo[] {
  return [
    { id: 'work', summary: 'Work', color: '#a4bdfc', primary: true },
    { id: 'personal', summary: 'Personal', color: '#7ae7bf', primary: false },
    { id: 'family', summary: 'Family', color: '#fbd75b', primary: false },
  ]
}

const MIN = 60_000

export function demoEvents(now: number): CalEvent[] {
  const ev = (
    key: string,
    calendarId: string,
    title: string,
    start: number,
    end: number,
    color: string,
    allDay = false,
    rsvp: CalEvent['rsvp'] = null,
  ): CalEvent => ({ key, calendarId, title, start, end, color, allDay, rsvp })
  return [
    ev('all-day', 'personal', 'Submit expense reports', now, now + 1, '#7ae7bf', true),
    ev('standup', 'work', 'Morning standup', now - 80 * MIN, now - 35 * MIN, '#a4bdfc'),
    ev('deep', 'work', 'Deep work: spec draft', now - 20 * MIN, now + 40 * MIN, '#a4bdfc'),
    ...(OVERLAP
      ? [ev('overlap', 'personal', 'Overlapping focus', now - 10 * MIN, now + 30 * MIN, '#7ae7bf')]
      : []),
    ev('gym', 'personal', 'Gym', now + 10 * MIN, now + 70 * MIN, '#7ae7bf'),
    ev('lunch', 'family', 'Lunch with Sam', now + 45 * MIN, now + 105 * MIN, '#fbd75b', false, 'tentative'),
    ev('sync', 'work', 'Team sync', now + 110 * MIN, now + 140 * MIN, '#a4bdfc'),
    ev('review', 'work', 'Design review', now + 160 * MIN, now + 190 * MIN, '#a4bdfc'),
    ev('dinner', 'family', 'Dinner prep', now + 250 * MIN, now + 310 * MIN, '#fbd75b', false, 'declined'),
  ]
}
