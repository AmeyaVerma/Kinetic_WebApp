/**
 * A sign-in that ended by itself (ended from another device, or refused by the server) while a page was open. The sign-in page says so, and after signing in,
 * which starts on Home as always, one line offers the page the person was on. Kept in this tab only, for the same person, for half a day.
 */
const KEY = 'kinetic.leftAt'
const KEEP_MS = 12 * 3_600_000
export const SIGNED_OUT = 'You were signed out. Sign in to go on.'

let wanted = false
/** The person pressed Log out, or the app signs them out with its own words. */
export const signingOut = () => { wanted = true; forgetPage() }
export const signedOutByItself = (): boolean => { const w = wanted; wanted = false; return !w }

export function keepPage(user: string, company: string | null, now = Date.now()) {
  const at = window.location.pathname + window.location.search
  if (/^\/(home)?\/?(\?|$)/.test(at)) return
  try { sessionStorage.setItem(KEY, JSON.stringify({ user, company, at, now })) } catch { /* private window: no offer */ }
}
export function keptPage(user: string | undefined, company: string | null, now = Date.now()): string | null {
  try {
    const k = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { user: string; company: string | null; at: string; now: number } | null
    return k && user && k.user === user && k.company === company && now - k.now < KEEP_MS && /^\/(?!\/)/.test(k.at) ? k.at : null
  } catch { return null }
}
export function forgetPage() { try { sessionStorage.removeItem(KEY) } catch { /* nothing kept */ } }
