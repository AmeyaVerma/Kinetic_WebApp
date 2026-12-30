import type { SupabaseClient } from '@supabase/supabase-js'
import { fakeBodyProblem, isCfsEdiUpload, isLedgerUpload, uploadBodyProblem } from './uploadRules'
import { isChunkError } from './appVersion'
import { isActionCall } from './actionCalls'
import { isAskingUnsaved, writeEnded, writeStarted } from './busyPage'
import { actionLost } from './connectionNote'
import { reasonOf, refusedKey } from './refusal'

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

type Kind = 'error' | 'unhandled_rejection' | 'request_failed' | 'refused'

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

/**
 * F197: a step the ERP refused by one of its rules ("No invoice has been issued for this booking yet"). It is no fault, so it rings no bell, but the
 * message the person saw is kept, each time (at most 40 per page load), so an Admin can see what keeps coming back. Before SQL 3412 the database turns
 * the row away and nothing else happens.
 */
let refusals = 0
async function reportRefusal(url: string, method: string, res: Response) {
  if (refusals >= 40 || !client || !isActionCall(url, method)) return
  refusals += 1
  const detail = await reasonOf(res)
  const { data } = await client.auth.getSession()
  if (!data.session || !detail) return
  await client.from('client_errors').insert({ kind: 'refused', message: refusedKey(url, method), detail, url: window.location.pathname, status: res.status }).then(() => undefined)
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

/**
 * The database reads "the active company" from one saved value per login (profiles.active_tenant_id), shared by
 * every tab and device. When another device switches company, this screen's next call runs as that company and a
 * Kinetic-only function refuses it (403, code 42501). The auth store registers a realigner that puts the saved value
 * back to this screen's company and says whether it had to.
 */
let realigner: (() => Promise<boolean>) | null = null
export function setCompanyRealigner(f: () => Promise<boolean>) {
  realigner = f
}

/**
 * While this tab puts the saved company back (it was shown again after another tab switched company), database, file
 * and function calls wait for that to finish, at most 5 seconds. The profile read and write that does it is not held.
 */
let held: Promise<unknown> | null = null
export function holdDataCalls(p: Promise<unknown>) {
  const mine: Promise<unknown> = Promise.race([p, new Promise((r) => setTimeout(r, 5000))]).finally(() => { if (held === mine) held = null })
  held = mine
}

// Set once the page starts to unload (a reload or a company switch): requests cut off then are not page errors.
let leaving = false

/** A deliberate refusal from one of our own functions (insufficient_privilege). The page shows its own message. */
async function isAccessRefusal(res: Response): Promise<boolean> {
  if (res.status !== 403) return false
  try {
    const body = (await res.clone().json()) as { code?: string } | null
    return body?.code === '42501'
  } catch {
    return false
  }
}

/** A rule refusal from one of our own database functions, or from a rule on a table while saving to it (raise exception, HTTP 400, code P0001 / 23514 / 23001), e.g. "This date is earlier than ...". The page shows the message; it is not a fault, so it is not recorded. */
async function isRuleRefusal(res: Response, url: string, method: string): Promise<boolean> {
  const rpc = url.includes('/rest/v1/rpc/')
  if (res.status !== 400 || !(rpc || isActionCall(url, method))) return false
  try {
    const body = (await res.clone().json()) as { code?: string; message?: string } | null
    // the database's own words for a wrong value are a fault, not a message of ours
    if (!rpc && /violates .*constraint/i.test(body?.message ?? '')) return false
    return body?.code === 'P0001' || body?.code === '23514' || body?.code === '23001'
  } catch {
    return false
  }
}

export function installErrorTracking(c: SupabaseClient) {
  client = c
  window.addEventListener('pagehide', () => { leaving = true })
  window.addEventListener('beforeunload', () => { if (isAskingUnsaved()) return; leaving = true; setTimeout(() => { leaving = false }, 10_000) }) // still here after 10 seconds: the person chose to stay
  window.addEventListener('error', (e) => {
    void report('error', e.message || 'Script error', e.error?.stack)
  })
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason as { message?: string; stack?: string } | string | undefined
    const msg = typeof r === 'string' ? r : (r?.message ?? 'Unhandled promise rejection')
    if (isChunkError(msg)) return // a screen's file replaced by a new version: appVersion.tsx looks after it, and it is no fault
    void report('unhandled_rejection', msg, typeof r === 'string' ? undefined : r?.stack)
  })
}

/** fetch wrapper for the Supabase client: reports server errors and network failures. */
export const trackedFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const method = init?.method ?? 'GET'
  // a change on its way: the page does not refresh itself meanwhile (F198)
  const writing = !/^(GET|HEAD)$/i.test(method) && !url.includes('/client_errors')
  if (writing) writeStarted()
  try { return await tracked(input, init, url, method) } finally { if (writing) writeEnded() }
}

async function tracked(input: RequestInfo | URL, init: RequestInit | undefined, url: string, method: string): Promise<Response> {
  // File rules (10 MB; PDF, JPG, PNG, XLSX) for every storage upload (REQ-037).
  if (url.includes('/storage/v1/object/') && (init?.method === 'POST' || init?.method === 'PUT')) {
    // The Admin-only monthly-exports bucket holds CSV files; every other bucket keeps the document-type rule. The size limit applies everywhere.
    const any = url.includes('/object/monthly-exports/') || isCfsEdiUpload(url) || isLedgerUpload(url)
    const problem = uploadBodyProblem(init.body, any) ?? (any ? null : await fakeBodyProblem(init.body).catch(() => null))
    if (problem) {
      return new Response(JSON.stringify({ statusCode: '413', error: 'Payload too large', message: problem }), {
        status: 413,
        headers: { 'Content-Type': 'application/json' },
      })
    }
  }
  // Never track the tracker, or the sign-in calls that run before a session exists.
  const skip = url.includes('/client_errors') || url.includes('/auth/v1/')
  if (held && !skip && !url.includes('/rest/v1/profiles') && /\/(rest|storage|functions)\/v1\//.test(url)) await held
  // our own server functions (Zoho, GSTIN, mail) go by the company saved last, so it is put back to this window's company first (kr/072)
  if (realigner && url.includes('/functions/v1/')) await realigner().catch(() => false)
  const offline = navigator.onLine === false
  try {
    let res = await fetch(input, init)
    // Refused because another tab or device moved the saved company: put it back and try once more. Only when the
    // saved value really was wrong, so a real refusal is never retried in a loop. Only for calls whose body can be sent
    // again (PostgREST sends JSON text).
    if (!skip && url.includes('/rest/v1/') && !url.includes('/rest/v1/profiles') && realigner
        && (init?.body == null || typeof init.body === 'string') && (await isAccessRefusal(res))) {
      if (await realigner()) res = await fetch(input, init)
    }
    // An access refusal (403, 42501) is shown on the page itself ("You do not have access to ..."); it is not a fault,
    // so it is not recorded and does not pop up for Admins as a page error.
    if (await isAccessRefusal(res) || await isRuleRefusal(res, url, method)) {
      if (!skip) void reportRefusal(url, method, res.clone()).catch(() => undefined)
      return res
    }
    // Sweep item 11: the Zoho function answers 503 when Zoho is not connected for the company. The screen shows that note itself;
    // it is not a fault, so it is not recorded (it used to pop up for Admins as "Page error ... zoho-invoice -> 503").
    if (res.status === 503 && url.includes('/functions/v1/zoho-invoice')) return res
    // Every refusal or fault is recorded, not only 5xx: the HTTP 400 on vessel pages (C18) went unseen because 4xx was ignored. 401 is an expired sign-in, not a fault.
    if (!skip && res.status >= 400 && res.status !== 401) {
      const u = new URL(url)
      // F197: with the reason the server gave
      void reasonOf(res.clone()).then((why) => report('request_failed', `${method} ${u.pathname}${u.search.slice(0, 120)} → ${res.status}`, why ?? undefined, res.status)).catch(() => undefined)
      // No query string here: Supabase filters carry the values being searched for.
      forward({ kind: 'request_failed', message: `${init?.method ?? 'GET'} ${u.pathname} → ${res.status}`, status: res.status })
    }
    return res
  } catch (err) {
    // A request cut off because the page is reloading (company switch, new version) is not a page error.
    if (!skip && !leaving) {
      // F201: something the person did did not get through: the bar at the top says so. Never sent again by itself. A request the page itself stopped is no loss.
      if ((err as Error)?.name !== 'AbortError' && isActionCall(url, method)) actionLost(offline || navigator.onLine === false)
      void report('request_failed', `${init?.method ?? 'GET'} ${new URL(url).pathname} failed: ${(err as Error).message}`)
      if ((err as Error)?.name !== 'AbortError') forward({ kind: 'request_failed', message: `${init?.method ?? 'GET'} ${new URL(url).pathname} failed: ${(err as Error).message}` })
    }
    throw err
  }
}
