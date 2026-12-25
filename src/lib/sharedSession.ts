/**
 * S1 (plan 18 Dec, company addresses): one sign-in for every *.shippingdesk.in address.
 *
 * localStorage belongs to one address, so a person moving from www.shippingdesk.in to rks.shippingdesk.in would be
 * asked to sign in again. With the switch VITE_SHARED_SESSION=1, and only on shippingdesk.in addresses, the Supabase
 * session is kept in cookies on the parent domain `.shippingdesk.in` instead. Every address reads the same cookies:
 * signing in on one signs in on all, and signing out on one (Supabase removes the item) signs out of all.
 *
 * A session is a few KB of JSON and one cookie holds about 4 KB, so the value is split into numbered chunks
 * (`<key>.0`, `<key>.1`, ...). localhost, *.vercel.app and every other address keep localStorage exactly as before.
 */

type Env = Record<string, string | undefined>
const env = (): Env => ((import.meta as unknown as { env?: Env }).env ?? {})

export const SHARED_COOKIE_DOMAIN = '.shippingdesk.in'
/** Raw characters per cookie chunk. Encoded, a chunk stays well under the 4 KB cookie limit (JSON is mostly plain ASCII). */
const CHUNK = 1200
/** Cookies cannot live longer than 400 days in Chrome; the refresh token decides the real length of a sign-in. */
const MAX_AGE = 60 * 60 * 24 * 400

/** Local screenshots only (npm run dev): rks.shippingdesk.localhost stands in for rks.shippingdesk.in. Never true in a build. */
export const devShippingdeskHost = (h: string): boolean => Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV) && (h === 'shippingdesk.localhost' || h.endsWith('.shippingdesk.localhost'))

export function isShippingdeskHost(host: string): boolean {
  const h = host.toLowerCase()
  return h === 'shippingdesk.in' || h.endsWith('.shippingdesk.in') || devShippingdeskHost(h)
}

/** The switch, and only on shippingdesk.in addresses. */
export function sharedSessionOn(host: string = typeof window === 'undefined' ? '' : window.location.hostname, e: Env = env()): boolean {
  return e.VITE_SHARED_SESSION === '1' && isShippingdeskHost(host)
}

// ---------------------------------------------------------------------------------------------------------------------
// Chunk rules (pure, so tests can run them without a browser)
// ---------------------------------------------------------------------------------------------------------------------
export function splitChunks(value: string, size: number = CHUNK): string[] {
  const out: string[] = []
  for (let i = 0; i < value.length; i += size) out.push(value.slice(i, i + size))
  return out.length ? out : ['']
}

/** Joins `<key>.0`, `<key>.1`, ... from a cookie map until the first missing chunk. Null when there is no chunk 0. */
export function joinChunks(jar: Record<string, string>, key: string): string | null {
  if (!(`${key}.0` in jar)) return null
  let s = ''
  for (let i = 0; `${key}.${i}` in jar; i++) s += jar[`${key}.${i}`]
  return s
}

export function parseCookies(header: string): Record<string, string> {
  const jar: Record<string, string> = {}
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    const name = part.slice(0, i).trim()
    if (!name) continue
    try { jar[name] = decodeURIComponent(part.slice(i + 1).trim()) } catch { /* a cookie we did not write */ }
  }
  return jar
}

// ---------------------------------------------------------------------------------------------------------------------
// The storage Supabase uses (getItem / setItem / removeItem)
// ---------------------------------------------------------------------------------------------------------------------
function writeCookie(name: string, value: string, maxAge: number) {
  document.cookie = `${name}=${encodeURIComponent(value)}; Domain=${SHARED_COOKIE_DOMAIN}; Path=/; Max-Age=${maxAge}; SameSite=Lax; Secure`
}

function chunkNames(key: string): string[] {
  const jar = parseCookies(document.cookie)
  return Object.keys(jar).filter((n) => n.startsWith(`${key}.`) && /^\d+$/.test(n.slice(key.length + 1)))
}

export const cookieStorage = {
  getItem(key: string): string | null {
    return joinChunks(parseCookies(document.cookie), key)
  },
  setItem(key: string, value: string): void {
    const parts = splitChunks(value)
    parts.forEach((p, i) => writeCookie(`${key}.${i}`, p, MAX_AGE))
    // A shorter value than last time: remove the chunks it no longer uses.
    for (const n of chunkNames(key)) if (Number(n.slice(key.length + 1)) >= parts.length) writeCookie(n, '', 0)
  },
  removeItem(key: string): void {
    for (const n of chunkNames(key)) writeCookie(n, '', 0)
  },
}

/**
 * First load after the switch: a person already signed in on this address has the session in localStorage. Move it
 * into the cookie (unless the cookie already holds one, which is newer: it came from another address) so nobody is
 * signed out, then drop the local copy so the two can never disagree.
 */
export function moveLocalSessionToCookie(storageKey: string): void {
  try {
    const local = localStorage.getItem(storageKey)
    if (local == null) return
    if (cookieStorage.getItem(storageKey) == null) cookieStorage.setItem(storageKey, local)
    // Keep the local copy if the cookie could not be written (blocked cookies): the person stays signed in here.
    if (cookieStorage.getItem(storageKey) != null) localStorage.removeItem(storageKey)
  } catch {
    /* storage blocked: Supabase simply starts signed out on this address */
  }
}
