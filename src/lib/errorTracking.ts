import type { SupabaseClient } from '@supabase/supabase-js'
import { uploadBodyProblem } from './uploadRules'

// Set by installErrorTracking; kept out of an import so supabaseClient can use trackedFetch without a cycle.
let client: SupabaseClient | null = null

/**
 * Error tracking without an outside account (REQ-035). Unhandled browser
 * errors, unhandled promise rejections and failed requests are written to the
 * client_errors table (migration 0127), which only Admins can read (Users &
 * Roles > Errors). Capped per page load and de-duplicated so a render loop
 * cannot flood the table. Nothing is sent for a signed-out visitor.
 */
const MAX_PER_PAGE = 25
let sent = 0
const seen = new Set<string>()

type Kind = 'error' | 'unhandled_rejection' | 'request_failed'

/** Optional second destination (Sentry, see sentry.ts). Set only when a Sentry DSN is configured; otherwise unused. */
export type ForwardedError =
  | { kind: 'render'; error: Error; where: string }
  | { kind: 'request_failed'; message: string; status?: number }
let forwarder: ((e: ForwardedError) => void) | null = null
export function setErrorForwarder(f: (e: ForwardedError) => void) {
  forwarder = f
}
function forward(e: ForwardedError) {
  try {
    forwarder?.(e)
  } catch {
    /* the second destination must never break the app */
  }
}

async function report(kind: Kind, message: string, detail?: string, status?: number) {
  const key = `${kind}|${message}|${status ?? ''}`
  if (sent >= MAX_PER_PAGE || seen.has(key)) return
  seen.add(key)
  if (!client) return
  const { data } = await client.auth.getSession()
  if (!data.session) return
  sent += 1
  await client
    .from('client_errors')
    .insert({
      kind,
      message: message.slice(0, 500),
      detail: detail?.slice(0, 4000) ?? null,
      url: window.location.pathname,
      status: status ?? null,
    })
    .then(() => undefined)
}

/** An error caught by an error boundary (a screen or tab that failed to draw). Recorded like any other browser error. */
export function reportRenderError(error: Error, where: string) {
  void report('error', `${where}: ${error.message || 'render error'}`, error.stack)
  forward({ kind: 'render', error, where })
}

export function installErrorTracking(c: SupabaseClient) {
  client = c
  window.addEventListener('error', (e) => {
    void report('error', e.message || 'Script error', e.error?.stack)
  })
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason as { message?: string; stack?: string } | string | undefined
    const msg = typeof r === 'string' ? r : (r?.message ?? 'Unhandled promise rejection')
    void report('unhandled_rejection', msg, typeof r === 'string' ? undefined : r?.stack)
  })
}

/** fetch wrapper for the Supabase client: reports server errors and network failures. */
export const trackedFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  // File rules (10 MB; PDF, JPG, PNG, XLSX) for every storage upload (REQ-037).
  if (url.includes('/storage/v1/object/') && (init?.method === 'POST' || init?.method === 'PUT')) {
    // The Admin-only monthly-exports bucket holds CSV files; every other bucket keeps the document-type rule. The size limit applies everywhere.
    const problem = uploadBodyProblem(init.body, url.includes('/object/monthly-exports/'))
    if (problem) {
      return new Response(JSON.stringify({ statusCode: '413', error: 'Payload too large', message: problem }), {
        status: 413,
        headers: { 'Content-Type': 'application/json' },
      })
    }
  }
  // Never track the tracker, or the sign-in calls that run before a session exists.
  const skip = url.includes('/client_errors') || url.includes('/auth/v1/')
  try {
    const res = await fetch(input, init)
    // Every refusal or fault is recorded, not only 5xx: the HTTP 400 on vessel pages (C18) went unseen because 4xx was ignored. 401 is an expired sign-in, not a fault.
    if (!skip && res.status >= 400 && res.status !== 401) {
      const u = new URL(url)
      void report('request_failed', `${init?.method ?? 'GET'} ${u.pathname}${u.search.slice(0, 120)} → ${res.status}`, undefined, res.status)
      // No query string here: Supabase filters carry the values being searched for.
      forward({ kind: 'request_failed', message: `${init?.method ?? 'GET'} ${u.pathname} → ${res.status}`, status: res.status })
    }
    return res
  } catch (err) {
    if (!skip) {
      void report('request_failed', `${init?.method ?? 'GET'} ${new URL(url).pathname} failed: ${(err as Error).message}`)
      if ((err as Error)?.name !== 'AbortError') forward({ kind: 'request_failed', message: `${init?.method ?? 'GET'} ${new URL(url).pathname} failed: ${(err as Error).message}` })
    }
    throw err
  }
}
