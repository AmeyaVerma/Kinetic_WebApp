/**
 * Sentry error and performance tracking (optional, outside account).
 *
 * OFF unless VITE_SENTRY_DSN is set at build time (Vercel env). With no DSN, nothing is loaded:
 * the Sentry code is a separate chunk that is only fetched when a DSN exists, so the app runs exactly as before.
 * The in-house tracker (errorTracking.ts → client_errors, Users & Roles > Errors) keeps working either way.
 *
 * Privacy (client data must not leave): no names, emails or booking details are sent.
 * - The user is sent as the Supabase user id only; tags carry the role and the active company.
 * - Session Replay records only when an error happens, with every piece of text masked, every input masked and every
 *   image/video blocked. No request or response bodies are recorded.
 * - beforeSend / beforeBreadcrumb / beforeSendSpan strip request bodies, headers, cookies and query strings, replace
 *   id-like path segments with ":id", and blank out emails and long numbers (booking numbers, phones, accounts).
 * - Trace headers are never added to Supabase requests (same-origin only), so Supabase CORS is unaffected.
 * See docs/SENTRY_SETUP.md.
 */
import { scrubDeep, scrubBreadcrumb, scrubEvent, scrubSpan, scrubText } from './sentryScrub'
import { setErrorForwarder, type ForwardedError } from './errorTracking'
import { useAuthStore } from '../store/useAuthStore'

type SentryModule = typeof import('@sentry/react')

const env = import.meta.env
const DSN = (env.VITE_SENTRY_DSN as string | undefined)?.trim()

let S: SentryModule | null = null

function rate(raw: unknown, fallback: number): number {
  const n = Number(raw)
  return raw !== undefined && raw !== '' && Number.isFinite(n) && n >= 0 && n <= 1 ? n : fallback
}

/* ── Who and where (tags) ──────────────────────────────────────── */

function watchUser(Sentry: SentryModule) {
  let last = ''
  const apply = (s: ReturnType<typeof useAuthStore.getState>) => {
    const userId = s.session?.user.id ?? null
    const company = s.companies.find((c) => c.id === s.activeCompanyId)
    const role = company?.role ?? s.profile?.role ?? 'none'
    const preview = s.previewAs?.role ?? s.viewAsRole ?? 'off'
    const key = [userId, company?.id, company?.name, role, preview].join('|')
    if (key === last) return
    last = key
    // Id only: never the name or email from the profile.
    Sentry.setUser(userId ? { id: userId } : null)
    Sentry.setTag('company', company?.name ?? 'none')
    Sentry.setTag('company_id', company?.id ?? 'none')
    Sentry.setTag('role', role)
    Sentry.setTag('approver', company?.isApprover ? 'yes' : 'no')
    Sentry.setTag('preview_as', preview)
  }
  apply(useAuthStore.getState())
  useAuthStore.subscribe(apply)
}

/* ── Errors the app catches itself (error boundaries, failed requests) ── */

const MAX_FORWARDED_PER_PAGE = 25
const forwardedKeys = new Set<string>()

function forward(e: ForwardedError) {
  if (!S) return
  if (e.kind === 'render') {
    S.captureException(e.error, { tags: { kind: 'render_error', screen: scrubText(e.where) } })
    return
  }
  // A Supabase request that was refused or failed. Supabase returns these as { error } rather than throwing,
  // so Sentry would not see them on its own; these are the likely cause of "features appear, then vanish".
  const message = scrubText(e.message)
  if (forwardedKeys.has(message) || forwardedKeys.size >= MAX_FORWARDED_PER_PAGE) return
  forwardedKeys.add(message)
  S.captureMessage(message, {
    level: !e.status || e.status >= 500 ? 'error' : 'warning',
    tags: { kind: 'request_failed', http_status: e.status ? String(e.status) : 'network' },
    fingerprint: ['request_failed', message],
  })
}

/* ── Start ─────────────────────────────────────────────────────── */

export async function initSentry(): Promise<void> {
  if (!DSN || S) return
  try {
    const Sentry = await import('@sentry/react')
    const replayOnError = rate(env.VITE_SENTRY_REPLAYS_ON_ERROR_SAMPLE_RATE, 1)
    Sentry.init({
      dsn: DSN,
      environment: (env.VITE_SENTRY_ENVIRONMENT as string) || (env.VITE_VERCEL_ENV as string) || env.MODE,
      // Collect nothing personal by default: no user info, cookies, headers, bodies, query strings or variable values.
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        databaseQueryData: false,
        stackFrameVariables: false,
        graphQL: { document: false, variables: false },
        genAI: { inputs: false, outputs: false },
        mcp: { inputs: false, outputs: false },
        queues: false,
      },
      tracesSampleRate: rate(env.VITE_SENTRY_TRACES_SAMPLE_RATE, 0.1),
      // Only same-origin requests get trace headers; Supabase is never touched.
      tracePropagationTargets: [/^\/(?!\/)/],
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: replayOnError,
      integrations: [
        Sentry.browserTracingIntegration(),
        ...(replayOnError > 0
          ? [
              Sentry.replayIntegration({
                maskAllText: true,
                maskAllInputs: true,
                blockAllMedia: true,
                networkDetailAllowUrls: [],
                beforeAddRecordingEvent: (ev) => {
                  const e = ev as { type?: number; data?: { payload?: unknown } }
                  if (e.type === 5 && e.data && e.data.payload) e.data.payload = scrubDeep(e.data.payload)
                  return ev
                },
              }),
            ]
          : []),
      ],
      ignoreErrors: ['ResizeObserver loop limit exceeded', 'ResizeObserver loop completed with undelivered notifications'],
      beforeSend: (event) => scrubEvent(event),
      beforeBreadcrumb: (b) => scrubBreadcrumb(b),
      beforeSendSpan: (span) => scrubSpan(span),
    })
    S = Sentry
    watchUser(Sentry)
    setErrorForwarder(forward)
  } catch (err) {
    // Sentry must never stop the app from starting.
    console.warn('Sentry did not start', err)
  }
}
