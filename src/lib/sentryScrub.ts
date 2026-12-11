/**
 * Privacy filters for Sentry (see sentry.ts and docs/SENTRY_SETUP.md). Pure functions, no imports at run time,
 * so tests/sentry/scrub.test.mjs can run them under plain node.
 */
import type { Breadcrumb, BrowserOptions, ErrorEvent } from '@sentry/react'

type StreamedSpanJSON = Parameters<NonNullable<BrowserOptions['beforeSendSpan']>>[0]

const URL_RE = /https?:\/\/[^\s"'<>)\]]+/g
const REL_PATH_RE = /(^|[\s"'(])(\/[^\s"'<>)\]]*)/g
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
/** Booking / invoice numbers, phones, account numbers: any word holding 6+ digits in a row. */
const LONG_NUMBER_RE = /\b[A-Z/-]*\d{6,}[A-Z0-9/-]*\b/gi
/** Document references such as RKS/DOR/2026-27/0001, CN2627-0001, PF2627-0012. */
const DOC_REF_RE = /\b[A-Z]{2,6}(?:\/[A-Z]{2,6})*\/\d{4}-\d{2}\/\d+\b|\b[A-Z]{2,6}\d{4}-\d{3,}\b/g
/** Phone numbers written with spaces or dashes, e.g. +91 98765 43210. */
const PHONE_RE = /\+?\d[\d\s-]{8,}\d/g
/** Keys whose values are personal or secret (also camelCase, e.g. consigneeName, partyEmail): dropped wherever they appear. */
const PERSONAL_KEY_RE =
  /(e-?mail|phone|mobile|name|passw(or)?d|pwd|token|secret|api_?key|address|gstin|cookies?|authorization|body)$|(^|[._-])(pan|iec|query|query_string)$/i

/** "/freight/3f2c…/docs?x=1" → "/freight/:id/docs". Keeps "v1"-style version segments. */
export function scrubPath(path: string): string {
  const clean = path.split(/[?#]/)[0]
  return clean
    .split('/')
    .map((seg) => (seg === '' || /^v\d{1,2}$/.test(seg) ? seg : /\d/.test(seg) || seg.length > 32 || seg.includes('%') || seg.includes('@') ? ':id' : seg))
    .join('/')
}

export function scrubUrl(raw: string): string {
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost'
    const u = new URL(raw, base)
    const path = scrubPath(u.pathname)
    return /^https?:\/\//i.test(raw) ? `${u.origin}${path}` : path
  } catch {
    return scrubText(raw)
  }
}

export function scrubText(s: string): string {
  if (!s) return s
  return s
    .replace(URL_RE, (u) => scrubUrl(u))
    .replace(REL_PATH_RE, (_m, pre: string, p: string) => pre + scrubPath(p))
    .replace(EMAIL_RE, '[email]')
    .replace(DOC_REF_RE, '[ref]')
    .replace(LONG_NUMBER_RE, '[number]')
    .replace(PHONE_RE, '[number]')
}

/** Walks a plain object, drops personal keys and scrubs every string. Depth-limited. */
export function scrubDeep(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return scrubText(value)
  if (!value || typeof value !== 'object' || depth > 6) return value
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (PERSONAL_KEY_RE.test(k)) continue
    out[k] = k === 'url' || k === 'from' || k === 'to' ? (typeof v === 'string' ? scrubUrl(v) : v) : scrubDeep(v, depth + 1)
  }
  return out
}

export function scrubBreadcrumb(b: Breadcrumb): Breadcrumb | null {
  // console.log/info/debug lines can print whole records: drop them. Warnings and errors keep their (scrubbed) text, never their arguments.
  if (b.category === 'console') {
    if (b.level !== 'warning' && b.level !== 'error') return null
    return { ...b, message: b.message ? scrubText(b.message).slice(0, 300) : b.message, data: undefined }
  }
  return {
    ...b,
    message: b.message ? scrubText(b.message) : b.message,
    data: b.data ? (scrubDeep(b.data) as Breadcrumb['data']) : b.data,
  }
}

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    // Keep only the page (scrubbed) and the browser name, which Sentry needs to show browser and device.
    const ua = event.request.headers?.['User-Agent']
    event.request = { url: event.request.url ? scrubUrl(event.request.url) : undefined, ...(ua ? { headers: { 'User-Agent': ua } } : {}) }
  }
  event.user = event.user?.id ? { id: String(event.user.id) } : undefined
  if (event.message) event.message = scrubText(event.message)
  if (event.logentry?.message) event.logentry = { message: scrubText(event.logentry.message) }
  if (event.transaction) event.transaction = scrubText(event.transaction)
  for (const ex of event.exception?.values ?? []) {
    if (ex.value) ex.value = scrubText(ex.value)
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb).filter((b): b is Breadcrumb => b !== null)
  }
  if (event.extra) event.extra = scrubDeep(event.extra) as ErrorEvent['extra']
  if (event.tags) {
    for (const [k, v] of Object.entries(event.tags)) {
      if (PERSONAL_KEY_RE.test(k)) delete event.tags[k]
      else if (typeof v === 'string') event.tags[k] = scrubText(v)
    }
  }
  return event
}

export function scrubSpan(span: StreamedSpanJSON): StreamedSpanJSON {
  span.name = scrubText(span.name)
  const attrs = span.attributes as Record<string, unknown>
  for (const [k, v] of Object.entries(attrs)) {
    if (PERSONAL_KEY_RE.test(k) || k === 'url.query' || k === 'http.query' || k === 'server.address' || k === 'client.address') {
      delete attrs[k]
    } else if (typeof v === 'string') {
      attrs[k] = scrubText(v)
    } else if (v && typeof v === 'object' && typeof (v as { value?: unknown }).value === 'string') {
      attrs[k] = { ...(v as object), value: scrubText((v as { value: string }).value) }
    }
  }
  return span
}
