// GSTIN lookup for a new party (Part E, final decisions: "Typing a GSTIN on a new party fills its legal name, address and state").
// NOT DEPLOYED. UNPLUGGED: it looks nothing up until BOTH are true:
//   1. the company switched it on (company_settings.gstin_lookup_on, SQL 1182; Settings > Company > "Look up GSTIN details", Admin), and
//   2. these edge-function secrets are set (never in code): GSTIN_LOOKUP_URL = a GST public search API that answers GET <url>/<GSTIN>
//      with the GST portal's taxpayer JSON (lgnm, tradeNam, pradr.addr.{bno,bnm,flno,st,loc,dst,city,stcd,pncd}), and, only if that API
//      needs one, GSTIN_LOOKUP_KEY (sent as "Authorization: Bearer <key>" and as "x-api-key"). No provider is chosen or paid for in this build.
// Without them it answers { on: false } and the form fills only what the GSTIN itself carries (state, PAN, country).
// verify_jwt stays on: the caller must be a signed-in staff member of the company.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'

/** Plan 18 Dec S4: copies the company address's x-sd-company header (SQL 1200) onto the caller's own client, so on
    rks.shippingdesk.in the caller's reads and auth_tenant_id() are RKS's, whatever company another tab has saved. */
function companyHeaders(req: Request, base: Record<string, string>): Record<string, string> {
  const company = req.headers.get('x-sd-company')
  return company && /^[a-z]{2,12}$/.test(company) ? { ...base, 'x-sd-company': company } : base
}

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sd-company' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/

// deno-lint-ignore no-explicit-any
const pick = (o: any, ...keys: string[]): string => keys.map((k) => String(o?.[k] ?? '').trim()).filter(Boolean).join(', ')

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const auth = req.headers.get('Authorization')
  if (!auth) return json({ error: 'Sign in first.' }, 401)
  let body: { gstin?: string }
  try { body = await req.json() } catch { return json({ error: 'Bad request.' }, 400) }
  const gstin = String(body.gstin ?? '').trim().toUpperCase()
  if (!GSTIN.test(gstin)) return json({ error: 'That is not a valid GSTIN.' }, 400)

  const asCaller = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: companyHeaders(req, { Authorization: auth }) }, auth: { persistSession: false } })
  const { data: u, error: ue } = await asCaller.auth.getUser()
  if (ue || !u.user) return json({ error: 'Sign in first.' }, 401)
  const { data: role } = await asCaller.rpc('auth_role')
  if (!role || role === 'customer' || role === 'agent') return json({ error: 'Not allowed.' }, 403)
  // the company's own switch (read as the caller, so RLS keeps it to their company)
  const { data: cs } = await asCaller.from('company_settings').select('gstin_lookup_on').limit(1).maybeSingle()
  const url = Deno.env.get('GSTIN_LOOKUP_URL')
  if (!cs?.gstin_lookup_on || !url) return json({ on: false })

  const key = Deno.env.get('GSTIN_LOOKUP_KEY')
  const r = await fetch(`${url.replace(/\/+$/, '')}/${gstin}`, { signal: AbortSignal.timeout(20_000), headers: key ? { Authorization: `Bearer ${key}`, 'x-api-key': key, Accept: 'application/json' } : { Accept: 'application/json' } })
  if (!r.ok) return json({ on: true, found: false, error: `The GSTIN service answered ${r.status}.` })
  // deno-lint-ignore no-explicit-any
  let d: any
  try { d = await r.json() } catch { return json({ on: true, found: false, error: 'The GSTIN service sent something unreadable.' }) }
  const t = d?.taxpayerInfo ?? d?.data ?? d
  const a = t?.pradr?.addr ?? {}
  const legal = String(t?.lgnm ?? '').trim()
  if (!legal) return json({ on: true, found: false })
  return json({
    on: true, found: true,
    legal_name: legal,
    trade_name: String(t?.tradeNam ?? '').trim() || null,
    address: pick(a, 'flno', 'bno', 'bnm', 'st', 'loc') || null,
    city: pick(a, 'city') || pick(a, 'dst') || null,
    state: pick(a, 'stcd') || null,
    postal_code: pick(a, 'pncd') || null,
    status: String(t?.sts ?? '').trim() || null,
  })
})
