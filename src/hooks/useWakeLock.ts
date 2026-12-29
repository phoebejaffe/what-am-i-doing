import { useEffect } from 'react'

/**
 * Keeps the screen awake while the page is visible, using the Screen Wake
 * Lock API. The lock is released automatically when the tab is hidden, so
 * it is re-acquired whenever the page becomes visible again. No-op where
 * the API is unsupported (it requires a secure context).
 */
export function useWakeLock(): void {
  useEffect(() => {
    if (!('wakeLock' in navigator)) return

    let sentinel: WakeLockSentinel | null = null
    let released = false

    const acquire = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        sentinel = await navigator.wakeLock.request('screen')
        if (released) {
          void sentinel.release()
          sentinel = null
          return
        }
        sentinel.addEventListener('release', () => {
          sentinel = null
        })
      } catch {
        // Request denied (e.g. low battery); nothing sensible to retry here.
      }
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !sentinel) void acquire()
    }

    void acquire()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      released = true
      document.removeEventListener('visibilitychange', onVisibility)
      void sentinel?.release()
      sentinel = null
    }
  }, [])
}
