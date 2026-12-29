import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import type { CalEvent } from '../lib/calendar'
import { EVENT_COLOR_ORDER, EVENT_COLOR_PRESETS, mutedTrack } from '../lib/colors'
import { fmtCountdown, fmtDuration, fmtRange, fmtTime, startOfDay } from '../lib/time'
import { ProgressRing } from './ProgressRing'
import { Settings } from './Settings'
import { TimelineBar } from './TimelineBar'

const MAYBE_KEY = 'waid.showMaybe'
const END_TIME_KEY = 'waid.showEndTimes'
const PAST_KEY = 'waid.pastCount'
const FUTURE_KEY = 'waid.futureCount'
const AGENDA_FIT_WIDTH = 0.85

function loadShowMaybe(): boolean {
  try {
    return localStorage.getItem(MAYBE_KEY) === '1'
  } catch {
    return false
  }
}

function loadShowEndTimes(): boolean {
  try {
    return localStorage.getItem(END_TIME_KEY) === '1'
  } catch {
    return false
  }
}

function loadCount(key: string, fallback: number): number {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return fallback
    const n = Number(raw)
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback
  } catch {
    return fallback
  }
}

function save(key: string, v: string) {
  try {
    localStorage.setItem(key, v)
  } catch {
    /* private mode etc. */
  }
}

function fmtRowTime(start: number, end: number, showEndTime: boolean): string {
  return showEndTime ? fmtRange(start, end) : fmtTime(start)
}

function TimeLabel({ color, children }: { color?: string; children: ReactNode }) {
  return (
    <span className="ev-time">
      <span
        className={color ? 'ev-dot' : 'ev-dot empty'}
        style={color ? { background: color } : undefined}
      />
      <span className="ev-time-lines">{children}</span>
    </span>
  )
}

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
  const mountedRef = useRef(false)
  const userScrolledRef = useRef(false)
  const idleTimerRef = useRef<number | undefined>(undefined)
  const [showMaybe, setShowMaybe] = useState(loadShowMaybe)
  const [showEndTimes, setShowEndTimes] = useState(loadShowEndTimes)
  const [pastCount, setPastCount] = useState(() => loadCount(PAST_KEY, 2))
  const [futureCount, setFutureCount] = useState(() => loadCount(FUTURE_KEY, 4))
  const [settingsOpen, setSettingsOpen] = useState(false)

  const toggleMaybe = (v: boolean) => {
    setShowMaybe(v)
    save(MAYBE_KEY, v ? '1' : '0')
  }
  const toggleEndTimes = (v: boolean) => {
    setShowEndTimes(v)
    save(END_TIME_KEY, v ? '1' : '0')
  }
  const changePast = (v: number) => {
    setPastCount(v)
    save(PAST_KEY, String(v))
  }
  const changeFuture = (v: number) => {
    setFutureCount(v)
    save(FUTURE_KEY, String(v))
  }

  const dayStart = startOfDay(now)
  const dayEnd = dayStart + 86_400_000

  // Declined events never render; tentative ones need the Maybe setting.
  const visible = events
    .filter((e) => e.rsvp !== 'declined' && (showMaybe || e.rsvp !== 'tentative'))
    .map((ev, index) => ({
      ...ev,
      color: EVENT_COLOR_PRESETS[EVENT_COLOR_ORDER[index % EVENT_COLOR_ORDER.length]],
    }))
  const today = visible.filter((e) => e.end > dayStart && e.start < dayEnd)
  const timed = today.filter((e) => !e.allDay)
  const allDay = today.filter((e) => e.allDay)

  const current = timed.filter((e) => e.start <= now && now < e.end)
  const next = timed.find((e) => e.start > now)
  const hasLaterToday = timed.some((e) => e.start > now || (e.start <= now && now < e.end))

  // Settings cap how many past/upcoming rows render; current is always
  // shown and `next`/`ring` still see the full day.
  const shownPast = timed.filter((e) => e.end <= now).slice(-pastCount)
  const shownUpcoming = timed.filter((e) => e.start > now).slice(0, futureCount)
  const shown = [...shownPast, ...current, ...shownUpcoming]
  const rows: Row[] = shown.map((ev) => ({
    kind: 'event',
    ev,
    state: ev.end <= now ? 'past' : ev.start <= now ? 'current' : 'upcoming',
  }))
  // Between events, a "Free until" row stands in for the current slot — same
  // role as "Plan starts in" in the Live Activity.
  if (current.length === 0 && next) {
    rows.splice(shownPast.length, 0, { kind: 'free', until: next.start })
  }

  // Current events nest outward-in in agenda order, with matching countdowns
  // stacked in the same order. Between events the single ring goes dim and
  // counts down to the next start, like the Live Activity.
  const ring = current.length
    ? {
        rings: current.map((ev) => ({
          key: ev.key,
          fraction: (now - ev.start) / (ev.end - ev.start),
          color: ev.color,
          track: mutedTrack(ev.color),
        })),
        labels: current.map((ev) => ({
          key: ev.key,
          text: fmtCountdown(ev.end - now),
          color: current.length > 1 ? ev.color : undefined,
        })),
      }
    : next
      ? {
          rings: [{ fraction: 0, color: 'rgba(255,255,255,0.28)' }],
          labels: [{ text: fmtCountdown(next.start - now) }],
        }
      : { rings: [{ fraction: 0, color: 'rgba(255,255,255,0.12)' }], labels: [] }

  // The agenda scrolls; the current row's center is anchored 40% down the
  // visible list. Rows render at the largest zoom that keeps at most one
  // title ellipsized (a single long title clips instead of shrinking
  // everything) — height no longer caps the zoom, so the list overflows
  // and scrolls. Applied as DOM styles (not React state) so they survive
  // the 4Hz re-renders without churn.
  const anchorKey = current[0]?.key ?? (next ? 'free' : 'none')
  useLayoutEffect(() => {
    const el = agendaRef.current
    const inner = innerRef.current
    if (!el || !inner) return

    const fitZoom = () => {
      inner.style.zoom = '1'
      const availW = el.clientWidth * AGENDA_FIT_WIDTH
      const fits: number[] = []
      for (const row of inner.querySelectorAll<HTMLElement>('.ev')) {
        const time = row.querySelector<HTMLElement>('.ev-time')
        const title = row.querySelector<HTMLElement>('.ev-title')
        if (!title) continue
        const gap = parseFloat(getComputedStyle(row).columnGap) || 0
        // scrollWidth of a wrapping element is its box width, not the text's
        // natural width — measure with nowrap forced. Every title gets a
        // 2-line budget.
        title.style.whiteSpace = 'nowrap'
        const titleW = title.scrollWidth / 2
        title.style.whiteSpace = ''
        const need = (time?.offsetWidth ?? 0) + gap + titleW
        if (need > 0) fits.push(availW / need)
      }
      fits.sort((a, b) => a - b)
      const zW = fits.length ? (fits[1] ?? fits[0]) : Infinity
      let z = Math.max(0.7, Math.min(2.2, zW))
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

    const reanchor = (animate: boolean) => {
      const row =
        inner.querySelector<HTMLElement>('.ev.current') ??
        inner.querySelector<HTMLElement>('.ev.free') ??
        inner.querySelector<HTMLElement>('.ev.upcoming')
      if (!row) return
      const rr = row.getBoundingClientRect()
      const er = el.getBoundingClientRect()
      const delta = rr.top + rr.height / 2 - (er.top + er.height * 0.4)
      const max = Math.max(0, el.scrollHeight - el.clientHeight)
      el.scrollTo({
        top: Math.max(0, Math.min(el.scrollTop + delta, max)),
        behavior: animate ? 'smooth' : 'instant',
      })
    }

    const update = (animate: boolean) => {
      fitZoom()
      if (!userScrolledRef.current) reanchor(animate)
    }

    // Load lands instantly; event changes ease in.
    update(mountedRef.current)
    mountedRef.current = true
    // Resize snaps instantly even mid user-scroll.
    const ro = new ResizeObserver(() => {
      fitZoom()
      reanchor(false)
    })
    ro.observe(el)

    // A scroll gesture pauses re-anchoring for a minute, then eases back.
    const onUserScroll = () => {
      userScrolledRef.current = true
      window.clearTimeout(idleTimerRef.current)
      el.scrollTo({ top: el.scrollTop, behavior: 'instant' })
      idleTimerRef.current = window.setTimeout(() => {
        userScrolledRef.current = false
        reanchor(true)
      }, 60_000)
    }
    el.addEventListener('wheel', onUserScroll, { passive: true })
    el.addEventListener('touchstart', onUserScroll, { passive: true })
    el.addEventListener('keydown', onUserScroll)

    return () => {
      ro.disconnect()
      window.clearTimeout(idleTimerRef.current)
      el.removeEventListener('wheel', onUserScroll)
      el.removeEventListener('touchstart', onUserScroll)
      el.removeEventListener('keydown', onUserScroll)
    }
  }, [rows.length, allDay.length, timed.length, events, anchorKey, showEndTimes])

  return (
    <div className="display">
      <div className="display-main">
        <div className="agenda" ref={agendaRef} tabIndex={0}>
          {/* Scroll room so the anchor row can always reach the 40% line —
              sized in cqh so the zoomed inner column doesn't scale them. */}
          <div className="agenda-pad agenda-pad-top" aria-hidden="true" />
          <div
            className={showEndTimes ? 'agenda-inner' : 'agenda-inner start-only'}
            ref={innerRef}
          >
            {allDay.map((ev) => (
              <div className="ev allday" key={ev.key}>
                <TimeLabel color={ev.color}>
                  <span>all day</span>
                </TimeLabel>
                <span className="ev-title">{ev.title}</span>
              </div>
            ))}
            {rows.map((row) =>
              row.kind === 'free' ? (
                <div className="ev free" key="free">
                  <TimeLabel>
                    <span>{fmtRowTime(now, row.until, showEndTimes)}</span>
                  </TimeLabel>
                  <span className="ev-title">Free until {fmtTime(row.until)}</span>
                </div>
              ) : (
                <div className={`ev ${row.state}`} key={row.ev.key}>
                  <TimeLabel color={row.ev.color}>
                    <span>{fmtRowTime(row.ev.start, row.ev.end, showEndTimes)}</span>
                    {!showEndTimes && (
                      <span className="ev-duration">
                        {fmtDuration(row.ev.start, row.ev.end)}
                      </span>
                    )}
                  </TimeLabel>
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
          <div className="agenda-pad agenda-pad-bottom" aria-hidden="true" />
        </div>
        <div className="ring-side">
          <ProgressRing rings={ring.rings} labels={ring.labels} />
        </div>
      </div>
      <TimelineBar events={visible} now={now} />
      <div className="corner">
        {notice && <span className="error">{notice}</span>}
        <button onClick={() => setSettingsOpen(true)}>settings</button>
        <button onClick={onEditCalendars}>calendars</button>
        <button onClick={onSignOut}>sign out</button>
      </div>
      {settingsOpen && (
        <Settings
          showMaybe={showMaybe}
          onToggleMaybe={toggleMaybe}
          showEndTimes={showEndTimes}
          onToggleEndTimes={toggleEndTimes}
          pastCount={pastCount}
          futureCount={futureCount}
          onPastCount={changePast}
          onFutureCount={changeFuture}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  )
}
