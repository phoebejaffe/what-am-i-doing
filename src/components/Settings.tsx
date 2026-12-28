import { useEffect } from 'react'

type Props = {
  showMaybe: boolean
  onToggleMaybe: (v: boolean) => void
  showEndTimes: boolean
  onToggleEndTimes: (v: boolean) => void
  pastCount: number
  futureCount: number
  onPastCount: (v: number) => void
  onFutureCount: (v: number) => void
  onClose: () => void
}

export function Settings({
  showMaybe,
  onToggleMaybe,
  showEndTimes,
  onToggleEndTimes,
  pastCount,
  futureCount,
  onPastCount,
  onFutureCount,
  onClose,
}: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-label="Settings"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="modal-title">Settings</h2>
        <label className="cal-row">
          <input
            type="checkbox"
            checked={showMaybe}
            onChange={(e) => onToggleMaybe(e.target.checked)}
          />
          <span className="cal-name">Include events with &ldquo;Maybe&rdquo; RSVP</span>
        </label>
        <label className="cal-row">
          <input
            type="checkbox"
            checked={showEndTimes}
            onChange={(e) => onToggleEndTimes(e.target.checked)}
          />
          <span className="cal-name">Show end times</span>
        </label>
        <label className="cal-row modal-count">
          <input
            type="number"
            min={0}
            max={20}
            value={pastCount}
            onChange={(e) => onPastCount(Math.max(0, Number(e.target.value) || 0))}
          />
          <span className="cal-name">past events shown</span>
        </label>
        <label className="cal-row modal-count">
          <input
            type="number"
            min={0}
            max={20}
            value={futureCount}
            onChange={(e) => onFutureCount(Math.max(0, Number(e.target.value) || 0))}
          />
          <span className="cal-name">upcoming events shown</span>
        </label>
        <button className="primary" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  )
}
