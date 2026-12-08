// Zoho Books link, one edge function for both companies (REQ-174 to REQ-176). Idle until an Admin connects Zoho (Settings > Zoho).
// It holds no secrets. ONE-STEP CONNECT: an Admin pastes the client id, client secret and the 10-minute
// grant code into Settings > Zoho; action "connect" exchanges the code at once, finds the organisation, stores the client id,
// client secret and refresh token in Supabase Vault (server side only, never returned, never logged), then loads taxes,
// currencies, items and contacts. Credentials are read from Vault by company (zoho_<co>_*); ZOHO_<CO>_* edge secrets, if set,
// are used only when Vault holds nothing. ZOHO_CRON_KEY (optional) lets the hourly job call "status_sweep".
// verify_jwt is off because this function authenticates every request itself: user actions through the caller's own token and
// the database role check; status_sweep only with the service key or ZOHO_CRON_KEY.
//
// Rules this keeps: Zoho is only ever READ or CREATED in (never updated or deleted); a draft is created only after
// public.zoho_begin_push approves it AS THE SIGNED-IN USER (the hard rule is in the database); before creating, Zoho is searched
// for the ERP reference so a retry after a timeout cannot make a second draft; results are written only through the
// service-role-only functions record_zoho_push, record_zoho_status, record_zoho_connection, record_zoho_mapping, record_zoho_item.
//
// Actions: connect, disconnect, test, sync, contacts, push, refresh, status_sweep.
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
type Svc = ReturnType<typeof createClient>
const VAULT = (co: Co, n: string) => `zoho_${co.toLowerCase()}_${n}`

/** The company's credentials: Vault first, then the ZOHO_<CO>_* edge secrets. Null when not all are there. */
async function loadCfg(svc: Svc, co: Co): Promise<Cfg | null> {
  const v = async (n: string) => {
    const { data } = await svc.rpc('zoho_secret_get', { p_name: VAULT(co, n) })
    return (data as string | null) ?? ''
  }
  const e = (n: string) => Deno.env.get(`ZOHO_${co}_${n}`) ?? ''
  const pick = async (n: string, env: string) => (await v(n)) || e(env)
  const c = { clientId: await pick('client_id', 'CLIENT_ID'), clientSecret: await pick('client_secret', 'CLIENT_SECRET'), refreshToken: await pick('refresh_token', 'REFRESH_TOKEN'), orgId: await pick('org_id', 'ORG_ID'), dc: ((await pick('dc', 'DC')) || 'in').toLowerCase() }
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
  const q = new URLSearchParams({ ...(c.orgId ? { organization_id: c.orgId } : {}), ...params })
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
        const c = await loadCfg(svc, co)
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
    const c = await loadCfg(svc, co)

    if (action === 'connect') return await connect(svc, asUser, tenantId as string, co, body, String(role))
    if (action === 'disconnect') return await disconnect(svc, asUser, tenantId as string, co, String(role))

    // 7 Dec (Phase 25): the connection itself (connect, disconnect, test, sync of masters) is Admin only; Finance keeps push/refresh of invoices.
    if (['test', 'sync'].includes(action) && String(role) !== 'admin') return fail(403, 'Only an Admin can test or sync the Zoho connection.')
    if (action === 'test') {
      if (!c) {
        await svc.rpc('record_zoho_connection', { p_tenant: tenantId, p_connected: false, p_dc: null, p_org: null, p_error: 'Not connected.' })
        return fail(503, 'Zoho is not connected for this company. Open Settings > Zoho and press Connect.')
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

    if (action === 'sync') return json(await loadEverything(svc, c, tok, tenantId as string, co))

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
        const rksInr = !!inv.ff_shipment_id // RKS invoices are pushed in INR (C8)
        const lineItems = []
        for (const l of lines) {
          const it = items?.find((x) => x.id === l.item_id) as Record<string, string> | undefined
          const zid = it?.[col]
          if (!zid) return fail(409, `The item "${it?.name ?? l.particulars}" has no Zoho item id for ${co}. Run Reload (Settings > Zoho).`)
          const treat = String(inv.tax_treatment)
          const gst = Number(l.gst_rate)
          const taxId = treat === 'ZERO_RATED_LUT' ? undefined : m('tax', treat === 'IGST' ? `IGST${gst}` : `GST${gst}`)
          if (treat !== 'ZERO_RATED_LUT' && !taxId) return fail(409, `No Zoho tax is mapped for ${treat === 'IGST' ? 'IGST' : 'GST'} ${gst}%. Run Reload.`)
          const qty = Number(l.qty)
          if (rksInr) {
            // RKS (C8): a Zoho invoice has ONE currency, so it goes in as an INR invoice. Each line is converted at its own rate; the original currency and rate stay in the line description.
            const inrAmt = l.inr_amount != null ? Number(l.inr_amount) : Math.round(Number(l.amount) * (inv.currency === 'INR' ? 1 : Number(inv.fx_rate)) * 100) / 100
            const pct = Number(l.discount_pct) || 0
            const orig = String(l.currency) !== 'INR' ? `${l.currency} ${Number(l.rate).toFixed(2)} x ${qty} @ ${Number(l.ex_rate)} INR` : ''
            const desc = [l.narration, orig].filter(Boolean).join(' | ')
            lineItems.push({ item_id: zid, description: desc || undefined, quantity: qty, rate: qty ? Math.round((inrAmt / qty) * 10000) / 10000 : 0, discount: Math.round(inrAmt * pct) / 100, ...(taxId ? { tax_id: taxId } : {}), unit: l.uom })
          } else {
            lineItems.push({ item_id: zid, description: l.narration ?? undefined, quantity: qty, rate: qty ? Number(l.amount) / qty : 0, discount: Number(l.discount) || 0, ...(taxId ? { tax_id: taxId } : {}), unit: l.uom })
          }
        }
        const curId = rksInr ? undefined : m('currency', String(inv.currency))
        const payload: Record<string, unknown> = {
          customer_id: (ctx as { zoho_contact_id: string }).zoho_contact_id, date: inv.invoice_date, due_date: inv.due_date ?? inv.invoice_date, reference_number: erpRef,
          line_items: lineItems, notes: inv.notes ?? undefined, ...(curId ? { currency_id: curId } : {}), ...(!rksInr && inv.currency !== 'INR' ? { exchange_rate: Number(inv.fx_rate) } : {}),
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

/** Taxes, currencies, items and contacts, read from Zoho and matched into the ERP. Returns the figures for the result screen. */
async function loadEverything(svc: Svc, c: Cfg, tok: string, tenantId: string, co: Co) {
  let taxes = 0, currencies = 0, itemsMatched = 0, itemsTotal = 0, contactsMatched = 0, contactsUnmatched = 0
  for (const t of (await zoho(c, tok, 'GET', '/settings/taxes')).taxes ?? []) {
    const pct = Number(t.tax_percentage)
    const name = String(t.tax_name ?? '').toUpperCase()
    if (pct !== 5 && pct !== 18) continue
    const key = name.includes('IGST') ? `IGST${pct}` : t.tax_type === 'tax_group' || name.includes('GST') ? `GST${pct}` : null
    if (key) { await svc.rpc('record_zoho_mapping', { p_tenant: tenantId, p_kind: 'tax', p_key: key, p_zoho_id: t.tax_id, p_name: t.tax_name }); taxes++ }
  }
  for (const cu of (await zoho(c, tok, 'GET', '/settings/currencies')).currencies ?? []) {
    if (['INR', 'USD'].includes(cu.currency_code)) { await svc.rpc('record_zoho_mapping', { p_tenant: tenantId, p_kind: 'currency', p_key: cu.currency_code, p_zoho_id: cu.currency_id, p_name: cu.currency_name }); currencies++ }
  }
  // Items (UNTESTED LIVE, Z2): name, SAC and unit only, never a rate. RKS's ids came from the workbook, so they are CONFIRMED against Zoho; Kinetic's are matched by exact name.
  const zItems = new Map<string, string>()
  const zIds = new Set<string>()
  const itemRows: Record<string, unknown>[] = []
  for (let page = 1; page < 50; page++) {
    const r = await zoho(c, tok, 'GET', '/items', { page: String(page), per_page: '200' })
    for (const it of r.items ?? []) {
      zItems.set(String(it.name).trim().toLowerCase(), it.item_id); zIds.add(String(it.item_id))
      itemRows.push({ item_id: it.item_id, name: it.name, sku: it.sku ?? null, sac: it.hsn_or_sac ?? null, unit: it.unit ?? null, status: it.status ?? null, purchase_account_id: it.purchase_account_id ?? null, purchase_account_name: it.purchase_account_name ?? null })
    }
    if (!r.page_context?.has_more_page) break
  }
  await svc.rpc('zoho_ingest_items', { p_tenant: tenantId, p_company: co.toLowerCase(), p_rows: itemRows, p_full: true })
  const { data: mine } = await svc.from('invoice_items').select('id, name, zoho_item_id_rks').eq('active', true)
  itemsTotal = mine?.length ?? 0
  for (const it of mine ?? []) {
    if (co === 'RKS') { if (it.zoho_item_id_rks && zIds.has(String(it.zoho_item_id_rks))) itemsMatched++; continue }
    const id = zItems.get(String(it.name).trim().toLowerCase())
    if (id) { await svc.rpc('record_zoho_item', { p_item: it.id, p_company: 'kinetic', p_zoho_id: id }); itemsMatched++ }
  }
  // Contacts (UNTESTED LIVE, Z2): the rows go to the database, which matches by GSTIN / Zoho id (never by name), makes SUGGESTED links for an Admin to approve,
  // and lets Zoho's GSTIN replace the ERP's on a linked party (logged). Nothing is written to Zoho.
  const contactRows: Record<string, unknown>[] = []
  for (let page = 1; page < 200; page++) {
    const r = await zoho(c, tok, 'GET', '/contacts', { page: String(page), per_page: '200' })
    for (const x of r.contacts ?? []) contactRows.push({ contact_id: x.contact_id, name: x.contact_name, gstin: x.gst_no ?? null, gst_treatment: x.gst_treatment ?? null, place_of_supply: x.place_of_contact ?? null, email: x.email ?? null, phone: x.phone ?? x.mobile ?? null, contact_type: x.contact_type ?? null, status: x.status ?? null })
    if (!r.page_context?.has_more_page) break
  }
  const { data: ing } = await svc.rpc('zoho_ingest_contacts', { p_tenant: tenantId, p_rows: contactRows, p_full: true })
  const sug = Number((ing as { new_suggestions?: number } | null)?.new_suggestions ?? 0)
  contactsMatched = contactRows.length
  contactsUnmatched = sug
  await svc.rpc('record_zoho_connection', { p_tenant: tenantId, p_connected: true, p_dc: c.dc, p_org: null, p_error: null, p_matched: itemsMatched, p_unmatched: itemsTotal - itemsMatched })
  return { message: `Loaded: ${taxes} tax mappings, ${currencies} currencies, items ${itemsMatched}/${itemsTotal}, contacts read ${contactsMatched} (${contactsUnmatched} new links waiting for an Admin to approve).`, taxes, currencies, itemsMatched, itemsTotal, contactsMatched, contactsUnmatched }
}

/**
 * The one-step connect: exchange the 10-minute grant code at once, find the organisation, and only then store anything.
 * Any failure keeps nothing half-saved. The secret values are never returned and never logged.
 */
async function connect(svc: Svc, asUser: Svc, tenantId: string, co: Co, body: Record<string, unknown>, role: string) {
  if (role !== 'admin') return fail(403, 'Only an Admin can connect Zoho.')
  const clientId = String(body.client_id ?? '').trim(), clientSecret = String(body.client_secret ?? '').trim(), code = String(body.grant_code ?? '').trim()
  if (!clientId || !clientSecret || !code) return fail(400, 'Enter the Client ID, the Client secret and the Grant code.')
  const tryDcs = body.dc === 'both' || !body.dc ? ['in', 'com'] : [String(body.dc)]
  let lastErr = 'Zoho did not accept the code.'
  for (const dc of tryDcs) {
    if (!HOSTS[dc]) continue
    const r = await fetch(`${HOSTS[dc].accounts}/oauth/v2/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: clientId, client_secret: clientSecret }),
    })
    const b = await r.json().catch(() => ({}))
    if (!b.refresh_token) {
      lastErr = b.error === 'invalid_code' ? 'Code expired or already used. Generate a new one in Zoho and paste it within 10 minutes.' : b.error === 'invalid_client' ? 'Zoho does not recognise this Client ID or Client secret.' : `Zoho: ${b.error ?? r.status}`
      continue
    }
    const c: Cfg = { clientId, clientSecret, refreshToken: b.refresh_token as string, orgId: '', dc }
    let tok: string
    try { tok = await accessToken(c) } catch (e) { lastErr = e instanceof Error ? e.message : lastErr; continue }
    const orgs = (await zoho({ ...c, orgId: '' }, tok, 'GET', '/organizations').catch(() => ({ organizations: [] }))).organizations ?? []
    if (!orgs.length) { lastErr = 'The code worked but no Zoho Books organisation is visible to it.'; continue }
    let org = orgs[0]
    if (orgs.length > 1) {
      const wanted = String(body.org_id ?? '')
      org = orgs.find((o: Record<string, string>) => o.organization_id === wanted)
      if (!org) return json({ choose: orgs.map((o: Record<string, string>) => ({ id: o.organization_id, name: o.name })), message: 'Several organisations are visible. Pick one and press Connect again with a fresh code.' })
    }
    c.orgId = String(org.organization_id)
    // Prove the whole credential set works BEFORE anything is stored.
    try { await zoho(c, tok, 'GET', '/settings/currencies') } catch (e) { return fail(502, e instanceof Error ? e.message : 'Zoho refused the first call.') }
    for (const [n, v] of [['client_id', c.clientId], ['client_secret', c.clientSecret], ['refresh_token', c.refreshToken], ['org_id', c.orgId], ['dc', c.dc]]) {
      await svc.rpc('zoho_secret_set', { p_name: VAULT(co, n), p_value: v })
    }
    await svc.rpc('record_zoho_connection', { p_tenant: tenantId, p_connected: true, p_dc: dc, p_org: org.name, p_error: null })
    const uid = (await asUser.auth.getUser()).data.user?.id ?? null
    await svc.rpc('record_zoho_audit', { p_tenant: tenantId, p_actor: uid, p_action: 'ZOHO_CONNECTED', p_detail: { company: co, data_centre: dc, organisation: org.name } })
    try {
      const res = await loadEverything(svc, c, tok, tenantId, co)
      return json({ connected: true, organisation: org.name, data_centre: dc, ...res })
    } catch (e) {
      return json({ connected: true, organisation: org.name, data_centre: dc, message: `Connected, but loading Zoho data stopped: ${e instanceof Error ? e.message : 'error'}. Press Reload to retry.` })
    }
  }
  return fail(400, lastErr)
}

async function disconnect(svc: Svc, asUser: Svc, tenantId: string, co: Co, role: string) {
  if (role !== 'admin') return fail(403, 'Only an Admin can disconnect Zoho.')
  await svc.rpc('zoho_secret_delete', { p_prefix: VAULT(co, '') })
  await svc.rpc('record_zoho_connection', { p_tenant: tenantId, p_connected: false, p_dc: null, p_org: null, p_error: null })
  const uid = (await asUser.auth.getUser()).data.user?.id ?? null
  await svc.rpc('record_zoho_audit', { p_tenant: tenantId, p_actor: uid, p_action: 'ZOHO_DISCONNECTED', p_detail: { company: co } })
  return json({ message: 'Disconnected. The stored Zoho credentials were deleted.' })
}
