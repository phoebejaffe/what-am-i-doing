import { useMemo, useState } from 'react'
import { CalendarPicker } from './components/CalendarPicker'
import { Display } from './components/Display'
import { SignIn } from './components/SignIn'
import { useCalendars, useEvents } from './hooks/useEvents'
import { useGoogleSession } from './hooks/useGoogleSession'
import { useNow } from './hooks/useNow'
import { useWakeLock } from './hooks/useWakeLock'
import { DEMO, demoCalendars, demoEvents } from './lib/demo'

const SEL_KEY = 'waid.calendars'
const NO_IDS: string[] = []

function loadSelection(): string[] | null {
  try {
    const raw = localStorage.getItem(SEL_KEY)
    if (!raw) return null
    const ids: unknown = JSON.parse(raw)
    return Array.isArray(ids)
      ? ids.filter((i): i is string => typeof i === 'string')
      : null
  } catch {
    return null
  }
}

export default function App() {
  useWakeLock()
  return DEMO ? <DemoApp /> : <RealApp />
}

function RealApp() {
  const { state, signIn, signOut, expire } = useGoogleSession()
  const token = state.status === 'in' ? state.session.accessToken : null
  const { calendars, error: calError } = useCalendars(token, expire)
  const [selectedIds, setSelectedIds] = useState<string[] | null>(loadSelection)
  const [picking, setPicking] = useState(false)
  const now = useNow(250)
  const { events, error: evError } = useEvents(
    token,
    calendars,
    selectedIds ?? NO_IDS,
    expire,
  )

  if (state.status === 'boot' || (state.status === 'in' && !calendars && !calError)) {
    return (
      <div className="screen">
        <p className="muted">Loading…</p>
      </div>
    )
  }
  if (state.status === 'out') {
    return <SignIn error={state.error ?? calError} onSignIn={signIn} />
  }
  if (calError) {
    return <SignIn error={calError} onSignIn={signIn} />
  }
  if (selectedIds === null || picking) {
    return (
      <CalendarPicker
        calendars={calendars ?? []}
        initial={
          selectedIds ?? (calendars ?? []).filter((c) => c.primary).map((c) => c.id)
        }
        onDone={(ids) => {
          localStorage.setItem(SEL_KEY, JSON.stringify(ids))
          setSelectedIds(ids)
          setPicking(false)
        }}
      />
    )
  }
  return (
    <Display
      events={events}
      now={now}
      notice={evError}
      onEditCalendars={() => setPicking(true)}
      onSignOut={signOut}
    />
  )
}

function DemoApp() {
  const calendars = useMemo(demoCalendars, [])
  const [seed] = useState(() => Date.now())
  const events = useMemo(() => demoEvents(seed), [seed])
  const [selectedIds, setSelectedIds] = useState<string[] | null>(null)
  const now = useNow(250)

  if (selectedIds === null) {
    return (
      <CalendarPicker
        calendars={calendars}
        initial={calendars.map((c) => c.id)}
        onDone={setSelectedIds}
      />
    )
  }
  return (
    <Display
      events={events.filter((e) => selectedIds.includes(e.calendarId))}
      now={now}
      onEditCalendars={() => setSelectedIds(null)}
      onSignOut={() => setSelectedIds(null)}
    />
  )
}
