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

  // Labeled tick at each hour boundary; fainter unlabeled ticks at the
  // intervening quarter-hours.
  const firstQuarter = new Date(w0)
  firstQuarter.setMinutes(0, 0, 0)
  const marks: { t: number; hour: boolean }[] = []
  for (let t = firstQuarter.getTime() + 900_000; t < w1; t += 900_000) {
    marks.push({ t: (t - w0) / span, hour: t % 3_600_000 === 0 })
  }

  return (
    <div className="timeline" role="img" aria-label="Events from an hour ago to three hours from now">
      <div className="tl-marks" aria-hidden="true">
        {marks.map((m) => (
          <div className="tl-mark" key={m.t} style={{ left: pct(m.t) }}>
            {m.hour && <span className="tl-mark-label">{fmtHour(w0 + m.t * span)}</span>}
            <span className={m.hour ? 'tl-mark-tick' : 'tl-mark-tick minor'} />
          </div>
        ))}
      </div>
      <div
        className="timeline-lanes"
        /* more concurrent events → taller bar, one ~14px lane each */
        style={{ height: `calc(${lanes} * clamp(8px, 1.4vh, 16px))` }}
      >
        {laid.map((l) => (
          <div
            className="tl-event"
            key={l.ev.key}
            title={`${l.ev.title}`}
            style={{
              left: pct(l.left),
              width: pct(l.width),
              top: `${((l.lane / lanes) * 100).toFixed(3)}%`,
              /* shave 1px so adjacent lanes read as separate rects */
              height: `calc(${(100 / lanes).toFixed(3)}% - ${l.lane < lanes - 1 ? 1 : 0}px)`,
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
    </div>
  )
}
