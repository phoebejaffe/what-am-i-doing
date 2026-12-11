import type { CalEvent } from '../lib/calendar'
import { lightenedFill } from '../lib/colors'
import { fmtCountdown, fmtRange, fmtTime, startOfDay } from '../lib/time'
import { ProgressRing } from './ProgressRing'
import { TimelineBar } from './TimelineBar'

type Props = {
  events: CalEvent[]
  now: number
  notice?: string | null
  onEditCalendars: () => void
  onSignOut: () => void
}

type Row =
  | { kind: 'event'; ev: CalEvent; state: 'past' | 'current' | 'upcoming' }
  | { kind: 'free'; until: number }

/**
 * The Live Activity lock-screen card blown up to fill the window: agenda
 * rows on the left (previous + current + upcoming for today), the clock ring
 * on the right tracking the current event, and the linear timeline bar in a
 * bottom sliver.
 */
export function Display({ events, now, notice, onEditCalendars, onSignOut }: Props) {
  const dayStart = startOfDay(now)
  const dayEnd = dayStart + 86_400_000

  const today = events.filter((e) => e.end > dayStart && e.start < dayEnd)
  const timed = today.filter((e) => !e.allDay)
  const allDay = today.filter((e) => e.allDay)

  const current = timed.filter((e) => e.start <= now && now < e.end)
  const next = timed.find((e) => e.start > now)
  const hasLaterToday = timed.some((e) => e.start > now || (e.start <= now && now < e.end))

  const rows: Row[] = timed.map((ev) => ({
    kind: 'event',
    ev,
    state: ev.end <= now ? 'past' : ev.start <= now ? 'current' : 'upcoming',
  }))
  // Between events, a "Free until" row stands in for the current slot — same
  // role as "Plan starts in" in the Live Activity.
  if (current.length === 0 && next) {
    const insertAt = rows.filter((r) => r.kind === 'event' && r.state === 'past').length
    rows.splice(insertAt, 0, { kind: 'free', until: next.start })
  }

  // The ring tracks the soonest-ending current event; between events it goes
  // dim and counts down to the next start, like the Live Activity.
  const ringEvent = current.length
    ? current.reduce((a, b) => (a.end < b.end ? a : b))
    : null
  const ring = ringEvent
    ? {
        fraction: (now - ringEvent.start) / (ringEvent.end - ringEvent.start),
        color: lightenedFill(ringEvent.color),
        label: fmtCountdown(ringEvent.end - now),
      }
    : next
      ? { fraction: 0, color: 'rgba(255,255,255,0.28)', label: fmtCountdown(next.start - now) }
      : { fraction: 0, color: 'rgba(255,255,255,0.12)', label: null }

  return (
    <div className="display">
      <div className="display-main">
        <div className="agenda">
          {allDay.map((ev) => (
            <div className="ev allday" key={ev.key}>
              <span className="ev-time">all day</span>
              <span className="ev-title">{ev.title}</span>
            </div>
          ))}
          {rows.map((row) =>
            row.kind === 'free' ? (
              <div className="ev free" key="free">
                <span className="ev-time">{fmtTime(now)} – {fmtTime(row.until)}</span>
                <span className="ev-title">Free until {fmtTime(row.until)}</span>
              </div>
            ) : (
              <div className={`ev ${row.state}`} key={row.ev.key}>
                <span className="ev-time">{fmtRange(row.ev.start, row.ev.end)}</span>
                <span className="ev-title">{row.ev.title}</span>
              </div>
            ),
          )}
          {timed.length === 0 && (
            <div className="ev current">
              <span className="ev-title">Nothing scheduled today</span>
            </div>
          )}
          {timed.length > 0 && !hasLaterToday && current.length === 0 && (
            <div className="ev free">
              <span className="ev-title">Done for today</span>
            </div>
          )}
        </div>
        <div className="ring-side">
          <ProgressRing fraction={ring.fraction} color={ring.color} label={ring.label} />
        </div>
      </div>
      <TimelineBar events={events} now={now} />
      <div className="corner">
        {notice && <span className="error">{notice}</span>}
        <button onClick={onEditCalendars}>calendars</button>
        <button onClick={onSignOut}>sign out</button>
      </div>
    </div>
  )
}
