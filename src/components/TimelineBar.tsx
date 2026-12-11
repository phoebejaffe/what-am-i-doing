import type { CalEvent } from '../lib/calendar'
import { lightenedFill, mutedTrack } from '../lib/colors'
import { fmtHour } from '../lib/time'

/** Linear window rendered by the bottom bar: now−1h … now+3h. */
const PAST_MS = 3_600_000
const FUTURE_MS = 3 * 3_600_000

type Laid = {
  ev: CalEvent
  lane: number
  left: number
  width: number
  /** 0..1 elapsed fraction inside this event. */
  fill: number
}

const pct = (f: number) => `${(f * 100).toFixed(3)}%`

/**
 * Linear-time progress bar across the bottom sliver — the analogue of the
 * Live Activity's PlanBar, but positioned by absolute time rather than
 * proportional block shares. Overlapping events pack into lanes; each event
 * is a muted-color rect with a lightened fill for the elapsed portion, like
 * the segment track/fill pair in the SwiftUI version.
 */
export function TimelineBar({ events, now }: { events: CalEvent[]; now: number }) {
  const w0 = now - PAST_MS
  const w1 = now + FUTURE_MS
  const span = w1 - w0

  const visible = events
    .filter((e) => !e.allDay && e.end > w0 && e.start < w1)
    .sort((a, b) => a.start - b.start || b.end - a.end)

  // Interval-partition into the fewest lanes (max overlap depth).
  const laneEnds: number[] = []
  const laid: Laid[] = visible.map((ev) => {
    let lane = laneEnds.findIndex((end) => end <= ev.start)
    if (lane === -1) {
      lane = laneEnds.length
      laneEnds.push(0)
    }
    laneEnds[lane] = ev.end
    const s = Math.max(ev.start, w0)
    const e = Math.min(ev.end, w1)
    return {
      ev,
      lane,
      left: (s - w0) / span,
      width: (e - s) / span,
      fill: Math.min(1, Math.max(0, (now - ev.start) / (ev.end - ev.start))),
    }
  })
  const lanes = Math.max(1, laneEnds.length)

  // Subtle tick at each hour boundary inside the window.
  const firstHour = new Date(w0)
  firstHour.setMinutes(0, 0, 0)
  const ticks: number[] = []
  for (let t = firstHour.getTime() + 3_600_000; t < w1; t += 3_600_000) {
    ticks.push((t - w0) / span)
  }

  return (
    <div className="timeline" role="img" aria-label="Events from an hour ago to three hours from now">
      <div className="tl-marks tl-marks-top" aria-hidden="true">
        {ticks.map((t) => (
          <div className="tl-mark" key={t} style={{ left: pct(t) }}>
            <span className="tl-mark-label">{fmtHour(w0 + t * span)}</span>
            <span className="tl-mark-tick" />
          </div>
        ))}
      </div>
      <div className="timeline-lanes">
        {laid.map((l) => (
          <div
            className="tl-event"
            key={l.ev.key}
            title={`${l.ev.title}`}
            style={{
              left: pct(l.left),
              width: pct(l.width),
              top: `${((l.lane / lanes) * 100).toFixed(3)}%`,
              height: `${(100 / lanes).toFixed(3)}%`,
              background: mutedTrack(l.ev.color),
            }}
          >
            <div
              className="tl-fill"
              style={{ width: pct(l.fill), background: lightenedFill(l.ev.color) }}
            />
          </div>
        ))}
        <div className="tl-now" style={{ left: pct(PAST_MS / span) }} />
      </div>
      <div className="tl-marks tl-marks-bottom" aria-hidden="true">
        {ticks.map((t) => (
          <div className="tl-mark" key={t} style={{ left: pct(t) }}>
            <span className="tl-mark-tick" />
            <span className="tl-mark-label">{fmtHour(w0 + t * span)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
