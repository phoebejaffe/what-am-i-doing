import { useEffect, useState } from 'react'
import {
  fetchEvents,
  listCalendars,
  type CalendarInfo,
  type CalEvent,
} from '../lib/calendar'
import { AuthError } from '../lib/google'

// Google Calendar push (events.watch) needs a public HTTPS webhook — a server
// component this app deliberately avoids. A tight poll of the small day
// window is the no-server equivalent: changes land within ~10s. Each request
// is one events.list per calendar over a ≤2-day window, far under quota.
const REFRESH_MS = 10_000

export function useCalendars(token: string | null, onAuthError: () => void) {
  const [calendars, setCalendars] = useState<CalendarInfo[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!token) return
    let cancelled = false
    listCalendars(token)
      .then((c) => !cancelled && setCalendars(c))
      .catch((e) => {
        if (cancelled) return
        if (e instanceof AuthError) onAuthError()
        else setError('Could not load calendars.')
      })
    return () => {
      cancelled = true
    }
  }, [token, onAuthError])

  return { calendars, error }
}

export function useEvents(
  token: string | null,
  calendars: CalendarInfo[] | null,
  selectedIds: string[],
  onAuthError: () => void,
) {
  const [events, setEvents] = useState<CalEvent[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!token || !calendars) return
    const selected = calendars.filter((c) => selectedIds.includes(c.id))
    if (selected.length === 0) {
      setEvents([])
      return
    }
    let cancelled = false

    const load = () => {
      fetchEvents(token, selected, Date.now())
        .then((e) => !cancelled && setEvents(e))
        .catch((e) => {
          if (cancelled) return
          if (e instanceof AuthError) onAuthError()
          else setError('Could not load events.')
        })
    }

    load()
    const interval = setInterval(load, REFRESH_MS)
    const onFocus = () => load()
    const onVisible = () => {
      if (!document.hidden) load()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      clearInterval(interval)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [token, calendars, selectedIds, onAuthError])

  return { events, error }
}
