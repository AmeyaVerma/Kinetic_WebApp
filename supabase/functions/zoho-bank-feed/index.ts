// Zoho bank feed (19 Dec, Ameya: "add live banking feed which you will take from zoho every 1 minute or so so it is updated, add it in
// finance"). SQL 1890 (tables, the tick, the doors), 1891 (the schedule). zoho-invoice is not touched.
//
// READ ONLY ON ZOHO: only GET /bankaccounts and GET /banktransactions are ever called. Nothing is written to Zoho.
// What it does, per run, for one company (RKS only, by the 'tenants' row of zoho_bank_feed_config):
//   1. one GET /bankaccounts: every bank and credit card account with its balances, saved in zoho_bank_accounts.
//   2. GET /banktransactions (200 newest per page) for the accounts that need it: quick runs only for accounts whose balances or
//      unmatched count changed since the last run; a full run (hourly) reads page 1 of every account; a deep run (daily, and the first
//      run) reads up to 5 pages, back about 90 days. Saved in zoho_bank_txns by Zoho's transaction id (no duplicates); a line that is
//      no longer in Zoho inside the period that was read completely is marked removed, not deleted.
//   3. every run is logged in zoho_bank_feed_runs with the number of Zoho calls, so the tick can keep under the daily allowance.
// The Zoho access token is kept (service role only, zoho_token_cache) and reused until 5 minutes before it ends: Zoho lets a refresh
// token make only 10 access tokens in 10 minutes, and zoho-invoice still makes one per call, so a poll that asked every minute would use
// them up and break invoice pushes. When Zoho refuses the kept token (another caller pushed it out), a new one is asked for once.
//
// Who may call: the database tick (header x-feed-key = the key in zoho_bank_feed_config, which only the database can read), or a
// signed-in Admin pressing "Sync now" (checked by zoho_bank_feed_manual_start as that user). verify_jwt is OFF for that reason.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { runFeed } from './feed.ts'
import type { RunKind } from './work.ts'
import { logged } from '../_shared/runLog.ts'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sd-company, x-feed-key' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(logged('zoho-bank-feed', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const url = Deno.env.get('SUPABASE_URL')!
  const svc = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const body = await req.json().catch(() => ({})) as { tenant_id?: string }

  type Start = { run_id: string; kind: RunKind; tenant_id: string } | null
  let start: Start = null
  const given = req.headers.get('x-feed-key') ?? ''
  if (given) {
    const { data: k } = await svc.from('zoho_bank_feed_config').select('value').eq('key', 'cron_key').maybeSingle()
    if (!k?.value || !same(given, k.value)) return json({ error: 'Not allowed' }, 401)
    const { data, error } = await svc.rpc('zoho_bank_run_start', { p_tenant: body.tenant_id, p_manual: false })
    if (error) return json({ error: error.message }, 500)
    start = data as Start
  } else {
    const auth = req.headers.get('Authorization') ?? ''
    if (!auth) return json({ error: 'Sign in first.' }, 401)
    const company = req.headers.get('x-sd-company')
    const headers: Record<string, string> = { Authorization: auth, ...(company && /^[a-z]{2,12}$/.test(company) ? { 'x-sd-company': company } : {}) }
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers }, auth: { persistSession: false } })
    const { data, error } = await asUser.rpc('zoho_bank_feed_manual_start')
    if (error) return json({ error: error.message }, 403)
    start = data as Start
  }
  if (!start) return json({ busy: true, message: 'A sync ran moments ago or is running now.' })

  const calls = { n: 0 }
  try {
    const summary = await runFeed(svc, start.tenant_id, start.kind, calls)
    await svc.rpc('zoho_bank_run_finish', { p_run: start.run_id, p_calls: calls.n, p_error: null, p_summary: summary })
    return json({ ok: true, kind: start.kind, calls: calls.n, ...summary })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Zoho bank feed failed'
    await svc.rpc('zoho_bank_run_finish', { p_run: start.run_id, p_calls: calls.n, p_error: msg, p_summary: null })
    return json({ error: msg }, 500)
  }
}))

function same(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}
