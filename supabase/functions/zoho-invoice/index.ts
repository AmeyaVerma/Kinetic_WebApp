// Zoho Books link, one edge function for both companies (REQ-174 to REQ-176). NOT DEPLOYED: the user deploys it on connect
// day (docs/ZOHO_CONNECT.md). It holds no secrets: the credentials are read from Supabase secrets by name, per company:
//   ZOHO_<CO>_CLIENT_ID, ZOHO_<CO>_CLIENT_SECRET, ZOHO_<CO>_REFRESH_TOKEN, ZOHO_<CO>_ORG_ID, ZOHO_<CO>_DC      (CO = KINETIC or RKS)
//   ZOHO_CRON_KEY (optional) lets the hourly job call action "status_sweep".
//
// Rules this keeps: Zoho is only ever READ or CREATED in (never updated or deleted); a draft is created only after
// public.zoho_begin_push approves it AS THE SIGNED-IN USER (the hard rule is in the database); before creating, Zoho is searched
// for the ERP reference so a retry after a timeout cannot make a second draft; results are written only through the
// service-role-only functions record_zoho_push, record_zoho_status, record_zoho_connection, record_zoho_mapping, record_zoho_item.
//
// Actions: test, sync, contacts, push, refresh, status_sweep.
// UNTESTED against a live Zoho organisation: the request shapes follow the Zoho Books v3 API and must be checked on connect day.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const fail = (status: number, error: string) => json({ error }, status)

type Co = 'KINETIC' | 'RKS'
const HOSTS: Record<string, { accounts: string; api: string }> = {
  com: { accounts: 'https://accounts.zoho.com', api: 'https://www.zohoapis.com' },
  in: { accounts: 'https://accounts.zoho.in', api: 'https://www.zohoapis.in' },
  eu: { accounts: 'https://accounts.zoho.eu', api: 'https://www.zohoapis.eu' },
  'com.au': { accounts: 'https://accounts.zoho.com.au', api: 'https://www.zohoapis.com.au' },
  jp: { accounts: 'https://accounts.zoho.jp', api: 'https://www.zohoapis.jp' },
}

interface Cfg { clientId: string; clientSecret: string; refreshToken: string; orgId: string; dc: string }
function cfg(co: Co): Cfg | null {
  const g = (n: string) => Deno.env.get(`ZOHO_${co}_${n}`) ?? ''
  const c = { clientId: g('CLIENT_ID'), clientSecret: g('CLIENT_SECRET'), refreshToken: g('REFRESH_TOKEN'), orgId: g('ORG_ID'), dc: (g('DC') || 'in').toLowerCase() }
  return c.clientId && c.clientSecret && c.refreshToken && c.orgId && HOSTS[c.dc] ? c : null
}

async function accessToken(c: Cfg): Promise<string> {
  const r = await fetch(`${HOSTS[c.dc].accounts}/oauth/v2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ refresh_token: c.refreshToken, client_id: c.clientId, client_secret: c.clientSecret, grant_type: 'refresh_token' }),
  })
  const b = await r.json().catch(() => ({}))
  if (!r.ok || !b.access_token) throw new Error(`Zoho refused the refresh token (${b.error ?? r.status}).`)
  return b.access_token as string
}

// GET and POST only: this function never updates or deletes anything in Zoho.
async function zoho(c: Cfg, tok: string, method: 'GET' | 'POST', path: string, params: Record<string, string> = {}, body?: unknown) {
  const q = new URLSearchParams({ organization_id: c.orgId, ...params })
  const r = await fetch(`${HOSTS[c.dc].api}/books/v3${path}?${q}`, {
    method,
    headers: { Authorization: `Zoho-oauthtoken ${tok}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const b = await r.json().catch(() => ({}))
  if (!r.ok || (typeof b.code === 'number' && b.code !== 0)) throw new Error(`Zoho: ${b.message ?? r.status}`)
  return b
}

const STATUS: Record<string, string> = { draft: 'Draft', sent: 'Sent', viewed: 'Sent', partially_paid: 'Sent', paid: 'Paid', overdue: 'Overdue', void: 'Void' }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const svc = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const body = await req.json().catch(() => ({}))
    const action = String(body.action ?? '')
    const auth = req.headers.get('Authorization') ?? ''

    // The hourly job: authorised by the service key or ZOHO_CRON_KEY, never by a user.
    if (action === 'status_sweep') {
      const key = auth.replace(/^Bearer\s+/i, '')
      if (!key || (key !== Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') && key !== Deno.env.get('ZOHO_CRON_KEY'))) return fail(401, 'Not allowed.')
      let read = 0
      const { data: conns } = await svc.from('zoho_connections').select('tenant_id').eq('connected', true)
      for (const cn of conns ?? []) {
        const co = await companyOf(svc, cn.tenant_id)
        const c = cfg(co)
        if (!c) continue
        const tok = await accessToken(c)
        const { data: invs } = await svc.from('invoices').select('id, zoho_invoice_id').eq('tenant_id', cn.tenant_id).eq('made_in_erp', true).not('zoho_invoice_id', 'is', null).not('zoho_status', 'in', '("Paid","Void")')
        for (const i of invs ?? []) {
          const z = await zoho(c, tok, 'GET', `/invoices/${i.zoho_invoice_id}`)
          await svc.rpc('record_zoho_status', { p_id: i.id, p_status: STATUS[String(z.invoice?.status)] ?? 'Draft' })
          read++
        }
        await svc.from('zoho_connections').update({ last_status_read_at: new Date().toISOString() }).eq('tenant_id', cn.tenant_id)
      }
      return json({ message: `Read ${read} invoice status(es).` })
    }

    if (!auth) return fail(401, 'Sign in first.')
    // Everything below runs as the signed-in person; the database rules run under their identity.
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } })
    const { data: tenantId } = await asUser.rpc('auth_tenant_id')
    const { data: role } = await asUser.rpc('auth_role')
    if (!tenantId || !['admin', 'finance'].includes(String(role))) return fail(403, 'Only Finance or an Admin can use the Zoho link.')
    const co = await companyOf(svc, tenantId as string)
    const c = cfg(co)

    if (action === 'test') {
      if (!c) {
        await svc.rpc('record_zoho_connection', { p_tenant: tenantId, p_connected: false, p_dc: null, p_org: null, p_error: `The ZOHO_${co}_* secrets are not all set yet.` })
        return fail(503, `The ZOHO_${co}_* secrets are not all set yet. See docs/ZOHO_CONNECT.md.`)
      }
      try {
        const tok = await accessToken(c)
        const o = await zoho(c, tok, 'GET', `/organizations/${c.orgId}`)
        await svc.rpc('record_zoho_connection', { p_tenant: tenantId, p_connected: true, p_dc: c.dc, p_org: o.organization?.name ?? null, p_error: null })
        return json({ message: `Connected to ${o.organization?.name ?? 'the organisation'}.` })
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Connection failed'
        await svc.rpc('record_zoho_connection', { p_tenant: tenantId, p_connected: false, p_dc: c.dc, p_org: null, p_error: msg })
        return fail(502, msg)
      }
    }
    if (!c) return fail(503, 'Zoho is not connected for this company yet. Nothing was sent.')
    const tok = await accessToken(c)

    if (action === 'sync') {
      // Taxes: key IGST5/IGST18 for inter-state, GST5/GST18 for the CGST+SGST group. Currencies by code.
      const taxes = (await zoho(c, tok, 'GET', '/settings/taxes')).taxes ?? []
      for (const t of taxes) {
        const pct = Number(t.tax_percentage)
        if (pct !== 5 && pct !== 18) continue
        const name = String(t.tax_name ?? '').toUpperCase()
        const key = name.includes('IGST') ? `IGST${pct}` : t.tax_type === 'tax_group' || name.includes('GST') ? `GST${pct}` : null
        if (key) await svc.rpc('record_zoho_mapping', { p_tenant: tenantId, p_kind: 'tax', p_key: key, p_zoho_id: t.tax_id, p_name: t.tax_name })
      }
      const curs = (await zoho(c, tok, 'GET', '/settings/currencies')).currencies ?? []
      for (const cu of curs) if (['INR', 'USD'].includes(cu.currency_code)) await svc.rpc('record_zoho_mapping', { p_tenant: tenantId, p_kind: 'currency', p_key: cu.currency_code, p_zoho_id: cu.currency_id, p_name: cu.currency_name })
      // Kinetic's item ids come from Kinetic's Zoho by exact item name (RKS's ids were loaded from the workbook).
      let matched = 0, unmatched = 0
      if (co === 'KINETIC') {
        const zItems = new Map<string, string>()
        for (let page = 1; page < 50; page++) {
          const r = await zoho(c, tok, 'GET', '/items', { page: String(page), per_page: '200' })
          for (const it of r.items ?? []) zItems.set(String(it.name).trim().toLowerCase(), it.item_id)
          if (!r.page_context?.has_more_page) break
        }
        const { data: mine } = await svc.from('invoice_items').select('id, name').eq('active', true)
        for (const it of mine ?? []) {
          const id = zItems.get(String(it.name).trim().toLowerCase())
          if (id) { await svc.rpc('record_zoho_item', { p_item: it.id, p_company: 'kinetic', p_zoho_id: id }); matched++ } else unmatched++
        }
      }
      await svc.rpc('record_zoho_connection', { p_tenant: tenantId, p_connected: true, p_dc: c.dc, p_org: null, p_error: null, p_matched: co === 'KINETIC' ? matched : null, p_unmatched: co === 'KINETIC' ? unmatched : null })
      return json({ message: co === 'KINETIC' ? `Mapped taxes and currencies. Items matched ${matched}, not matched ${unmatched}.` : 'Mapped taxes and currencies.' })
    }

    if (action === 'contacts') {
      const gst = String(body.gstin ?? '').trim()
      const r = await zoho(c, tok, 'GET', '/contacts', gst ? { gst_no: gst } : { contact_name_contains: String(body.name ?? '') })
      return json({ contacts: (r.contacts ?? []).slice(0, 10).map((x: Record<string, string>) => ({ contact_id: x.contact_id, contact_name: x.contact_name, gst_no: x.gst_no })) })
    }

    if (action === 'refresh') {
      const { data: inv } = await asUser.from('invoices').select('id, zoho_invoice_id').eq('id', body.invoice_id).maybeSingle()
      if (!inv?.zoho_invoice_id) return fail(404, 'That invoice is not in Zoho.')
      const z = await zoho(c, tok, 'GET', `/invoices/${inv.zoho_invoice_id}`)
      const st = STATUS[String(z.invoice?.status)] ?? 'Draft'
      await svc.rpc('record_zoho_status', { p_id: inv.id, p_status: st })
      return json({ message: `Zoho status: ${st}.` })
    }

    if (action === 'push') {
      // The database decides whether this may happen at all, as the signed-in user (hard rule, role, contact link, once only).
      const { data: ctx, error } = await asUser.rpc('zoho_begin_push', { p_id: body.invoice_id })
      if (error) return fail(409, error.message)
      const inv = (ctx as { invoice: Record<string, unknown> }).invoice
      const lines = (ctx as { lines: Record<string, unknown>[] }).lines
      const erpRef = String(inv.erp_ref)

      const found = await zoho(c, tok, 'GET', '/invoices', { reference_number: erpRef })
      let z = (found.invoices ?? [])[0] as Record<string, string> | undefined
      if (!z) {
        const { data: maps } = await svc.from('zoho_mappings').select('kind, key, zoho_id').eq('tenant_id', tenantId)
        const m = (k: string, key: string) => maps?.find((x) => x.kind === k && x.key === key)?.zoho_id
        const col = co === 'RKS' ? 'zoho_item_id_rks' : 'zoho_item_id_kinetic'
        const ids = lines.map((l) => l.item_id).filter(Boolean)
        const { data: items } = await svc.from('invoice_items').select(`id, name, ${col}`).in('id', ids as string[])
        const lineItems = []
        for (const l of lines) {
          const it = items?.find((x) => x.id === l.item_id) as Record<string, string> | undefined
          const zid = it?.[col]
          if (!zid) return fail(409, `The item "${it?.name ?? l.particulars}" has no Zoho item id for ${co}. Run Sync (Settings > Zoho connection).`)
          const treat = String(inv.tax_treatment)
          const gst = Number(l.gst_rate)
          const taxId = treat === 'ZERO_RATED_LUT' ? undefined : m('tax', treat === 'IGST' ? `IGST${gst}` : `GST${gst}`)
          if (treat !== 'ZERO_RATED_LUT' && !taxId) return fail(409, `No Zoho tax is mapped for ${treat === 'IGST' ? 'IGST' : 'GST'} ${gst}%. Run Sync.`)
          const qty = Number(l.qty)
          lineItems.push({ item_id: zid, description: l.narration ?? undefined, quantity: qty, rate: qty ? Number(l.amount) / qty : 0, discount: Number(l.discount) || 0, ...(taxId ? { tax_id: taxId } : {}), unit: l.uom })
        }
        const curId = m('currency', String(inv.currency))
        const payload: Record<string, unknown> = {
          customer_id: (ctx as { zoho_contact_id: string }).zoho_contact_id, date: inv.invoice_date, due_date: inv.due_date ?? inv.invoice_date, reference_number: erpRef,
          line_items: lineItems, notes: inv.notes ?? undefined, ...(curId ? { currency_id: curId } : {}), ...(inv.currency !== 'INR' ? { exchange_rate: Number(inv.fx_rate) } : {}),
        }
        // POST /invoices creates a DRAFT; nothing here sends, approves or edits it.
        z = (await zoho(c, tok, 'POST', '/invoices', {}, payload)).invoice
      }
      const { data: me } = await asUser.from('profiles').select('name').eq('id', (await asUser.auth.getUser()).data.user?.id ?? '').maybeSingle()
      await svc.rpc('record_zoho_push', { p_id: body.invoice_id, p_zoho_id: z!.invoice_id, p_zoho_number: z!.invoice_number, p_status: STATUS[String(z!.status)] ?? 'Draft', p_by: me?.name ?? null })
      return json({ message: `Saved as a draft in Zoho (${z!.invoice_number}).` })
    }
    return fail(400, 'Unknown action.')
  } catch (e) {
    return fail(500, e instanceof Error ? e.message : 'Zoho call failed')
  }
})

async function companyOf(svc: ReturnType<typeof createClient>, tenantId: string): Promise<Co> {
  const { data } = await svc.from('company_settings').select('legal_name').eq('tenant_id', tenantId).maybeSingle()
  return /^rks/i.test(String(data?.legal_name ?? '')) ? 'RKS' : 'KINETIC'
}
