/**
 * A time limit on every database and sign-in request (Siddharth, 22 Dec 2026: "sudarshan sir has trouble loading the website always, always
 * takes 6-7 tries"). A request on a connection that has gone quiet never ends by itself in the browser, so the start-up screen (session,
 * profile, companies) waited for ever and only a reload helped. Now:
 *  - a read (GET, HEAD) or a sign-in call (/auth/v1/) that has not answered in 15 seconds is cut off and sent once more;
 *  - a save or a database function is cut off after 20 seconds (60 when it carries more than 200 KB), a server function (mail, Zoho, reports) after 60, and
 *    fails with a clear error instead of hanging. It is never sent again, so nothing is saved twice. The database stops a query after 8 seconds anyway, so a
 *    healthy call is never cut.
 *  - kr/025: the limit covers the whole answer, not only its first bytes, and the bar at the top says what happened (connectionNote.ts).
 *  - file uploads and downloads (/storage/v1/) keep no limit: a large file on a slow line may take longer.
 */
export const READ_MS = 15_000
export const WRITE_MS = 20_000
export const SLOW_MS = 60_000
const BIG = 200_000

export class RequestTimeout extends Error {
  where: string
  constructor(what: string, ms: number, read = false) {
    super(read ? 'This is taking too long. Retry.' : 'This is taking too long. Look whether it was saved before you try again.')
    this.where = `${what}, ${Math.round(ms / 1000)} s`
    this.name = 'RequestTimeout'
  }
}

/** One try through `base`, cut off after `ms`. A cut made by the caller's own signal stays the caller's abort. */
function once(base: typeof fetch, input: RequestInfo | URL, init: RequestInit | undefined, ms: number, what: string, read: boolean, whole: boolean): Promise<Response> {
  const ctl = new AbortController()
  const outer = init?.signal
  if (outer) {
    if (outer.aborted) ctl.abort(outer.reason)
    else outer.addEventListener('abort', () => ctl.abort(outer.reason), { once: true })
  }
  let timedOut = false
  const t = setTimeout(() => { timedOut = true; ctl.abort() }, ms)
  return base(input, { ...init, signal: ctl.signal }).then(async (r) => {
    if (!whole || !r.body || [204, 205, 304].includes(r.status)) return r // an answer without content (most saves) may not be given a body, not even an empty one
    const body = await r.arrayBuffer() // the whole answer within the limit: a line that goes quiet halfway no longer hangs the screen
    return new Response(body, { status: r.status, statusText: r.statusText, headers: r.headers })
  }).then(
    (r) => { clearTimeout(t); return r },
    (e: unknown) => { clearTimeout(t); throw timedOut ? new RequestTimeout(what, ms, read) : e },
  )
}

/** `base` (the app's tracked fetch) with the limits above. */
export function withTimeout(base: typeof fetch, ms: { read: number; write: number; slow?: number } = { read: READ_MS, write: WRITE_MS, slow: SLOW_MS }, gaveUp?: (url: string, method: string, read: boolean) => void): typeof fetch {
  return ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.includes('/storage/v1/')) return base(input, init)
    const method = (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase()
    const again = method === 'GET' || method === 'HEAD' || url.includes('/auth/v1/')
    let path = url
    try { path = new URL(url).pathname } catch { /* keep the url */ }
    const what = `${method} ${path}`
    const fn = url.includes('/functions/v1/')
    const limit = again ? ms.read : fn || (typeof init?.body === 'string' && init.body.length > BIG) ? ms.slow ?? ms.write : ms.write
    const go = () => once(base, input, init, limit, what, again, !fn)
    return go().catch((e: unknown) => {
      if (again && e instanceof RequestTimeout && !init?.signal?.aborted) return go()
      throw e
    }).catch((e: unknown) => { if (e instanceof RequestTimeout) gaveUp?.(url, method, again); throw e })
  }) as typeof fetch
}
