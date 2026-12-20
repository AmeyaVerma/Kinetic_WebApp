import { useEffect, useSyncExternalStore } from 'react'
import { useAuthStore } from '../store/useAuthStore'

/** How long a signed-in session may sit untouched before it is ended. */
export const IDLE_LIMIT_MINUTES = 480 // 8 hours idle (spec A1)

/**
 * Motion 72 (RKS): a warning when 30, then 15, minutes are left before the idle sign-out. The hook below sets this
 * bucket on its 30-second check; a click, key, touch or scroll clears it at once (a mouse move resets the timer too,
 * and the next check clears it, so the button stays pressable while the mouse moves to it).
 */
export type IdleWarnBucket = 30 | 15 | null
let warnBucket: IdleWarnBucket = null
const warnListeners = new Set<() => void>()
function setWarn(b: IdleWarnBucket) {
  if (b === warnBucket) return
  warnBucket = b
  warnListeners.forEach((f) => f())
}
const subscribeWarn = (f: () => void) => { warnListeners.add(f); return () => { warnListeners.delete(f) } }
/** 30 or 15 while that many minutes (or fewer) are left before the idle sign-out, else null. */
export function useIdleWarning(): IdleWarnBucket {
  return useSyncExternalStore(subscribeWarn, () => warnBucket, () => null)
}
let stayHook: (() => void) | null = null
/** "Stay signed in": counts as activity now and hides the warning. */
export function staySignedIn() {
  stayHook?.()
  setWarn(null)
}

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

    const touch = (e?: Event) => {
      if (e && e.type !== 'mousemove') setWarn(null)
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
    stayHook = () => { lastWrite = 0; touch() }
    for (const e of EVENTS) window.addEventListener(e, touch, { passive: true })

    const timer = window.setInterval(() => {
      const left = limit - (Date.now() - readLast())
      setWarn(left > 0 && left <= 15 * 60_000 ? 15 : left > 0 && left <= 30 * 60_000 ? 30 : null)
      if (Date.now() - readLast() > limit) {
        useAuthStore.setState({ authError: `You were signed out after ${IDLE_LIMIT_MINUTES} minutes of inactivity.` })
        void useAuthStore.getState().signOut()
      }
    }, 30_000)

    return () => {
      for (const e of EVENTS) window.removeEventListener(e, touch)
      window.clearInterval(timer)
      stayHook = null
      setWarn(null)
    }
  }, [signedIn])
}
