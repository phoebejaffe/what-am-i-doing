import { useLayoutEffect, useRef } from 'react'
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
  const agendaRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)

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

  // Grow the agenda to fill spare space: measure the rows at zoom 1, then
  // zoom the inner column up to the container's height — but never past the
  // point where a second row's title would ellipsize, so a single long title
  // clips instead of shrinking everything. Applied as a DOM style (not React
  // state) so it survives the 4Hz re-renders without churn.
  useLayoutEffect(() => {
    const el = agendaRef.current
    const inner = innerRef.current
    if (!el || !inner) return
    const update = () => {
      inner.style.zoom = '1'
      const natural = inner.scrollHeight || 1
      const zH = el.clientHeight / natural
      const availW = el.clientWidth
      const fits: number[] = []
      for (const row of inner.querySelectorAll<HTMLElement>('.ev')) {
        const time = row.querySelector<HTMLElement>('.ev-time')
        const title = row.querySelector<HTMLElement>('.ev-title')
        if (!title) continue
        const gap = parseFloat(getComputedStyle(row).columnGap) || 0
        const wraps =
          row.classList.contains('current') || row.classList.contains('free')
        // scrollWidth of a wrapping element is its box width, not the text's
        // natural width — measure with nowrap forced. Wrapping rows get a
        // 2-line budget.
        let titleW = title.scrollWidth
        if (wraps) {
          title.style.whiteSpace = 'nowrap'
          titleW = title.scrollWidth / 2
          title.style.whiteSpace = ''
        }
        const need = (time?.offsetWidth ?? 0) + gap + titleW
        if (need > 0) fits.push(availW / need)
      }
      fits.sort((a, b) => a - b)
      const zW = fits.length ? (fits[1] ?? fits[0]) : Infinity
      let z = Math.max(0.7, Math.min(4, zH, zW))
      // Word-boundary wrapping makes the 2-line heuristic optimistic —
      // step down until wrapping rows stop clamping.
      for (let i = 0; i < 8; i++) {
        inner.style.zoom = String(z)
        const clipped = [...inner.querySelectorAll<HTMLElement>('.ev-title')]
          .some((t) => t.scrollHeight > t.clientHeight + 2)
        if (!clipped) break
        z *= 0.92
      }
      inner.style.zoom = String(z)
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [rows.length, allDay.length, timed.length, events])

  return (
    <div className="display">
      <div className="display-main">
        <div className="agenda" ref={agendaRef}>
          <div className="agenda-inner" ref={innerRef}>
            {allDay.map((ev) => (
              <div className="ev allday" key={ev.key}>
                <span className="ev-time">all day</span>
                <span className="ev-title">{ev.title}</span>
              </div>
            ))}
            {rows.map((row) =>
              row.kind === 'free' ? (
                <div className="ev free" key="free">
                  <span className="ev-time">
                    {fmtTime(now)} – {fmtTime(row.until)}
                  </span>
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
