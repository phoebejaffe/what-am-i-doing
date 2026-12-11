import { useState } from 'react'
import type { CalendarInfo } from '../lib/calendar'

type Props = {
  calendars: CalendarInfo[]
  initial: string[]
  onDone: (ids: string[]) => void
}

export function CalendarPicker({ calendars, initial, onDone }: Props) {
  const [selected, setSelected] = useState<Set<string>>(new Set(initial))

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="screen">
      <h1 className="app-title">Which calendars?</h1>
      <div className="cal-list">
        {calendars.map((cal) => (
          <label className="cal-row" key={cal.id}>
            <input
              type="checkbox"
              checked={selected.has(cal.id)}
              onChange={() => toggle(cal.id)}
              style={{ accentColor: cal.color }}
            />
            <span className="cal-dot" style={{ background: cal.color }} />
            <span className="cal-name">{cal.summary}</span>
          </label>
        ))}
      </div>
      <button
        className="primary"
        disabled={selected.size === 0}
        onClick={() => onDone([...selected])}
      >
        Next
      </button>
    </div>
  )
}
