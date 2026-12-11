type Props = {
  /** 0..1 elapsed fraction of the current event. */
  fraction: number
  /** Fill color (already lightened), or dim for "between events". */
  color: string
  /** Countdown shown inside the ring, or null. */
  label: string | null
}

/**
 * Clock-style fill of the current event's elapsed time — the web analogue of
 * the Live Activity's circular ProgressView(timerInterval:). The sweep starts
 * at 12 o'clock and the countdown clamps at 0:00 rather than counting up.
 */
export function ProgressRing({ fraction, color, label }: Props) {
  const r = 44
  const c = 2 * Math.PI * r
  const clamped = Math.min(1, Math.max(0, fraction))
  return (
    <div className="ring">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle className="ring-track" cx="50" cy="50" r={r} />
        <circle
          className="ring-fill"
          cx="50"
          cy="50"
          r={r}
          stroke={color}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - clamped)}
          transform="rotate(-90 50 50)"
        />
      </svg>
      {label !== null && <div className="ring-label">{label}</div>}
    </div>
  )
}
