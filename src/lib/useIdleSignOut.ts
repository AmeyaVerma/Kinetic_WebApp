import { useEffect, useSyncExternalStore } from 'react'
import { useAuthStore } from '../store/useAuthStore'
import { checkSignInLimit, forgetLimit } from './signInLimit'
import { NO_LIMIT, shouldAsk, warnFor, type SignInLimit } from './signInLimitRules'

/** How long a customer's or agent's sign-in may sit untouched before it is ended. Staff and Admins have fixed days instead (below). */
export const IDLE_LIMIT_MINUTES = 480 // 8 hours idle (spec A1)

/**
 * Motion 72 (RKS): a warning when 30, then 15, minutes are left before the idle sign-out. The hook below sets this
 * bucket on its 30-second check; a click, key, touch or scroll clears it at once (a mouse move resets the timer too,
 * and the next check clears it, so the button stays pressable while the mouse moves to it).
 * For staff and Admins it counts down to the end of their 15 or 30 days: using the app does not move that, so only its button hides it.
 */
export type SignOutWarning = { mins: 30 | 15; days: number | null } | null
let warn: SignOutWarning = null
let hidden: number | null = null // the end-of-days warning the person has closed (30 or 15)
const warnListeners = new Set<() => void>()
function setWarn(mins: 30 | 15 | null, days: number | null = null) {
  if (days !== null && mins === hidden) mins = null
  if (mins === (warn?.mins ?? null) && (mins === null || days === warn?.days)) return
  warn = mins === null ? null : { mins, days }
  warnListeners.forEach((f) => f())
}
const subscribeWarn = (f: () => void) => { warnListeners.add(f); return () => { warnListeners.delete(f) } }
/** The warning to show: 30 or 15 minutes (or fewer) left; `days` says it is the end of the 15 or 30 days, not idleness. Else null. */
export function useIdleWarning(): SignOutWarning {
  return useSyncExternalStore(subscribeWarn, () => warn, () => null)
}
let stayHook: (() => void) | null = null
/** The warning's button. "Stay signed in": counts as activity now. At the end of the days: it only closes the warning. */
export function staySignedIn() {
  if (warn?.days) hidden = warn.mins
  stayHook?.()
  setWarn(null)
}

const EVENTS = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'click'] as const

/**
 * Signs people out.
 *
 * Staff and Admins (Siddharth, 22 Dec: "staff should be signed out after 15 days, admins after 30 days thats it"): 15 or 30 days after they typed
 * their password, however much or little the app is used. The server says how long is left and ends the session itself (SQL 2680).
 *
 * Customers and agents, and everyone while the server has not answered: after 8 hours with no activity, as below.
 *
 * "Activity" is any mouse, key, touch or scroll event in this tab. The last
 * time is also kept in localStorage so a second tab that is being used keeps
 * the whole browser alive, and a tab left open overnight is ended as soon as
 * it is looked at again. This is a convenience safeguard on a shared computer;
 * the real session lifetime is the token expiry configured in Supabase.
 */
export function useIdleSignOut() {
  const signedIn = useAuthStore((s) => !!s.session)
  const who = useAuthStore((s) => s.session?.user?.id)

  useEffect(() => {
    if (!signedIn) return
    const KEY = 'kinetic.lastActive'
    const limit = IDLE_LIMIT_MINUTES * 60_000
    let lastWrite = 0
    let live = true
    let rule: SignInLimit = NO_LIMIT
    let answered = false
    let failures = 0
    let askedAt = 0
    let asking = false
    hidden = null
    forgetLimit()
    const signOutWith = (authError: string) => {
      useAuthStore.setState({ authError })
      void useAuthStore.getState().signOut()
    }
    /** The server's rule, when there is one. True when it speaks for this person, so the idle rule below does not. */
    const byDays = (): boolean => {
      if (rule.gone) { signOutWith('You were signed out. Please sign in again.'); return true }
      if (rule.endsAt === null) return false
      const left = rule.endsAt - Date.now()
      if (left <= 0) signOutWith(`You were signed out because your ${rule.days} days were up. Please sign in again.`)
      setWarn(warnFor(left), rule.days)
      return true
    }
    const ask = () => {
      if (asking) return
      asking = true
      askedAt = Date.now()
      void checkSignInLimit().then((r) => {
        asking = false
        if (!live) return
        if (!r) { failures++; return } // the last answer stands until the server can be asked
        rule = r; answered = true; failures = 0
        byDays()
      })
    }

    const touch = (e?: Event) => {
      if (e && e.type !== 'mousemove' && rule.endsAt === null) setWarn(null)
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
    ask()
    stayHook = () => { lastWrite = 0; touch() }
    for (const e of EVENTS) window.addEventListener(e, touch, { passive: true })

    const timer = window.setInterval(() => {
      if (shouldAsk(rule, answered, failures, Date.now() - askedAt)) ask()
      if (byDays()) return
      const left = limit - (Date.now() - readLast())
      setWarn(warnFor(left))
      if (Date.now() - readLast() > limit) {
        signOutWith(`You were signed out after ${IDLE_LIMIT_MINUTES} minutes of inactivity.`)
      }
    }, 30_000)

    return () => {
      live = false
      for (const e of EVENTS) window.removeEventListener(e, touch)
      window.clearInterval(timer)
      stayHook = null
      setWarn(null)
    }
  }, [signedIn, who])
}
