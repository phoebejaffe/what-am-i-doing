// Time formatting helpers matching the Live Activity's conventions.

const timeFmt = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
})

/** "11:35 AM" — locale-shortened clock time. */
export function fmtTime(ms: number): string {
  return timeFmt.format(new Date(ms))
}

/** "9:00 – 10:00 AM" range label for an agenda row. */
export function fmtRange(start: number, end: number): string {
  return `${fmtTime(start)} – ${fmtTime(end)}`
}

/**
 * Remaining-time countdown like Live Activity's `Text(timerInterval:)`:
 * "7:42" under an hour, "1:07:42" above it, clamped at 0:00.
 */
export function fmtCountdown(msRemaining: number): string {
  const total = Math.max(0, Math.ceil(msRemaining / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

export function startOfDay(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}
