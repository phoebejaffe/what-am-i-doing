import { useEffect } from 'react'

type Props = {
  showMaybe: boolean
  onToggleMaybe: (v: boolean) => void
  onClose: () => void
}

export function Settings({ showMaybe, onToggleMaybe, onClose }: Props) {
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
        <button className="primary" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  )
}
