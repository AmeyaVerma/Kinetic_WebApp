// Zoho sales and purchases matched to RKS bookings (19 Dec, Ameya: "can we pull sales and purchase from zoho?" then "match to
// bookings but only for admin and sudarshan sir"). SQL 1950 (tables, matching, the doors), 1951 (the schedule).
//
// READ ONLY ON ZOHO: only GET /invoices, /invoices/{id}, /bills, /bills/{id} and /bills/{id}/attachment are ever called. Nothing is written to Zoho.
// 2280 (20 Dec, Ameya): after the details, up to lines_per_run bills (linked to a booking first) are read with their attached line
// invoice, and each line is marked USD (ocean freight) or INR (locals); see work.ts splitBill.
// What it does, per run, for one company (RKS only, by the 'tenants' row of zoho_books_config):
//   quick (hourly): the newest page of 200 invoices and of 200 bills; full (every 6 hours, first run, "Sync now"): every page back
//   to from_date, so edits, payments and deletions are caught; detail (every 10 minutes while some wait): no list page.
//   Then the detail of each new or changed document (one call each, 50 a run at most): sub-total, tax, notes, custom fields and
//   lines, which the database uses to find the booking. Every run is logged with its Zoho calls; a run never goes past the calls the
//   database gives it (own daily cap, and a ceiling shared with the bank feed).
// The Zoho access token is the bank feed's kept one (zoho_token_cache), reused until 5 minutes before it ends.
//
// Who may call: the database tick (header x-sync-key = the key in zoho_books_config, which only the database can read), or a signed-in
// Admin or listed viewer pressing "Sync now" (checked by zoho_books_manual_start as that user). verify_jwt is OFF for that reason.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { runSync, type Start } from './sync.ts'
import { logged } from '../_shared/runLog.ts'
// 2280: the text of a line invoice (PDF) attached to a Zoho bill, to see which charges are in USD. Loaded only when a PDF is read, so a
// problem with the PDF reader can never stop the sync itself (that bill is saved as "could not be opened" and split from its lines).
const pdfText = async (bytes: Uint8Array): Promise<string> => {
  const { extractText, getDocumentProxy } = await import('npm:unpdf@3.1.0')
  const doc = await getDocumentProxy(bytes)
  const { text } = await extractText(doc, { mergePages: true })
  return Array.isArray(text) ? text.join('\n') : String(text ?? '')
}

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sd-company, x-sync-key' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(logged('zoho-books-sync', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const url = Deno.env.get('SUPABASE_URL')!
  const svc = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const body = await req.json().catch(() => ({})) as { tenant_id?: string }

  let start: Start | null = null
  const given = req.headers.get('x-sync-key') ?? ''
  if (given) {
    const { data: k } = await svc.from('zoho_books_config').select('value').eq('key', 'cron_key').maybeSingle()
    if (!k?.value || !same(given, k.value)) return json({ error: 'Not allowed' }, 401)
    const { data, error } = await svc.rpc('zoho_books_run_start', { p_tenant: body.tenant_id, p_manual: false })
    if (error) return json({ error: error.message }, 500)
    start = data as Start | null
  } else {
    const auth = req.headers.get('Authorization') ?? ''
    if (!auth) return json({ error: 'Sign in first.' }, 401)
    const company = req.headers.get('x-sd-company')
    const headers: Record<string, string> = { Authorization: auth, ...(company && /^[a-z]{2,12}$/.test(company) ? { 'x-sd-company': company } : {}) }
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers }, auth: { persistSession: false } })
    const { data, error } = await asUser.rpc('zoho_books_manual_start')
    if (error) return json({ error: error.message }, 403)
    start = data as Start | null
  }
  if (!start) return json({ busy: true, message: 'A sync ran moments ago or is running now.' })

  const calls = { n: 0 }
  try {
    const summary = await runSync(svc, start, calls, pdfText)
    await svc.rpc('zoho_books_run_finish', { p_run: start.run_id, p_calls: calls.n, p_error: null, p_summary: summary })
    return json({ ok: true, calls: calls.n, ...summary })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Zoho sales and purchases sync failed'
    await svc.rpc('zoho_books_run_finish', { p_run: start.run_id, p_calls: calls.n, p_error: msg, p_summary: null })
    return json({ error: msg }, 500)
  }
}))

function same(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}
