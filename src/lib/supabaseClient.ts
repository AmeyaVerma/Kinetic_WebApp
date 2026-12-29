import { createClient } from '@supabase/supabase-js'
import { trackedFetch } from './errorTracking'
import { withTimeout } from './fetchTimeout'
import { isActionCall } from './actionCalls'
import { actionLost, tookTooLong } from './connectionNote'
import { previewBlocks, PREVIEW_MESSAGE } from './previewGuard'
import { previewRefused } from './previewNote'
import { withCompanyHeader } from './portalHost'
import { VIEW_AS_HEADER, VIEW_MESSAGE, viewBlocks, viewHeader } from './portalView'
import { watchedFetch } from './saveFeedback'
import { cookieStorage, moveLocalSessionToCookie, sharedSessionOn } from './sharedSession'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY — set them in .env.local (see .env.example).',
  )
}

/** Supabase's own name for the saved session (sb-<project ref>-auth-token), set explicitly so the cookie and the old
    localStorage copy use the same key. */
export const AUTH_STORAGE_KEY = `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`

/** S1: on *.shippingdesk.in with VITE_SHARED_SESSION=1 the session lives in a cookie shared by every company address
    (sharedSession.ts); everywhere else in localStorage, as before. */
export const SHARED_SESSION = sharedSessionOn()
if (SHARED_SESSION) moveLocalSessionToCookie(AUTH_STORAGE_KEY)

/** Every request through the tracked fetch, with a time limit so a quiet connection cannot hang a screen (fetchTimeout.ts). */
const timedFetch = withTimeout(trackedFetch, undefined, (url, method, read) => {
  if (read) { if (method === 'GET' && url.includes('/rest/v1/') && !/\/(notifications|client_errors)\b/.test(url)) tookTooLong() } else if (isActionCall(url, method)) actionLost(false)
})

/** Single Supabase client. Session persistence + refresh is handled
    automatically (localStorage, or the shared cookie above), which is what keeps a user signed in
    across navigation and page reloads. */
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: SHARED_SESSION ? { storageKey: AUTH_STORAGE_KEY, storage: cookieStorage } : { storageKey: AUTH_STORAGE_KEY },
  global: {
    fetch: (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
      const method = init?.method ?? (typeof input === 'object' && 'method' in input ? (input as Request).method : 'GET')
      if (previewBlocks(url, method)) { // through watchedFetch, so the pressed button never shows the tick of a save
        if (isActionCall(url, method)) previewRefused()
        return watchedFetch(url, method, () => Promise.resolve(new Response(JSON.stringify({ message: PREVIEW_MESSAGE, code: 'PREVIEW_VIEW_ONLY' }), { status: 403, headers: { 'Content-Type': 'application/json' } })))
      }
      if (viewBlocks(url, method)) return Promise.resolve(new Response(JSON.stringify({ message: VIEW_MESSAGE, error: VIEW_MESSAGE, code: 'PREVIEW_VIEW_ONLY' }), { status: 403, headers: { 'Content-Type': 'application/json' } }))
      const view = viewHeader(url)
      if (view) { const headers = new Headers(init?.headers); headers.set(VIEW_AS_HEADER, view); init = { ...init, headers } }
      // Portal pack: a portal user on a company subdomain sends that company with every database call (SQL 1200 reads it).
      // A write made right after a Save press shows "Saved" or the reason it failed (saveFeedback.ts).
      return watchedFetch(url, method, () => timedFetch(input, withCompanyHeader(url, init)))
    },
  },
})
