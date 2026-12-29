export type RingProgress = {
  key?: string
  /** 0..1 elapsed fraction of the event. */
  fraction: number
  /** Fill color, or dim for "between events". */
  color: string
  /** Muted track color, when the ring represents a colored event. */
  track?: string
}

export type RingLabel = {
  key?: string
  text: string
  /** Matching event color for concurrent events; omitted means white. */
  color?: string
}

type Props = {
  /** Outermost ring first. */
  rings: RingProgress[]
  /** Countdowns shown inside the rings, outermost ring first. */
  labels: RingLabel[]
}

const OUTER_RADIUS = 44
const INNER_RADIUS = 18
const TWO_RING_STEP = 8
const MULTI_RING_STEP = 6

/**
 * Clock-style fill of the current events' elapsed time — the web analogue of
 * the Live Activity's circular ProgressView(timerInterval:). Overlapping
 * events nest inward in agenda order. Sweeps start at 12 o'clock and the
 * countdowns clamp at 0:00 rather than counting up.
 */
export function ProgressRing({ rings, labels }: Props) {
  const count = rings.length
  const step =
    count <= 1
      ? 0
      : Math.min(
          count >= 3 ? MULTI_RING_STEP : TWO_RING_STEP,
          (OUTER_RADIUS - INNER_RADIUS) / (count - 1),
        )
  const strokeWidth =
    count <= 1 ? 7 : Math.max(2, Math.min(count >= 3 ? 4 : 6, step * 0.75))
  const labelClass =
    labels.length > 1
      ? `ring-labels count-${Math.min(labels.length, 4)}`
      : 'ring-labels'
  return (
    <div className={count > 1 ? 'ring multi' : 'ring'}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        {rings.map((ring, index) => {
          const r = OUTER_RADIUS - index * step
          const c = 2 * Math.PI * r
          const clamped = Math.min(1, Math.max(0, ring.fraction))
          return (
            <g key={ring.key ?? index}>
              <circle
                className={ring.track ? 'ring-track colored' : 'ring-track'}
                cx="50"
                cy="50"
                r={r}
                strokeWidth={strokeWidth}
                style={ring.track ? { stroke: ring.track } : undefined}
              />
              <circle
                className="ring-fill"
                cx="50"
                cy="50"
                r={r}
                stroke={ring.color}
                strokeWidth={strokeWidth}
                strokeDasharray={c}
                strokeDashoffset={c * (1 - clamped)}
                transform="rotate(-90 50 50)"
              />
            </g>
          )
        })}
      </svg>
      {labels.length > 0 && (
        <div className={labelClass}>
          {labels.map((label, index) => (
            <div
              className="ring-label"
              key={label.key ?? index}
              style={label.color ? { color: label.color } : undefined}
            >
              {label.text}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
