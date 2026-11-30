import { useEffect } from 'react'
import { useAuthStore } from '../store/useAuthStore'

/** How long a signed-in session may sit untouched before it is ended. */
export const IDLE_LIMIT_MINUTES = 480 // 8 hours idle (spec A1)

const EVENTS = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'click'] as const

/**
 * Signs the person out after a stretch with no activity (spec v2: session
 * timeout), for staff and portal accounts alike.
 *
 * "Activity" is any mouse, key, touch or scroll event in this tab. The last
 * time is also kept in localStorage so a second tab that is being used keeps
 * the whole browser alive, and a tab left open overnight is ended as soon as
 * it is looked at again. This is a convenience safeguard on a shared computer;
 * the real session lifetime is the token expiry configured in Supabase.
 */
export function useIdleSignOut() {
  const signedIn = useAuthStore((s) => !!s.session)

  useEffect(() => {
    if (!signedIn) return
    const KEY = 'kinetic.lastActive'
    const limit = IDLE_LIMIT_MINUTES * 60_000
    let lastWrite = 0

    const touch = () => {
      const now = Date.now()
      // Writing storage on every mouse move would be wasteful.
      if (now - lastWrite < 5_000) return
      lastWrite = now
      try {
        localStorage.setItem(KEY, String(now))
      } catch {
        /* storage unavailable: the in-memory timer below still runs */
      }
    }

    const readLast = () => {
      try {
        return Number(localStorage.getItem(KEY)) || lastWrite
      } catch {
        return lastWrite
      }
    }

    touch()
    for (const e of EVENTS) window.addEventListener(e, touch, { passive: true })

    const timer = window.setInterval(() => {
      if (Date.now() - readLast() > limit) {
        useAuthStore.setState({ authError: `You were signed out after ${IDLE_LIMIT_MINUTES} minutes of inactivity.` })
        void useAuthStore.getState().signOut()
      }
    }, 30_000)

    return () => {
      for (const e of EVENTS) window.removeEventListener(e, touch)
      window.clearInterval(timer)
    }
  }, [signedIn])
}
