import { createClient } from '@supabase/supabase-js'
import { trackedFetch } from './errorTracking'
import { previewBlocks, PREVIEW_MESSAGE } from './previewGuard'
import { withCompanyHeader } from './portalHost'
import { watchedFetch } from './saveFeedback'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY — set them in .env.local (see .env.example).',
  )
}

/** Single Supabase client. Session persistence + refresh is handled
    automatically (localStorage), which is what keeps a user signed in
    across navigation and page reloads. */
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: {
    fetch: (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
      const method = init?.method ?? (typeof input === 'object' && 'method' in input ? (input as Request).method : 'GET')
      if (previewBlocks(url, method)) return Promise.resolve(new Response(JSON.stringify({ message: PREVIEW_MESSAGE, code: 'PREVIEW_VIEW_ONLY' }), { status: 403, headers: { 'Content-Type': 'application/json' } }))
      // Portal pack: a portal user on a company subdomain sends that company with every database call (SQL 1200 reads it).
      // A write made right after a Save press shows "Saved" or the reason it failed (saveFeedback.ts).
      return watchedFetch(url, method, () => trackedFetch(input, withCompanyHeader(url, init)))
    },
  },
})
