/**
 * A time limit on every database and sign-in request (Siddharth, 22 Dec 2026: "sudarshan sir has trouble loading the website always, always
 * takes 6-7 tries"). A request on a connection that has gone quiet never ends by itself in the browser, so the start-up screen (session,
 * profile, companies) waited for ever and only a reload helped. Now:
 *  - a read (GET, HEAD) or a sign-in call (/auth/v1/) that has not answered in 15 seconds is cut off and sent once more;
 *  - any other call (a save, a function) is cut off after 60 seconds and fails with a clear error instead of hanging. It is never sent
 *    again, so nothing is saved twice. The database stops a query after 8 seconds anyway, so a healthy call is never cut.
 *  - file uploads and downloads (/storage/v1/) keep no limit: a large file on a slow line may take longer.
 */
export const READ_MS = 15_000
export const WRITE_MS = 60_000

export class RequestTimeout extends Error {
  constructor(what: string, ms: number) {
    super(`No answer from the server in ${Math.round(ms / 1000)} seconds (${what}). Check the connection and try again.`)
    this.name = 'RequestTimeout'
  }
}

/** One try through `base`, cut off after `ms`. A cut made by the caller's own signal stays the caller's abort. */
function once(base: typeof fetch, input: RequestInfo | URL, init: RequestInit | undefined, ms: number, what: string): Promise<Response> {
  const ctl = new AbortController()
  const outer = init?.signal
  if (outer) {
    if (outer.aborted) ctl.abort(outer.reason)
    else outer.addEventListener('abort', () => ctl.abort(outer.reason), { once: true })
  }
  let timedOut = false
  const t = setTimeout(() => { timedOut = true; ctl.abort() }, ms)
  return base(input, { ...init, signal: ctl.signal }).then(
    (r) => { clearTimeout(t); return r },
    (e: unknown) => { clearTimeout(t); throw timedOut ? new RequestTimeout(what, ms) : e },
  )
}

/** `base` (the app's tracked fetch) with the limits above. */
export function withTimeout(base: typeof fetch, ms: { read: number; write: number } = { read: READ_MS, write: WRITE_MS }): typeof fetch {
  return ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.includes('/storage/v1/')) return base(input, init)
    const method = (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase()
    const again = method === 'GET' || method === 'HEAD' || url.includes('/auth/v1/')
    let path = url
    try { path = new URL(url).pathname } catch { /* keep the url */ }
    const what = `${method} ${path}`
    const limit = again ? ms.read : ms.write
    return once(base, input, init, limit, what).catch((e: unknown) => {
      if (again && e instanceof RequestTimeout && !init?.signal?.aborted) return once(base, input, init, limit, what)
      throw e
    })
  }) as typeof fetch
}
