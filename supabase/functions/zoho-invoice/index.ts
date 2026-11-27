// Zoho Books link: the edge function the invoice screen calls (REQ-174 to REQ-176).
//
// STATUS: built up to the provider boundary. NOT deployed, and it holds no Zoho secrets. It does the parts that do not
// need Zoho: it signs the caller in, asks the database whether a push is allowed (zoho_begin_push, which enforces the hard
// rule "a draft goes to Zoho only for a created Tax Invoice, once, unless an Admin recorded an exception"), and refuses
// when the company's Zoho connection is not configured. The Zoho calls themselves are in `provider`, to be filled once
// Siddharth's secrets are in Supabase secrets (never in code, the repo or chat).
//
// Secrets, per company, set by the user in Supabase > Edge Functions > Secrets (names are suggestions):
//   ZOHO_<CO>_CLIENT_ID, ZOHO_<CO>_CLIENT_SECRET, ZOHO_<CO>_REFRESH_TOKEN, ZOHO_<CO>_ORG_ID, ZOHO_<CO>_DC   (CO = KINETIC or RKS)
//
// Rules the provider must keep: create and read only (never update or delete in Zoho); before creating, search Zoho for
// the ERP reference and reuse what it finds (a retry after a timeout must not make a second draft); map the bill-to to the
// stored Zoho contact, each line to that company's Zoho item id, tax to the Zoho tax id for 5% or 18% (intra or inter
// state), and the currency to its Zoho id.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

interface Provider {
  configured(company: 'KINETIC' | 'RKS'): boolean
  findByReference(company: 'KINETIC' | 'RKS', erpRef: string): Promise<{ id: string; number: string; status: string } | null>
  createDraft(company: 'KINETIC' | 'RKS', ctx: Record<string, unknown>): Promise<{ id: string; number: string; status: string }>
  readStatus(company: 'KINETIC' | 'RKS', zohoId: string): Promise<'Draft' | 'Sent' | 'Paid' | 'Overdue' | 'Void'>
}

// The boundary. Until the secrets exist, nothing is configured and every call answers 503.
const provider: Provider = {
  configured: (co) => !!Deno.env.get(`ZOHO_${co}_REFRESH_TOKEN`) && !!Deno.env.get(`ZOHO_${co}_ORG_ID`),
  findByReference: () => Promise.reject(new Error('Zoho provider not implemented')),
  createDraft: () => Promise.reject(new Error('Zoho provider not implemented')),
  readStatus: () => Promise.reject(new Error('Zoho provider not implemented')),
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const auth = req.headers.get('Authorization')
  if (!auth) return json({ error: 'Sign in first.' }, 401)
  const url = Deno.env.get('SUPABASE_URL')!
  // The caller's own identity: the database rule runs as the signed-in person, not as a service.
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } })
  const { invoice_id, action } = await req.json().catch(() => ({}))
  if (!invoice_id || !['push', 'refresh'].includes(action)) return json({ error: 'invoice_id and action (push or refresh) are required.' }, 400)

  if (action === 'push') {
    const { data, error } = await asUser.rpc('zoho_begin_push', { p_id: invoice_id })
    if (error) return json({ error: error.message }, 409) // the hard rule, the contact link and the once-only rule all answer here
    const company = (String((data as { invoice: { series?: string } }).invoice?.series ?? '').startsWith('RKS') ? 'RKS' : 'KINETIC') as 'KINETIC' | 'RKS'
    if (!provider.configured(company)) return json({ error: 'Zoho is not connected for this company yet. Nothing was sent.' }, 503)
    // The company is really the signed-in company; the provider decides which secrets to use. Result is recorded with the
    // service role only (record_zoho_push refuses any other caller):
    //   const svc = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    //   const found = await provider.findByReference(company, erpRef) ?? await provider.createDraft(company, data)
    //   await svc.rpc('record_zoho_push', { p_id: invoice_id, p_zoho_id: found.id, p_zoho_number: found.number, p_status: found.status, p_by: who })
    return json({ error: 'The Zoho provider is not implemented yet.' }, 501)
  }

  // refresh: read the status back (also what the hourly job does for every pushed invoice)
  return json({ error: 'Zoho is not connected for this company yet.' }, 503)
})
