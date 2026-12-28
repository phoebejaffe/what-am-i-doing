// Time formatting helpers matching the Live Activity's conventions.

/** "11:35a" — 12-hour clock time with a compact meridiem. */
export function fmtTime(ms: number): string {
  const d = new Date(ms)
  const h = d.getHours()
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}${h < 12 ? 'a' : 'p'}`
}

/** "11a" — bare hour + meridiem for the timeline's boundary labels. */
export function fmtHour(ms: number): string {
  const h = new Date(ms).getHours()
  return `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`
}

/** "9:00 – 10:00 AM" range label for an agenda row. */
export function fmtRange(start: number, end: number): string {
  return `${fmtTime(start)} – ${fmtTime(end)}`
}

/** Compact event duration: "5m", "30m", "1h", or "1h 30m". */
export function fmtDuration(start: number, end: number): string {
  const total = Math.max(0, Math.round((end - start) / 60_000))
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h && m) return `${h}h ${m}m`
  if (h) return `${h}h`
  return `${m}m`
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
