// Zoho Books link, one edge function for both companies (REQ-174 to REQ-176). Idle until an Admin connects Zoho (Settings > Zoho).
// It holds no secrets. ONE-STEP CONNECT: an Admin pastes the client id, client secret and the 10-minute
// grant code into Settings > Zoho; action "connect" exchanges the code at once, finds the organisation, stores the client id,
// client secret and refresh token in Supabase Vault (server side only, never returned, never logged), then loads taxes,
// currencies, items and contacts. Credentials are read from Vault by company (zoho_<co>_*); ZOHO_<CO>_* edge secrets, if set,
// are used only when Vault holds nothing. The scheduled jobs (status_sweep, nightly money_check) authenticate with zoho_cron_key
// from Vault (or the optional ZOHO_CRON_KEY edge secret); see cronAllowed.
// verify_jwt is off because this function authenticates every request itself: user actions through the caller's own token and
// the database role check; the scheduled jobs only with the cron key (see cronAllowed) or the service key.
//
// Rules this keeps: Zoho is only ever READ or CREATED in (never updated or deleted); a draft is created only after
// public.zoho_begin_push approves it AS THE SIGNED-IN USER (the hard rule is in the database); before creating, Zoho is searched
// for the ERP reference so a retry after a timeout cannot make a second draft; results are written only through the
// service-role-only functions record_zoho_push, record_zoho_status, record_zoho_connection, record_zoho_mapping, record_zoho_item.
//
// Actions: connect, disconnect, test, sync, contacts, ledger, push, refresh, status_sweep.
// UNTESTED against a live Zoho organisation: the request shapes follow the Zoho Books v3 API and must be checked on connect day.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'
import { logged } from '../_shared/runLog.ts'

/** Plan 18 Dec S4: copies the company address's x-sd-company header (SQL 1200) onto the caller's own client, so on
    rks.shippingdesk.in the caller's reads and auth_tenant_id() are RKS's, whatever company another tab has saved. */
function companyHeaders(req: Request, base: Record<string, string>): Record<string, string> {
  const company = req.headers.get('x-sd-company')
  return company && /^[a-z]{2,12}$/.test(company) ? { ...base, 'x-sd-company': company } : base
}

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sd-company' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const fail = (status: number, error: string) => json({ error }, status)

// The company's own slot for its Zoho logins (zoho_<co>_* in Vault, ZOHO_<CO>_* edge secrets): 'RKS', 'KINETIC', or for any other
// company T + the first 8 characters of its tenant id (Fedrex: T20A3E5DF), so no two companies ever share one. See companyOf.
type Co = string
const HOSTS: Record<string, { accounts: string; api: string }> = {
  com: { accounts: 'https://accounts.zoho.com', api: 'https://www.zohoapis.com' },
  in: { accounts: 'https://accounts.zoho.in', api: 'https://www.zohoapis.in' },
  eu: { accounts: 'https://accounts.zoho.eu', api: 'https://www.zohoapis.eu' },
  'com.au': { accounts: 'https://accounts.zoho.com.au', api: 'https://www.zohoapis.com.au' },
  jp: { accounts: 'https://accounts.zoho.jp', api: 'https://www.zohoapis.jp' },
}

interface Cfg { clientId: string; clientSecret: string; refreshToken: string; orgId: string; dc: string; health?: Health }
type Svc = ReturnType<typeof createClient>

/** kr/022: Zoho itself does not answer (no connection, no answer in time, its own error, or too many calls). Nothing is wrong with what was sent. */
class ZohoDown extends Error {}
/** kr/022: Zoho made it, the ERP could not save its number. */
class NotKept extends Error {}
/** The company's record of failed Zoho calls (zoho_health, SQL 4007). Written once per request at most. */
interface Health { svc: Svc; tenant: string; fails: number; told: boolean }
const note = (h: Health | undefined, error: string | null) => {
  if (!h || (error ? h.told : h.fails === 0)) return Promise.resolve()
  if (error) h.told = true; else h.fails = 0
  return Promise.resolve(h.svc.rpc('zoho_health_note', { p_tenant: h.tenant, p_error: error })).then(() => undefined, () => undefined)
}
/** Starts the record for this request. Says why when Zoho is paused for this company, so no call is made. */
async function watch(svc: Svc, c: Cfg, tenant: string): Promise<string | null> {
  const { data } = await svc.from('zoho_health').select('fail_count, paused_until').eq('tenant_id', tenant).maybeSingle()
  const d = data as { fail_count?: number; paused_until?: string | null } | null
  c.health = { svc, tenant, fails: d?.fail_count ?? 0, told: false }
  if (!d?.paused_until || Date.parse(d.paused_until) <= Date.now()) return null
  const at = new Date(d.paused_until).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' })
  return `Zoho is not answering. It is tried again at ${at}.`
}
/** One call to Zoho with a time limit. A dead line, no answer in time, a 5xx or 429 (too many calls) is ZohoDown; anything else is Zoho's own answer. */
async function reach(c: Cfg, url: string, init: RequestInit): Promise<{ r: Response; b: Record<string, any> }> {
  let why = ''
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(25_000) })
    const b = await r.json().catch(() => ({}))
    if (r.status < 500 && r.status !== 429) return { r, b }
    why = r.status === 429 ? 'too many calls' : `error ${r.status}`
  } catch (e) { why = (e as Error)?.name === 'TimeoutError' ? 'no answer in 25 seconds' : 'no connection' }
  await note(c.health, why)
  throw new ZohoDown(`Zoho is not answering (${why}).`)
}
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

/** A Zoho access token for one company, reused across calls. renew() asks Zoho for a new one (or picks up one another caller just kept). */
interface Tok { value: string; renew: () => Promise<void> }

async function freshToken(c: Cfg): Promise<{ token: string; life: number }> {
  const { r, b } = await reach(c, `${HOSTS[c.dc].accounts}/oauth/v2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ refresh_token: c.refreshToken, client_id: c.clientId, client_secret: c.clientSecret, grant_type: 'refresh_token' }),
  })
  if (/access.?denied/i.test(String(b.error ?? b.error_description ?? ''))) { await note(c.health, 'too many logins'); throw new ZohoDown('Zoho is not answering (too many logins).') }
  if (!r.ok || !b.access_token) throw new Error(`Zoho refused the refresh token (${b.error ?? r.status}).`)
  const life = Number(b.expires_in ?? 3600)
  return { token: b.access_token as string, life: Number.isFinite(life) ? life : 3600 }
}

/** 20 Dec (fix for the Finance page errors): Zoho lets one refresh token make only 10 access tokens in 10 minutes and answers
    "Access Denied" after that. This function used to make a new one on EVERY call, so opening Finance (several Zoho reads at once)
    twice in a minute, on top of the bank feed and the sales/purchases sync, used them up and the calls failed with HTTP 500.
    Now it uses the same kept token as zoho-bank-feed and zoho-books-sync (zoho_token_cache, service role only) while it has more
    than 5 minutes left, and only then asks Zoho for a new one. When Zoho refuses a new one because too many were asked for, a token
    that another call kept in the meantime is used. */
async function keptToken(svc: Svc, co: Co, c: Cfg): Promise<Tok> {
  const cached = async (): Promise<string | null> => {
    const { data } = await svc.from('zoho_token_cache').select('access_token, expires_at').eq('co', co).maybeSingle()
    const d = data as { access_token?: string; expires_at?: string } | null
    return d?.access_token && d.expires_at && Date.parse(d.expires_at) > Date.now() + 5 * 60_000 ? d.access_token : null
  }
  const get = async (force: boolean, refused?: string): Promise<string> => {
    if (!force) { const t = await cached(); if (t) return t }
    try {
      const { token, life } = await freshToken(c)
      await svc.from('zoho_token_cache').upsert({ co, access_token: token, expires_at: new Date(Date.now() + life * 1000).toISOString() })
      return token
    } catch (e) {
      // Another call may have just kept a new token while this one was refused; use it (never the one Zoho just refused).
      const t = await cached()
      if (t && t !== refused) return t
      throw e
    }
  }
  const tok: Tok = { value: await get(false), renew: async () => { tok.value = await get(true, tok.value) } }
  return tok
}

/** For Connect only: a token for credentials that are not stored yet, so nothing is read from or written to the kept token. */
async function oneOffToken(c: Cfg): Promise<Tok> {
  const tok: Tok = { value: (await freshToken(c)).token, renew: async () => { tok.value = (await freshToken(c)).token } }
  return tok
}

// GET and POST only: this function never updates or deletes anything in Zoho.
// Zoho answers an expired or replaced access token with HTTP 401 (code 57 or 14); then a new token is used and the call is made once more.
async function zoho(c: Cfg, tok: Tok, method: 'GET' | 'POST' | 'PUT', path: string, params: Record<string, string> = {}, body?: unknown) {
  const q = new URLSearchParams({ ...(c.orgId ? { organization_id: c.orgId } : {}), ...params })
  for (let attempt = 0; ; attempt++) {
    const { r, b } = await reach(c, `${HOSTS[c.dc].api}/books/v3${path}?${q}`, {
      method,
      headers: { Authorization: `Zoho-oauthtoken ${tok.value}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (attempt === 0 && (r.status === 401 || b.code === 57 || b.code === 14)) { await tok.renew(); continue }
    if (!r.ok || (typeof b.code === 'number' && b.code !== 0)) throw new Error(`Zoho: ${b.message ?? r.status}`)
    await note(c.health, null)
    return b
  }
}

/** Zoho data: a database write that failed is reported, never swallowed (before, a missing ingest function left "Loaded …" on screen and nothing saved). */
async function saved<T = unknown>(p: PromiseLike<{ data: T; error: { message: string } | null }>, what: string, problems: string[]): Promise<T | null> {
  const { data, error } = await p
  if (error) { if (!problems.some((x) => x.startsWith(what))) problems.push(`${what} (${error.message})`); return null }
  return data
}

/** Same as saved(), but for database functions that return nothing (void): true when the write worked. 16 Dec: Reload said "0 tax mappings, 0 currencies" though all were saved, because void comes back as null. */
async function wrote(p: PromiseLike<{ error: { message: string } | null }>, what: string, problems: string[]): Promise<boolean> {
  const { error } = await p
  if (error) { if (!problems.some((x) => x.startsWith(what))) problems.push(`${what} (${error.message})`); return false }
  return true
}

const BILL_STATUS: Record<string, string> = { draft: 'Draft', open: 'Open', overdue: 'Overdue', partially_paid: 'Part paid', paid: 'Paid', void: 'Void' }
const STATUS: Record<string, string> = { draft: 'Draft', sent: 'Sent', viewed: 'Sent', partially_paid: 'Sent', paid: 'Paid', overdue: 'Overdue', void: 'Void' }

Deno.serve(logged('zoho-invoice', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const svc = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const body = await req.json().catch(() => ({}))
    const action = String(body.action ?? '')
    const auth = req.headers.get('Authorization') ?? ''

    // The hourly job: authorised by the service key or ZOHO_CRON_KEY, never by a user.
    if (action === 'status_sweep') {
      if (!(await cronAllowed(svc, auth))) return fail(401, 'Not allowed.')
      let read = 0
      const problems: string[] = []
      const { data: conns } = await svc.from('zoho_connections').select('tenant_id').eq('connected', true)
      for (const cn of conns ?? []) {
        // kr/022: one company or one invoice that fails never stops the others
        try {
          const co = await companyOf(svc, cn.tenant_id)
          const c = await loadCfg(svc, co)
          if (!c || (await watch(svc, c, cn.tenant_id))) continue
          const tok = await keptToken(svc, co, c)
          const { data: invs } = await svc.from('invoices').select('id, zoho_invoice_id').eq('tenant_id', cn.tenant_id).eq('made_in_erp', true).not('zoho_invoice_id', 'is', null).not('zoho_status', 'in', '("Paid","Void")')
          for (const i of invs ?? []) {
            try {
              const z = await zoho(c, tok, 'GET', `/invoices/${i.zoho_invoice_id}`)
              await svc.rpc('record_zoho_status', { p_id: i.id, p_status: STATUS[String(z.invoice?.status)] ?? 'Draft' })
              read++
            } catch (e) { if (e instanceof ZohoDown) throw e; problems.push(`${i.zoho_invoice_id}: ${e instanceof Error ? e.message : 'error'}`) }
          }
          await svc.from('zoho_connections').update({ last_status_read_at: new Date().toISOString() }).eq('tenant_id', cn.tenant_id)
        } catch (e) { problems.push(e instanceof Error ? e.message : 'error') }
      }
      if (problems.length) console.error('zoho status_sweep:', problems.slice(0, 10).join(' | '))
      return json({ message: `Read ${read} invoice status(es).${problems.length ? ` ${problems.length} could not be read.` : ''}` })
    }

    // kr/022: what waited while Zoho was down. Each one goes through the same rules again, as the person who asked for it (SQL 4007).
    if (action === 'queue_run') {
      if (!(await cronAllowed(svc, auth))) return fail(401, 'Not allowed.')
      let sent = 0
      const { data: rows } = await svc.from('zoho_push_queue').select('ref_id, tenant_id, kind').order('asked_at').limit(200)
      const started = Date.now()
      for (const tenant of [...new Set((rows ?? []).map((q) => String(q.tenant_id)))]) {
        try {
          const co = await companyOf(svc, tenant)
          const c = await loadCfg(svc, co)
          if (!c || (await watch(svc, c, tenant))) continue
          const tok = await keptToken(svc, co, c)
          for (const q of (rows ?? []).filter((x) => x.tenant_id === tenant)) {
            if (Date.now() - started > 60_000) break // the rest goes with the next run, in 5 minutes
            const { data: ctx, error } = await svc.rpc('zoho_queue_begin', { p_id: q.ref_id })
            if (error) throw new Error(error.message)
            const x = ctx as Ctx & { refused?: string; busy?: boolean } | null
            if (!x || x.busy) continue
            if (x.refused) { await svc.rpc('zoho_queue_refused', { p_id: q.ref_id, p_error: x.refused }); continue }
            const r = await locked(svc, String(q.ref_id), x, () => (q.kind === 'bill' ? sendBill : sendInvoice)({ svc, c, tok, co, tenantId: tenant, id: String(q.ref_id), ctx: x, by: async () => x.by ?? null }))
            if (r.ok) { await svc.rpc('zoho_queue_done', { p_id: q.ref_id }); sent++ } else await svc.rpc('zoho_queue_refused', { p_id: q.ref_id, p_error: String((await r.json())?.error ?? 'Zoho refused it.') })
          }
        } catch (e) { console.error('zoho queue_run:', e instanceof Error ? e.message : e) } // Zoho is still down: they keep waiting
      }
      return json({ message: `Sent ${sent} waiting.` })
    }

    // Z4 (UNTESTED LIVE): the nightly money check, same authorisation as the hourly sweep. Read-only on Zoho.
    if (action === 'money_check' && String(body.source ?? '') === 'nightly') {
      if (!(await cronAllowed(svc, auth))) return fail(401, 'Not allowed.')
      const out: string[] = []
      const { data: conns } = await svc.from('zoho_connections').select('tenant_id').eq('connected', true)
      for (const cn of conns ?? []) {
        try {
          const co = await companyOf(svc, cn.tenant_id)
          const c = await loadCfg(svc, co)
          if (!c || (await watch(svc, c, cn.tenant_id))) continue
          out.push(await runMoneyCheck(svc, c, await keptToken(svc, co, c), cn.tenant_id, 'nightly', 'nightly check'))
        } catch (e) { console.error('zoho money_check:', e instanceof Error ? e.message : e); out.push('One company could not be checked.') }
      }
      return json({ message: out.join(' ') || 'No company connected.' })
    }

    if (!auth) return fail(401, 'Sign in first.')
    // Everything below runs as the signed-in person; the database rules run under their identity.
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: companyHeaders(req, { Authorization: auth }) } })
    const { data: tenantId } = await asUser.rpc('auth_tenant_id')
    const { data: role } = await asUser.rpc('auth_role')
    if (!tenantId) return fail(403, 'Sign in first.')
    // 16 Dec: access is Admin + Staff with personal ticks (there is no Finance role now). An Admin may do everything; Staff by tick:
    // acc.zoho.use (push, refresh, bank, bills, contacts), acc.zoho.view (Check now), master.parties.zoho_link.use (contact lookup).
    // Connect, disconnect, test and sync stay Admin only. The database functions below still check the person again.
    const isAdminRole = String(role) === 'admin' || String(role) === 'finance'
    const tick = async (key: string) => isAdminRole || (await asUser.rpc('can', { p_key: key })).data === true
    const noTick = () => fail(403, "You don't have the Zoho tick. Ask an Admin to give it in Users.")
    // 16 Dec (ZF1): live Zoho reads for the Finance screens show money, so they are Admin only (staff never see money).
    if (['bank_balances', 'bank_transactions', 'report'].includes(action) && String(role) !== 'admin') return fail(403, 'Only an Admin can read these figures from Zoho.')
    const needed = action === 'money_check' ? ['acc.zoho.view', 'acc.zoho.use'] : action === 'contacts' ? ['master.parties.zoho_link.use', 'acc.zoho.use'] : action === 'ledger' ? ['cust.statement.view', 'acc.zoho.use'] : ['acc.zoho.use']
    if (!['connect', 'disconnect', 'test', 'sync', 'bank_balances', 'bank_transactions', 'report'].includes(action)) {
      let ok = isAdminRole
      for (const k of needed) if (!ok && (await tick(k))) ok = true
      if (!ok) return noTick()
    }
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
        const tok = await keptToken(svc, co, c)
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
    let down = await watch(svc, c, tenantId as string)
    let kept: Tok | null = null
    if (!down) try { kept = await keptToken(svc, co, c) } catch (e) { if (e instanceof ZohoDown) down = e.message; else throw e }

    if (action === 'push' || action === 'bill') {
      const bill = action === 'bill'
      const id = String((bill ? body.bill_id : body.invoice_id) ?? '')
      // The database decides whether this may happen at all, as the signed-in user (hard rule, role, contact link, one at a time, once only).
      const { data, error } = bill ? await asUser.rpc('zoho_begin_bill', { p_bill: id, p_contact: body.contact_id ?? null }) : await asUser.rpc('zoho_begin_push', { p_id: id })
      if (error) return fail(409, error.message)
      const ctx = data as Ctx
      const uid = async () => (await asUser.auth.getUser()).data.user?.id ?? ''
      try {
        if (!kept) throw new ZohoDown(down ?? 'Zoho is not answering.')
        const tk = kept
        const r = await locked(svc, id, ctx, () => (bill ? sendBill : sendInvoice)({ svc, c, tok: tk, co, tenantId: tenantId as string, id, ctx, by: async () => (await asUser.from('profiles').select('name').eq('id', await uid()).maybeSingle()).data?.name ?? null }))
        if (r.ok) await svc.rpc('zoho_queue_done', { p_id: id })
        return r
      } catch (e) {
        if (!(e instanceof ZohoDown)) throw e
        if (!kept && ctx.lock) await svc.rpc('zoho_push_release', { p_id: id, p_token: ctx.lock })
        const { error: qe } = await svc.rpc('zoho_queue_add', { p_tenant: tenantId, p_kind: bill ? 'bill' : 'invoice', p_id: id, p_again: ctx.mode === 'update', p_contact: body.contact_id ?? null, p_user: await uid(), p_error: e.message })
        if (qe) { console.error('zoho_queue_add:', qe.message); return fail(503, `${e.message} Try again later.`) }
        return json({ queued: true, message: `Zoho is not answering. This ${bill ? 'bill' : 'invoice'} waits and goes by itself when Zoho is back.` })
      }
    }
    if (!kept) return fail(503, down ?? 'Zoho is not answering.')
    const tok = kept

    if (action === 'sync') return json(await loadEverything(svc, c, tok, tenantId as string, co))

    // ZF1 (UNTESTED LIVE). Read-only: every Zoho bank account with its balance, as Zoho shows it now.
    if (action === 'bank_balances') {
      const r = await zoho(c, tok, 'GET', '/bankaccounts')
      const accounts = ((r.bankaccounts ?? []) as Record<string, unknown>[]).filter((a) => a.is_active !== false).map((a) => ({
        account_id: String(a.account_id), name: String(a.account_name ?? ''), type: String(a.account_type ?? ''), currency: String(a.currency_code ?? 'INR'),
        balance: Number(a.balance ?? 0), bank_balance: a.bank_balance == null ? null : Number(a.bank_balance),
      }))
      return json({ accounts, read_at: new Date().toISOString() })
    }

    // ZB1 (UNTESTED LIVE). Read-only: ALL transactions (matched and unmatched) of every active bank account, for a period of at most 100 days.
    // Zoho is asked per account; the dates are applied here as well, so the answer is right whatever the Zoho filter does. Nothing is written.
    if (action === 'bank_transactions') {
      const from = String(body.from ?? ''), to = String(body.to ?? '')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return fail(400, 'Pick a period.')
      if ((Date.parse(to) - Date.parse(from)) / 86400000 > 100) return fail(400, 'Ask for 100 days or less.')
      const accts = ((await zoho(c, tok, 'GET', '/bankaccounts')).bankaccounts ?? []) as Record<string, unknown>[]
      const transactions: Record<string, unknown>[] = []
      for (const a of accts) {
        if (a.is_active === false) continue
        for (let page = 1; page < 6; page++) {
          const r = await zoho(c, tok, 'GET', '/banktransactions', { account_id: String(a.account_id), sort_column: 'date', sort_order: 'D', page: String(page), per_page: '200' })
          const list = (r.banktransactions ?? []) as Record<string, unknown>[]
          for (const x of list) {
            const d = String(x.date ?? '')
            if (d < from || d > to) continue
            transactions.push({
              txn_id: String(x.transaction_id), account_id: String(x.account_id ?? a.account_id), account_name: String(x.account_name ?? a.account_name ?? ''), date: d, amount: Math.abs(Number(x.amount ?? 0)),
              direction: String(x.debit_or_credit ?? 'credit').toLowerCase() === 'debit' ? 'out' : 'in', status: String(x.status ?? '').toLowerCase(),
              description: String(x.description ?? ''), payee: String(x.payee ?? ''), reference: String(x.reference_number ?? ''), currency: String(x.currency_code ?? a.currency_code ?? 'INR'),
            })
          }
          const oldest = list.length ? String(list[list.length - 1].date ?? '') : ''
          if (!(r.page_context as { has_more_page?: boolean } | undefined)?.has_more_page || (oldest && oldest < from)) break
        }
      }
      return json({ transactions, from, to, read_at: new Date().toISOString() })
    }

    // ZF1/ZF2 (UNTESTED LIVE). Read-only: a Zoho report for a period. kinds: pnl (Profit and Loss), balancesheet, cashflow.
    // The answer is the report's top-level sections (name, total, and the lines under each, one level), plus net_profit for pnl,
    // found by its name. Nothing is written anywhere.
    if (action === 'report') {
      const kind = String(body.kind ?? '')
      const from = String(body.from ?? ''), to = String(body.to ?? '')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return fail(400, 'Pick a period.')
      const spec: Record<string, { path: string; params: Record<string, string>; key: string }> = {
        pnl: { path: '/reports/profitandloss', params: { from_date: from, to_date: to, cash_based: 'false' }, key: 'profit_and_loss' },
        balancesheet: { path: '/reports/balancesheet', params: { date: to, cash_based: 'false' }, key: 'balance_sheet' },
        cashflow: { path: '/reports/cashflow', params: { from_date: from, to_date: to }, key: 'cash_flow' },
      }
      const sp = spec[kind]
      if (!sp) return fail(400, 'Unknown report.')
      const r = await zoho(c, tok, 'GET', sp.path, sp.params)
      const num = (v: unknown) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v))
      let list: unknown = r[sp.key]
      if (!Array.isArray(list)) list = Object.values(r).find((v) => Array.isArray(v) && v.length && typeof (v as Record<string, unknown>[])[0] === 'object' && 'name' in ((v as Record<string, unknown>[])[0] ?? {}))
      const sections = ((Array.isArray(list) ? list : []) as Record<string, unknown>[]).map((x) => ({
        name: String(x.name ?? ''), total: num(x.total),
        lines: (Array.isArray(x.account_transactions) ? (x.account_transactions as Record<string, unknown>[]) : []).slice(0, 40).map((y) => ({ name: String(y.name ?? ''), total: num(y.total) })),
      }))
      const net = sections.find((x) => /^net\s*(profit|loss|income)/i.test(x.name.trim()))?.total ?? null
      return json({ kind, from, to, sections, net_profit: kind === 'pnl' ? net : null, read_at: new Date().toISOString() })
    }

    if (action === 'contacts') {
      const gst = String(body.gstin ?? '').trim()
      const r = await zoho(c, tok, 'GET', '/contacts', gst ? { gst_no: gst } : { contact_name_contains: String(body.name ?? '') })
      return json({ contacts: (r.contacts ?? []).slice(0, 10).map((x: Record<string, string>) => ({ contact_id: x.contact_id, contact_name: x.contact_name, gst_no: x.gst_no })) })
    }

    // 1268 (UNTESTED LIVE). Read-only: a party's ledger as Zoho Books holds it, for the Parties > Ledger tab. The database decides first,
    // as the signed-in user, whether this person may see the ledger (Admin, or the Customer statement tick) and which Zoho contact the
    // party is linked to. Then Zoho is only read: invoices and debit notes, credit notes, customer payments, bills, vendor credits and
    // vendor payments of that one contact, plus the contact's own GST treatment and outstanding amounts. Nothing is written anywhere.
    // 19 Dec (change 4): also write-offs, bank charges on customer payments and journal lines of this contact, and unused credits.
    if (action === 'ledger') {
      const { data: led, error: lerr } = await asUser.rpc('party_ledger', { p_party: body.party_id })
      if (lerr) return fail(403, lerr.message)
      const cid = String(((led ?? {}) as { party?: { zoho_contact_id?: string | null } }).party?.zoho_contact_id ?? '')
      if (!cid) return fail(404, 'This party is not linked to a Zoho contact. Link it in the Parties master first.')
      const all = async (path: string, keys: string[], params: Record<string, string>) => {
        const out: Record<string, unknown>[] = []
        for (let page = 1; page <= 10; page++) {
          const r = await zoho(c, tok, 'GET', path, { ...params, page: String(page), per_page: '200' })
          const k = keys.find((x) => Array.isArray(r[x]))
          out.push(...((k ? r[k] : []) as Record<string, unknown>[]))
          if (!(r.page_context as { has_more_page?: boolean } | undefined)?.has_more_page) break
        }
        return out
      }
      const live = (x: Record<string, unknown>) => !['draft', 'void'].includes(String(x.status ?? '').toLowerCase())
      // INR: the base-currency figure when Zoho gives it, else the document total at its own rate
      const inr = (x: Record<string, unknown>, tot: string, bcy: string) => {
        const b = Number(x[bcy]); if (x[bcy] != null && !Number.isNaN(b)) return Math.round(b * 100) / 100
        const rate = Number(x.exchange_rate) || 1
        return Math.round(Number(x[tot] ?? 0) * rate * 100) / 100
      }
      const str = (v: unknown) => (v == null || v === '' ? null : String(v))
      const num = (v: unknown) => (v == null || v === '' || Number.isNaN(Number(v)) ? 0 : Number(v))
      // 19 Dec (change 4): each line also carries its Zoho id (zid) and Zoho's reference number (alt_ref), so the screen can pair it
      // with the ERP line; write-offs, bank charges and journals tagged to this contact are listed too.
      const doc = (kind: string, x: Record<string, unknown>, no: string, idKey: string, tot = 'total', bcy = 'bcy_total') => ({
        kind, date: String(x.date ?? '').slice(0, 10), ref: String(x[no] ?? kind), booking: (x.reference_number as string) || null,
        currency: String(x.currency_code ?? 'INR'), amount: Number(x[tot] ?? 0), amount_inr: inr(x, tot, bcy), utr: null as string | null,
        zid: str(x[idKey]), alt_ref: str(x.reference_number), note: null as string | null, side: null as string | null,
      })
      const rate = (x: Record<string, unknown>) => Number(x.exchange_rate) || 1
      const contact = ((await zoho(c, tok, 'GET', `/contacts/${cid}`)).contact ?? {}) as Record<string, unknown>
      const [invs, cns, cps, bills, vcs, vps] = await Promise.all([
        all('/invoices', ['invoices'], { customer_id: cid }),
        all('/creditnotes', ['creditnotes'], { customer_id: cid }),
        all('/customerpayments', ['customerpayments'], { customer_id: cid }),
        all('/bills', ['bills'], { vendor_id: cid }),
        all('/vendorcredits', ['vendor_credits', 'vendorcredits'], { vendor_id: cid }),
        all('/vendorpayments', ['vendorpayments'], { vendor_id: cid }),
      ])
      const warnings: string[] = []
      const liveInvs = invs.filter(live)
      // A customer payment: the customer is credited the amount plus any TDS withheld; Zoho books bank charges apart, so they get
      // their own line (the screen folds them back in when the ERP holds the full amount). Unused amount stays a note.
      const receipts = cps.flatMap((x) => {
        const r = rate(x)
        const tds = num(x.tax_amount_withheld)
        const bank = num(x.bank_charges)
        const gross = num(x.amount) + tds
        const base = doc('Receipt', x, 'payment_number', 'payment_id', 'amount', 'bcy_amount')
        const unused = num(x.unused_amount)
        const notes = [tds ? `TDS ${tds.toFixed(2)}` : '', unused ? `Unused ${unused.toFixed(2)}` : ''].filter(Boolean).join(' · ') || null
        const lines = [{ ...base, booking: null, utr: (x.reference_number as string) || null, amount: gross - bank, amount_inr: Math.round((gross - bank) * r * 100) / 100, note: notes }]
        if (bank) lines.push({ ...base, kind: 'Bank charges', booking: null, utr: null, amount: bank, amount_inr: Math.round(bank * r * 100) / 100, note: 'Bank charges on this payment' })
        return lines
      })
      const writeOffs = liveInvs.filter((x) => num(x.write_off_amount) > 0).map((x) => ({
        ...doc('Write-off', x, 'invoice_number', 'invoice_id'), amount: num(x.write_off_amount), amount_inr: Math.round(num(x.write_off_amount) * rate(x) * 100) / 100,
        note: `Written off on ${String(x.invoice_number ?? 'the invoice')}`,
      }))
      // Journals: the list cannot say which lines belong to this contact, so the detail of each is read (newest 40), and only lines
      // tagged to this contact on a receivable or payable account count. Anything else Zoho holds shows in the balance gap.
      const journals: ReturnType<typeof doc>[] = []
      try {
        const seen = new Map<string, Record<string, unknown>>()
        let listed = 0
        for (const k of ['customer_id', 'vendor_id']) {
          try { for (const j of await all('/journals', ['journals'], { [k]: cid })) if (j.journal_id) seen.set(String(j.journal_id), j); listed++ } catch { /* the other filter may still work */ }
        }
        if (!listed) throw new Error('Zoho did not list journals for this contact')
        const list = [...seen.values()].sort((x, y) => String(y.journal_date ?? '').localeCompare(String(x.journal_date ?? '')))
        if (list.length > 40) warnings.push(`Zoho has ${list.length} journals for this contact; the newest 40 are listed.`)
        for (const j of list.slice(0, 40)) {
          const d = ((await zoho(c, tok, 'GET', `/journals/${j.journal_id}`)).journal ?? {}) as Record<string, unknown>
          if (['draft', 'void'].includes(String(d.status ?? '').toLowerCase())) continue
          const r = rate(d)
          for (const l of (d.line_items ?? []) as Record<string, unknown>[]) {
            if (String(l.customer_id ?? l.vendor_id ?? l.contact_id ?? '') !== cid) continue
            const acct = `${String(l.account_type ?? '')} ${String(l.account_name ?? '')}`
            if (acct.trim() && !/receivable|payable/i.test(acct)) continue
            const amt = num(l.amount)
            const bcy = l.bcy_amount != null ? num(l.bcy_amount) : Math.round(amt * r * 100) / 100
            if (!bcy) continue
            journals.push({
              kind: 'Journal', date: String(d.journal_date ?? '').slice(0, 10), ref: String(d.entry_number ?? 'Journal'), booking: null,
              currency: String(d.currency_code ?? 'INR'), amount: amt, amount_inr: Math.abs(bcy), utr: null, zid: str(d.journal_id), alt_ref: str(d.reference_number),
              note: [str(l.account_name), str(l.description ?? d.notes)].filter(Boolean).join(' · ') || null,
              side: String(l.debit_or_credit ?? '').toLowerCase() === 'debit' ? 'Dr' : 'Cr',
            })
          }
        }
      } catch (e) { warnings.push(`Zoho journals could not be read: ${(e as Error).message}`) }
      const docs = [
        ...liveInvs.map((x) => doc(/debit/i.test(String(x.invoice_type ?? x.type ?? '')) ? 'Debit note' : 'Sales invoice', x, 'invoice_number', 'invoice_id')),
        ...writeOffs,
        ...cns.filter(live).map((x) => doc('Credit note', x, 'creditnote_number', 'creditnote_id')),
        ...receipts,
        ...bills.filter(live).map((x) => doc('Vendor bill', x, 'bill_number', 'bill_id')),
        ...vcs.filter(live).map((x) => doc('Vendor credit', x, 'vendor_credit_number', 'vendor_credit_id')),
        ...vps.map((x) => ({ ...doc('Payment made', x, 'payment_number', 'payment_id', 'amount', 'bcy_amount'), utr: (x.reference_number as string) || null, booking: null })),
        ...journals,
      ].filter((d) => d.date && d.amount_inr)
      const n = (v: unknown) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v))
      const bcyFirst = (k: string) => n(contact[`${k}_bcy`]) ?? n(contact[k])
      return json({
        docs, read_at: new Date().toISOString(), warnings,
        contact: { name: contact.contact_name ?? null, gst_treatment: contact.gst_treatment ?? null, gst_no: contact.gst_no ?? null, currency: contact.currency_code ?? null,
          outstanding_receivable: bcyFirst('outstanding_receivable_amount'), outstanding_payable: bcyFirst('outstanding_payable_amount'),
          unused_credits_receivable: bcyFirst('unused_credits_receivable_amount'), unused_credits_payable: bcyFirst('unused_credits_payable_amount') },
      })
    }

    // "Check now": anyone the database lets read the Zoho check (Admin, or the Zoho tick) may run it. Read-only on Zoho.
    if (action === 'money_check') {
      const { error: gate } = await asUser.rpc('zoho_check_summary')
      if (gate) return fail(403, 'You are not allowed to run the Zoho check.')
      const { data: me3 } = await asUser.from('profiles').select('name').eq('id', (await asUser.auth.getUser()).data.user?.id ?? '').maybeSingle()
      return json({ message: await runMoneyCheck(svc, c, tok, tenantId as string, 'manual', me3?.name ?? 'user') })
    }

    // Z5 (UNTESTED LIVE). Read the bank lines Zoho still shows as unmatched and let the database propose ERP invoices. Read-only on Zoho.
    if (action === 'bank_sync') {
      const { error: gate } = await asUser.rpc('zoho_bank_queue')
      if (gate) return fail(403, 'You are not allowed to match bank lines.')
      return json({ message: await readBankLines(svc, c, tok, tenantId as string) })
    }

    // 1163 (UNTESTED LIVE). Read the vendor bills Zoho holds and let the database SUGGEST the booking for each (line booking number or BL).
    // Read-only on Zoho: nothing is created, changed or matched there. A person confirms each suggestion in the ERP.
    if (action === 'bills_sync') {
      const { error: gate } = await asUser.rpc('zoho_bill_feed_queue')
      if (gate) return fail(403, 'You are not allowed to match Zoho bills.')
      return json({ message: await readBills(svc, c, tok, tenantId as string) })
    }

    // Z5 (UNTESTED LIVE). The ONE place a payment is written into Zoho: one approved match, on the user's own click.
    // Zoho is asked again first (line still unmatched, invoice issued, balance enough); if anything differs nothing is written.
    if (action === 'bank_write') {
      const { data: w, error: werr } = await asUser.rpc('zoho_begin_bank_write', { p_match: body.match_id })
      if (werr) return fail(409, werr.message)
      const x = w as { txn_id: string; account_id: string; date: string; amount: number; reference: string | null; zoho_invoice_id: string; invoice_no: string }
      const stop = async (msg: string) => { await svc.rpc('record_bank_write', { p_match: body.match_id, p_payment_id: null, p_error: msg }); return fail(409, msg) }
      try {
        const txn = (await zoho(c, tok, 'GET', `/banktransactions/${x.txn_id}`)).banktransaction as Record<string, unknown> | undefined
        const tst = String(txn?.status ?? '').toLowerCase()
        if (!txn || (tst && tst !== 'uncategorized')) return await stop(`Zoho no longer shows this bank line as unmatched (${tst || 'not found'}). Nothing was written.`)
        const inv = (await zoho(c, tok, 'GET', `/invoices/${x.zoho_invoice_id}`)).invoice as Record<string, unknown> | undefined
        const ist = String(inv?.status ?? '').toLowerCase()
        if (!inv || ['draft', 'void'].includes(ist)) return await stop(`Zoho shows invoice ${x.invoice_no} as "${ist || 'missing'}". Nothing was written.`)
        if (Number(inv.balance) + 0.005 < Number(x.amount)) return await stop(`Zoho shows only ${inv.balance} due on ${x.invoice_no}, less than the bank line. Nothing was written.`)
        const r = await zoho(c, tok, 'POST', `/banktransactions/uncategorized/${x.txn_id}/categorize/customerpayments`, {}, {
          transaction_type: 'customer_payment', date: x.date, amount: x.amount, customer_id: inv.customer_id, reference_number: x.reference ?? undefined,
          invoices: [{ invoice_id: x.zoho_invoice_id, amount_applied: x.amount }],
        })
        const pid = String((r as { payment?: { payment_id?: string }; customerpayment?: { payment_id?: string } }).payment?.payment_id ?? (r as { customerpayment?: { payment_id?: string } }).customerpayment?.payment_id ?? x.txn_id)
        await svc.rpc('record_bank_write', { p_match: body.match_id, p_payment_id: pid, p_error: null })
        return json({ message: `Written to Zoho: INR ${x.amount} against ${x.invoice_no}.` })
      } catch (e) {
        const m = e instanceof Error ? e.message : 'Zoho call failed'
        await svc.rpc('record_bank_write', { p_match: body.match_id, p_payment_id: null, p_error: m })
        return fail(502, `${m}. If you are unsure whether Zoho took it, press Check bank lines; a line Zoho no longer lists as unmatched was matched there.`)
      }
    }

    // F153 (SQL 3305, NOT TRIED AGAINST THE REAL ZOHO YET). A payment already recorded here is put into Zoho too, on a person's press: the bank line, with every
    // invoice it paid and the TDS on each. Zoho is asked again first; if the line or an invoice differs, nothing is written.
    if (action === 'payment_write') {
      const { data: w, error: werr } = await asUser.rpc('zoho_payment_begin', { p_receipt: body.receipt_id })
      if (werr) return fail(409, werr.message)
      const x = w as { id: string; txn_id: string; date: string; amount: number; reference: string | null; items: { invoice_id: string; invoice_no: string; amount: number; tds: number }[] }
      const done = (pid: string | null, err: string | null) => svc.rpc('zoho_payment_done', { p_id: x.id, p_payment_id: pid, p_error: err })
      const stop = async (msg: string) => { await done(null, msg); return fail(409, msg) }
      let asked = false
      try {
        const txn = (await zoho(c, tok, 'GET', `/banktransactions/${x.txn_id}`)).banktransaction as Record<string, unknown> | undefined
        const tst = String(txn?.status ?? '').toLowerCase()
        if (!txn || (tst && tst !== 'uncategorized') || Math.abs(Number(txn.amount ?? 0) - Number(x.amount)) > 0.005) return await stop('Zoho no longer shows this bank line as open. Nothing was written.')
        let customer = ''
        for (const it of x.items) {
          const inv = (await zoho(c, tok, 'GET', `/invoices/${it.invoice_id}`)).invoice as Record<string, unknown> | undefined
          const st = String(inv?.status ?? '').toLowerCase()
          if (!inv || ['draft', 'void'].includes(st)) return await stop(`Zoho shows ${it.invoice_no} as "${st || 'missing'}". Nothing was written.`)
          if (Number(inv.balance) + 0.005 < Number(it.amount) + Number(it.tds)) return await stop(`Zoho shows only ${inv.balance} open on ${it.invoice_no}, less than this payment. It may be entered there already. Nothing was written.`)
          if (customer && customer !== String(inv.customer_id)) return await stop('These invoices are for more than one customer in Zoho. Enter this payment there by hand. Nothing was written.')
          customer = String(inv.customer_id)
        }
        asked = true
        const r = await zoho(c, tok, 'POST', `/banktransactions/uncategorized/${x.txn_id}/categorize/customerpayments`, {}, {
          customer_id: customer, date: x.date, amount: x.amount, payment_mode: 'banktransfer', reference_number: x.reference || undefined,
          invoices: x.items.map((it) => ({ invoice_id: it.invoice_id, amount_applied: it.amount, ...(Number(it.tds) > 0 ? { tax_amount_withheld: it.tds } : {}) })),
        })
        const pay = ((r as { payment?: { payment_id?: string } }).payment ?? (r as { customerpayment?: { payment_id?: string } }).customerpayment)?.payment_id
        await done(String(pay ?? x.txn_id), null)
        return json({ message: `Recorded in Zoho: ${x.amount} on ${x.items.map((i) => i.invoice_no).join(', ')}.` })
      } catch (e) {
        const m = e instanceof Error ? e.message : 'Zoho call failed'
        // Zoho answered with a refusal: nothing was written. No answer after asking: it may have been written, so it stays "being put in Zoho" and is not sent twice.
        if (!asked || (/^Zoho/i.test(m) && !/^Zoho: 5\d\d$/.test(m))) { await done(null, m); return fail(502, m) }
        return fail(502, 'Zoho did not answer. Look in Zoho whether the payment is there before anything else.')
      }
    }

    if (action === 'refresh') {
      const { data: inv } = await asUser.from('invoices').select('id, zoho_invoice_id').eq('id', body.invoice_id).maybeSingle()
      if (!inv?.zoho_invoice_id) return fail(404, 'That invoice is not in Zoho.')
      const z = await zoho(c, tok, 'GET', `/invoices/${inv.zoho_invoice_id}`)
      const st = STATUS[String(z.invoice?.status)] ?? 'Draft'
      await svc.rpc('record_zoho_status', { p_id: inv.id, p_status: st })
      return json({ message: `Zoho status: ${st}.` })
    }

    return fail(400, 'Unknown action.')
  } catch (e) {
    return fail(e instanceof ZohoDown ? 503 : 500, e instanceof Error ? e.message : 'Zoho call failed')
  }
}))

/** What the database gave for one push (zoho_begin_push, zoho_begin_bill): the rules are checked and this push holds the lock. */
interface Ctx { lock?: string; invoice?: Record<string, unknown>; bill?: Record<string, unknown>; lines: Record<string, unknown>[]; zoho_contact_id: string; ship: Record<string, unknown>; mode?: string; zoho_invoice_id?: string; by?: string | null }
interface Send { svc: Svc; c: Cfg; tok: Tok; co: Co; tenantId: string; id: string; ctx: Ctx; by: () => Promise<string | null> }

/** Runs one push and gives the lock back. When Zoho may hold the draft while the ERP does not know it, the lock stays its 3 minutes: the next push then finds the draft in Zoho by its number and links it. */
async function locked(svc: Svc, id: string, ctx: Ctx, run: () => Promise<Response>): Promise<Response> {
  let keep = false
  try { return await run() } catch (e) { keep = !!ctx.lock && making.has(ctx.lock) && (e instanceof ZohoDown || e instanceof NotKept); throw e } finally {
    if (ctx.lock) { making.delete(ctx.lock); if (!keep) await svc.rpc('zoho_push_release', { p_id: id, p_token: ctx.lock }) }
  }
}
/** The locks of pushes that have started to write in Zoho. */
const making = new Set<string>()
/** Right before writing in Zoho: only the push that still holds the lock goes on. */
async function hold(svc: Svc, id: string, ctx: Ctx) {
  if (!ctx.lock) return
  const { data, error } = await svc.rpc('zoho_push_hold', { p_id: id, p_token: ctx.lock })
  if (error || data !== true) throw new Error('Another push of this one is running. Nothing was sent.')
  making.add(ctx.lock)
}
/** Zoho's number goes on the ERP record before anything is answered; tried twice, and never lost without a word. */
async function record(svc: Svc, fn: string, args: Record<string, unknown>, no: string) {
  for (let i = 0; i < 2; i++) { if (!(await svc.rpc(fn, args)).error) return }
  throw new NotKept(`Zoho has it as ${no}, but the ERP could not save that number. Press again in a few minutes: it is linked, not made twice.`)
}

async function sendInvoice({ svc, c, tok, co, tenantId, id, ctx, by }: Send): Promise<Response> {
  const inv = ctx.invoice!
  const lines = ctx.lines
  const erpRef = String(inv.erp_ref)

  // Z3 (UNTESTED LIVE). mode "update" = "Push again": the ERP invoice is already in Zoho as a draft. Zoho itself is asked first; only a draft is ever updated.
  const mode = String((ctx as { mode?: string }).mode ?? 'create')
  const zInvId = (ctx as { zoho_invoice_id?: string }).zoho_invoice_id
  const ship = ((ctx as { ship?: Record<string, unknown> }).ship ?? {}) as Record<string, unknown>
  let z: Record<string, string> | undefined
  if (mode === 'update') {
    const cur = (await zoho(c, tok, 'GET', `/invoices/${zInvId}`)).invoice as Record<string, string> | undefined
    if (String(cur?.status ?? '').toLowerCase() !== 'draft') return fail(409, `Zoho shows this invoice as "${cur?.status ?? 'unknown'}". Only a draft is updated from here; use a credit note instead.`)
  } else {
    const found = await zoho(c, tok, 'GET', '/invoices', { reference_number: erpRef })
    z = (found.invoices ?? [])[0] as Record<string, string> | undefined
    // F58: an invoice made in Zoho by hand has no reference; one with our own number is the same invoice when customer and amount agree, else nothing is sent
    if (!z) {
      const byNo = await zoho(c, tok, 'GET', '/invoices', { invoice_number: erpRef })
      const same = ((byNo.invoices ?? []) as Record<string, unknown>[]).find((x) => String(x.invoice_number ?? '').trim().toUpperCase() === erpRef.trim().toUpperCase() && String(x.status) !== 'void')
      if (same) {
        const want = Number(inv.ff_shipment_id ? inv.total_inr ?? inv.grand_total : inv.grand_total)
        if (String(same.customer_id) !== String((ctx as { zoho_contact_id: string }).zoho_contact_id) || Math.abs(Number(same.total) - want) > 1) {
          return fail(409, `Zoho already has ${erpRef}, for ${same.customer_name ?? 'another customer'} and ${same.total}. Correct it in Zoho first. Nothing was sent.`)
        }
        z = same as unknown as Record<string, string>
      }
    }
  }
  if (!z) {
    const { data: maps } = await svc.from('zoho_mappings').select('kind, key, zoho_id').eq('tenant_id', tenantId)
    const m = (k: string, key: string) => maps?.find((x) => x.kind === k && x.key === key)?.zoho_id
    const col = co === 'RKS' ? 'zoho_item_id_rks' : 'zoho_item_id_kinetic'
    const ids = lines.map((l) => l.item_id).filter(Boolean)
    const { data: items } = await svc.from('invoice_items').select(`id, name, ${col}`).in('id', ids as string[])
    const rksInr = !!inv.ff_shipment_id // RKS invoices are pushed in INR (C8)
    // 17 Dec: the bill-to party's GST treatment (Parties master, SQL 1268) goes to Zoho with the invoice; blank = Zoho keeps the contact's own
    const { data: pt } = await svc.from('parties').select('gst_treatment').eq('id', String(inv.party_id ?? '')).maybeSingle()
    const gstTreat = (pt as { gst_treatment?: string | null } | null)?.gst_treatment ?? null
    const sez = gstTreat === 'business_sez' || gstTreat === 'sez_developer'
    const lineItems = []
    for (const l of lines) {
      const it = items?.find((x) => x.id === l.item_id) as Record<string, string> | undefined
      const zid = it?.[col]
      if (!zid) return fail(409, `The item "${it?.name ?? l.particulars}" has no Zoho item id for ${co}. Run Reload (Settings > Zoho).`)
      const treat = String(inv.tax_treatment)
      const gst = Number(l.gst_rate)
      // an SEZ line at 0% is a zero-rated supply under LUT: no Zoho tax on the line
      const noTax = treat === 'ZERO_RATED_LUT' || (sez && gst === 0)
      const taxId = noTax ? undefined : m('tax', treat === 'IGST' ? `IGST${gst}` : `GST${gst}`)
      if (!noTax && !taxId) return fail(409, `No Zoho tax is mapped for ${treat === 'IGST' ? 'IGST' : 'GST'} ${gst}%. Run Reload.`)
      const qty = Number(l.qty)
      // 17 Dec: a name changed on this invoice only goes to Zoho as the line's name; the Zoho item and the ERP item master keep theirs
      const nm = String(l.particulars ?? '').trim()
      const ownName = nm && nm !== String(it?.name ?? '').trim() ? { name: nm } : {}
      if (rksInr) {
        // RKS (C8): a Zoho invoice has ONE currency, so it goes in as an INR invoice. Each line is converted at its own rate; the original currency and rate stay in the line description.
        const inrAmt = l.inr_amount != null ? Number(l.inr_amount) : Math.round(Number(l.amount) * (inv.currency === 'INR' ? 1 : Number(inv.fx_rate)) * 100) / 100
        const pct = Number(l.discount_pct) || 0
        const orig = String(l.currency) !== 'INR' ? `${l.currency} ${Number(l.rate).toFixed(2)} x ${qty} @ ${Number(l.ex_rate)} INR` : ''
        const desc = [l.narration, orig].filter(Boolean).join(' | ')
        lineItems.push({ item_id: zid, ...ownName, description: desc || undefined, quantity: qty, rate: qty ? Math.round((inrAmt / qty) * 10000) / 10000 : 0, discount: Math.round(inrAmt * pct) / 100, ...(taxId ? { tax_id: taxId } : {}), unit: l.uom })
      } else {
        lineItems.push({ item_id: zid, ...ownName, description: l.narration ?? undefined, quantity: qty, rate: qty ? Number(l.amount) / qty : 0, discount: Number(l.discount) || 0, ...(taxId ? { tax_id: taxId } : {}), unit: l.uom })
      }
    }
    const curId = rksInr ? undefined : m('currency', String(inv.currency))
    const payload: Record<string, unknown> = {
      customer_id: (ctx as { zoho_contact_id: string }).zoho_contact_id, date: inv.invoice_date, due_date: inv.due_date ?? inv.invoice_date, reference_number: erpRef,
      line_items: lineItems, notes: [ship.booking_ref ? `Booking ${ship.booking_ref}` : '', inv.notes ?? ''].filter(Boolean).join('\n') || undefined, ...(curId ? { currency_id: curId } : {}), ...(!rksInr && inv.currency !== 'INR' ? { exchange_rate: Number(inv.fx_rate) } : {}),
    }
    // Custom fields only where an Admin stored the Zoho field id (Settings); a field with no mapping is not sent. Payment terms are on hold and not sent.
    if (gstTreat) {
      payload.gst_treatment = gstTreat
      if (gstTreat !== 'overseas' && gstTreat !== 'consumer' && gstTreat !== 'business_none' && inv.party_gstin) payload.gst_no = String(inv.party_gstin)
    }
    const cf = (key: string, value: unknown) => { const id = m('custom_field', key); return id && value != null && String(value) !== '' ? [{ customfield_id: id, value: String(value) }] : [] }
    const fields = [...cf('booking_number', ship.booking_ref), ...cf('direction', ship.booking_type ?? ship.mode), ...cf('containers', ship.containers), ...cf('pol', ship.pol ?? ship.origin), ...cf('pod', ship.fpod ?? ship.destination)]
    if (fields.length) payload.custom_fields = fields
    // POST creates a DRAFT; PUT (only after Zoho was just seen showing Draft) updates that same draft. Nothing here sends, issues or deletes anything.
    // 17 Dec: an RKS tax invoice keeps its ERP number in Zoho too (RKS2627056 ...), so Zoho's own auto number is not used for it
    const ownNo = /^RKS\d{7,}$/.test(erpRef)
    if (ownNo) payload.invoice_number = erpRef
    const q: Record<string, string> = ownNo ? { ignore_auto_number_generation: 'true' } : {}
    await hold(svc, id, ctx)
    z = mode === 'update' ? (await zoho(c, tok, 'PUT', `/invoices/${zInvId}`, q, payload)).invoice : (await zoho(c, tok, 'POST', '/invoices', q, payload)).invoice
  }
  await record(svc, 'record_zoho_push', { p_id: id, p_zoho_id: z!.invoice_id, p_zoho_number: z!.invoice_number, p_status: STATUS[String(z!.status)] ?? 'Draft', p_by: await by() }, z!.invoice_number)
  return json({ message: mode === 'update' ? `Zoho draft ${z!.invoice_number} updated.` : `${STATUS[String(z!.status)] === 'Draft' || !z!.status ? 'Saved as a draft in' : 'Linked to the invoice already in'} Zoho (${z!.invoice_number}).` })
}

// Z3 (UNTESTED LIVE): a DRAFT BILL for an approved vendor / line / CFS bill, only on the user's click. Reference = the booking number. One draft per bill.
async function sendBill({ svc, c, tok, co, tenantId, id, ctx, by }: Send): Promise<Response> {
  const x = ctx
  const bill = x.bill!
  const bno = String(bill.vendor_invoice_no ?? bill.bill_no)
  const found = await zoho(c, tok, 'GET', '/bills', { bill_number: bno })
  let zb = ((found.bills ?? []) as Record<string, string>[]).find((b) => String(b.vendor_id) === x.zoho_contact_id)
  let attach = ''
  if (!zb) {
    const { data: maps } = await svc.from('zoho_mappings').select('kind, key, zoho_id').eq('tenant_id', tenantId).eq('kind', 'custom_field')
    const col = co === 'RKS' ? 'zoho_item_id_rks' : 'zoho_item_id_kinetic'
    const ids = x.lines.map((l) => l.item_id).filter(Boolean)
    const { data: items } = ids.length ? await svc.from('invoice_items').select(`id, name, ${col}`).in('id', ids as string[]) : { data: [] }
    const { data: costs } = await svc.from('zoho_item_cost_accounts').select('zoho_item_id, account_id').eq('tenant_id', tenantId).eq('status', 'Approved')
    const fx = Number(bill.fx_rate) || 1
    const lineItems: Record<string, unknown>[] = []
    for (const l of x.lines) {
      const it = (items ?? []).find((i: Record<string, string>) => i.id === l.item_id) as Record<string, string> | undefined
      const zid = it?.[col]
      const acc = (costs ?? []).find((k) => k.zoho_item_id === zid)?.account_id
      if (!acc) return fail(409, `The cost account for "${l.item_name}" is not approved yet. An Admin approves it under Settings > Zoho > links and clean-up.`)
      lineItems.push({ account_id: acc, description: [l.item_name, l.narration].filter(Boolean).join(' - '), rate: Math.round(Number(l.amount) * (String(l.currency) === 'USD' ? fx : 1) * 100) / 100, quantity: 1 })
    }
    if (!lineItems.length) return fail(409, 'This bill has no priced lines to send.')
    const cfm = (key: string) => maps?.find((q) => q.key === key)?.zoho_id
    const fields = [['booking_number', x.ship.booking_ref], ['direction', x.ship.booking_type ?? x.ship.mode], ['containers', x.ship.containers], ['pol', x.ship.pol ?? x.ship.origin], ['pod', x.ship.fpod ?? x.ship.destination]]
      .filter(([k, v]) => cfm(String(k)) && v != null && String(v) !== '').map(([k, v]) => ({ customfield_id: cfm(String(k)), value: String(v) }))
    const payload: Record<string, unknown> = { vendor_id: x.zoho_contact_id, bill_number: bno, date: bill.bill_date, due_date: bill.due_date ?? bill.bill_date, reference_number: x.ship.booking_ref, line_items: lineItems, notes: `Booking ${x.ship.booking_ref}`, ...(fields.length ? { custom_fields: fields } : {}) }
    // POST /bills creates a DRAFT; nothing here approves, issues or pays it.
    await hold(svc, id, ctx)
    zb = (await zoho(c, tok, 'POST', '/bills', {}, payload)).bill as Record<string, string>
    // The vendor's invoice file, when there is one. A failure here does not undo the draft; it is reported.
    if (bill.upload_path) {
      try {
        const dl = await svc.storage.from('ff-doc-files').download(String(bill.upload_path))
        if (dl.error || !dl.data) throw new Error(dl.error?.message ?? 'file not found')
        const fd = new FormData()
        fd.append('attachment', dl.data, String(bill.upload_path).split('/').pop() ?? 'vendor-invoice')
        const q = new URLSearchParams({ ...(c.orgId ? { organization_id: c.orgId } : {}) })
        const ar = await fetch(`${HOSTS[c.dc].api}/books/v3/bills/${zb.bill_id}/attachment?${q}`, { method: 'POST', headers: { Authorization: `Zoho-oauthtoken ${tok.value}` }, body: fd, signal: AbortSignal.timeout(30_000) })
        attach = ar.ok ? 'File attached.' : `The file could not be attached (${ar.status}).`
      } catch (e) { attach = `The file could not be attached (${e instanceof Error ? e.message : 'error'}).` }
    }
  }
  await record(svc, 'record_zoho_bill', { p_bill: id, p_zoho_id: zb!.bill_id, p_number: zb!.bill_number, p_status: BILL_STATUS[String(zb!.status)] ?? 'Draft', p_by: await by(), p_attachment_note: attach || null }, zb!.bill_number)
  return json({ message: `Saved as a draft bill in Zoho (${zb!.bill_number}). ${attach}`.trim() })
}

/**
 * The scheduled jobs (hourly status sweep, nightly money check) are allowed with the service key, the ZOHO_CRON_KEY edge secret,
 * or the zoho_cron_key held in Supabase Vault (the same Vault entry the database cron sends). Keeping the key in Vault means the
 * database and this function read one value and nobody has to copy it into an edge secret by hand. Compared in constant time.
 */
async function cronAllowed(svc: Svc, auth: string): Promise<boolean> {
  const key = auth.replace(/^Bearer\s+/i, '').trim()
  if (!key) return false
  const same = (a: string, b: string) => {
    if (!a || !b || a.length !== b.length) return false
    let d = 0
    for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
    return d === 0
  }
  if (same(key, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '') || same(key, Deno.env.get('ZOHO_CRON_KEY') ?? '')) return true
  const { data } = await svc.rpc('zoho_secret_get', { p_name: 'zoho_cron_key' })
  return same(key, String(data ?? ''))
}

async function companyOf(svc: ReturnType<typeof createClient>, tenantId: string): Promise<Co> {
  const { data } = await svc.from('company_settings').select('legal_name').eq('tenant_id', tenantId).maybeSingle()
  const name = String(data?.legal_name ?? '')
  if (/^rks/i.test(name)) return 'RKS'
  if (/^kinetic/i.test(name)) return 'KINETIC'
  // 17 Dec: every other company (Fedrex, and any added later) gets its own slot from its tenant id. Before, all of them were
  // 'KINETIC' and would have read, overwritten or deleted Kinetic's Zoho logins.
  return 'T' + tenantId.replace(/[^0-9a-f]/gi, '').slice(0, 8).toUpperCase()
}

/** Taxes, currencies, items and contacts, read from Zoho and matched into the ERP. Returns the figures for the result screen. */
async function loadEverything(svc: Svc, c: Cfg, tok: Tok, tenantId: string, co: Co) {
  let taxes = 0, currencies = 0, itemsMatched = 0, itemsTotal = 0, contactsMatched = 0, contactsUnmatched = 0
  const problems: string[] = []
  for (const t of (await zoho(c, tok, 'GET', '/settings/taxes')).taxes ?? []) {
    const pct = Number(t.tax_percentage)
    const name = String(t.tax_name ?? '').toUpperCase()
    if (pct !== 5 && pct !== 18) continue
    const key = name.includes('IGST') ? `IGST${pct}` : t.tax_type === 'tax_group' || name.includes('GST') ? `GST${pct}` : null
    if (key && (await wrote(svc.rpc('record_zoho_mapping', { p_tenant: tenantId, p_kind: 'tax', p_key: key, p_zoho_id: t.tax_id, p_name: t.tax_name }), 'tax mappings', problems))) taxes++
  }
  for (const cu of (await zoho(c, tok, 'GET', '/settings/currencies')).currencies ?? []) {
    if (['INR', 'USD'].includes(cu.currency_code) && (await wrote(svc.rpc('record_zoho_mapping', { p_tenant: tenantId, p_kind: 'currency', p_key: cu.currency_code, p_zoho_id: cu.currency_id, p_name: cu.currency_name }), 'currency mappings', problems))) currencies++
  }
  // Items (UNTESTED LIVE, Z2): name, SAC and unit only, never a rate. RKS's ids came from the workbook, so they are CONFIRMED against Zoho.
  // KR7 (SQL 1276): every other company (Kinetic) takes its whole Invoice Items list from its own Zoho: zoho_ingest_items adds, renames and retires them.
  const zItems = new Map<string, string>()
  const zIds = new Set<string>()
  const itemRows: Record<string, unknown>[] = []
  for (let page = 1; page < 50; page++) {
    const r = await zoho(c, tok, 'GET', '/items', { page: String(page), per_page: '200' })
    for (const it of r.items ?? []) {
      zItems.set(String(it.name).trim().toLowerCase(), it.item_id); zIds.add(String(it.item_id))
      itemRows.push({ item_id: it.item_id, name: it.name, tax_percentage: it.tax_percentage ?? null, sku: it.sku ?? null, sac: it.hsn_or_sac ?? null, unit: it.unit ?? null, status: it.status ?? null, purchase_account_id: it.purchase_account_id ?? null, purchase_account_name: it.purchase_account_name ?? null })
    }
    if (!r.page_context?.has_more_page) break
  }
  await saved(svc.rpc('zoho_ingest_items', { p_tenant: tenantId, p_company: co.toLowerCase(), p_rows: itemRows, p_full: true }), 'items', problems)
  const { data: mine } = await svc.from('invoice_items').select('id, name, zoho_item_id_rks, zoho_item_id_kinetic').eq('tenant_id', tenantId).eq('active', true) // KR7: this company's own items only
  itemsTotal = mine?.length ?? 0
  for (const it of mine ?? []) {
    if (co === 'RKS') {
      if (it.zoho_item_id_rks && zIds.has(String(it.zoho_item_id_rks))) { itemsMatched++; continue }
      // 16 Dec: the ids first loaded from the item workbook belonged to another Zoho organisation (kept in zoho_item_id_source).
      // An item whose id is not in this organisation is linked on an EXACT name match only (case and outer spaces ignored);
      // anything looser is left for Accounts (see docs/SIDD_NOTES_ZOHO.md).
      const exact = zItems.get(String(it.name).trim().toLowerCase())
      if (exact) { await svc.rpc('record_zoho_item', { p_item: it.id, p_company: 'rks', p_zoho_id: exact }); itemsMatched++ }
      continue
    }
    // KR7: Kinetic's items were made from its own Zoho by zoho_ingest_items, so they are already linked; nothing is matched by name.
    if (it.zoho_item_id_kinetic && zIds.has(String(it.zoho_item_id_kinetic))) itemsMatched++
  }
  // Contacts (UNTESTED LIVE, Z2): the rows go to the database, which matches by GSTIN / Zoho id (never by name), makes SUGGESTED links for an Admin to approve,
  // and lets Zoho's GSTIN replace the ERP's on a linked party (logged). Nothing is written to Zoho.
  const contactRows: Record<string, unknown>[] = []
  for (let page = 1; page < 200; page++) {
    const r = await zoho(c, tok, 'GET', '/contacts', { page: String(page), per_page: '200' })
    for (const x of r.contacts ?? []) contactRows.push({ contact_id: x.contact_id, name: x.contact_name, gstin: x.gst_no ?? null, gst_treatment: x.gst_treatment ?? null, place_of_supply: x.place_of_contact ?? null, email: x.email ?? null, phone: x.phone ?? x.mobile ?? null, contact_type: x.contact_type ?? null, status: x.status ?? null })
    if (!r.page_context?.has_more_page) break
  }
  const ing = await saved(svc.rpc('zoho_ingest_contacts', { p_tenant: tenantId, p_rows: contactRows, p_full: true }), 'contacts', problems)
  const sug = Number((ing as { new_suggestions?: number } | null)?.new_suggestions ?? 0)
  contactsMatched = contactRows.length
  contactsUnmatched = sug
  // Reload used to send p_org null, which blanked the organisation name on Settings > Zoho. Read it once and keep it.
  const orgName = await zoho(c, tok, 'GET', `/organizations/${c.orgId}`).then((o) => (o.organization?.name as string | undefined) ?? null).catch(() => null)
  await saved(svc.rpc('record_zoho_connection', { p_tenant: tenantId, p_connected: true, p_dc: c.dc, p_org: orgName, p_error: null, p_matched: itemsMatched, p_unmatched: itemsTotal - itemsMatched }), 'connection status', problems)
  const notSaved = problems.length ? ` Read from Zoho but NOT saved in ShippingDesk: ${problems.join('; ')}. The database part for this is probably not installed yet.` : ''
  return { message: `Loaded: ${taxes} tax mappings, ${currencies} currencies, items ${itemsMatched}/${itemsTotal}, contacts read ${contactsMatched} (${contactsUnmatched} new links waiting for an Admin to approve).${notSaved}`, taxes, currencies, itemsMatched, itemsTotal, contactsMatched, contactsUnmatched, notSaved: problems }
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
      signal: AbortSignal.timeout(25_000),
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: clientId, client_secret: clientSecret }),
    })
    const b = await r.json().catch(() => ({}))
    if (!b.refresh_token) {
      lastErr = b.error === 'invalid_code' ? 'Code expired or already used. Generate a new one in Zoho and paste it within 10 minutes.' : b.error === 'invalid_client' ? 'Zoho does not recognise this Client ID or Client secret.' : `Zoho: ${b.error ?? r.status}`
      continue
    }
    const c: Cfg = { clientId, clientSecret, refreshToken: b.refresh_token as string, orgId: '', dc }
    let tok: Tok
    try { tok = await oneOffToken(c) } catch (e) { lastErr = e instanceof Error ? e.message : lastErr; continue }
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
    // The token just made belongs to the new credentials: keep it for the other Zoho calls (it lasts about an hour).
    await svc.from('zoho_token_cache').upsert({ co, access_token: tok.value, expires_at: new Date(Date.now() + 55 * 60_000).toISOString() })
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
  await svc.from('zoho_token_cache').delete().eq('co', co)
  await svc.rpc('record_zoho_connection', { p_tenant: tenantId, p_connected: false, p_dc: null, p_org: null, p_error: null })
  const uid = (await asUser.auth.getUser()).data.user?.id ?? null
  await svc.rpc('record_zoho_audit', { p_tenant: tenantId, p_actor: uid, p_action: 'ZOHO_DISCONNECTED', p_detail: { company: co } })
  return json({ message: 'Disconnected. The stored Zoho credentials were deleted.' })
}

/** Z4 (UNTESTED LIVE): read every ERP invoice that is in Zoho (total, status, payments) and the open receivables, and hand the rows to the database. Writes nothing to Zoho. */
async function runMoneyCheck(svc: Svc, c: Cfg, tok: Tok, tenantId: string, source: string, by: string): Promise<string> {
  const { data: invs } = await svc.from('invoices').select('id, zoho_invoice_id').eq('tenant_id', tenantId).eq('made_in_erp', true).not('zoho_invoice_id', 'is', null)
  const rows: Record<string, unknown>[] = []
  for (const i of invs ?? []) {
    try {
      const z = (await zoho(c, tok, 'GET', `/invoices/${i.zoho_invoice_id}`)).invoice
      rows.push({ invoice_id: i.id, found: true, status: z?.status ?? null, total: z?.total ?? null, payments: (z?.payments ?? []).map((p: Record<string, unknown>) => ({ payment_id: p.payment_id, amount: p.amount, date: p.date, reference: p.reference_number ?? null })) })
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      if (/does not exist|not found|invalid/i.test(msg)) rows.push({ invoice_id: i.id, found: false }); else throw e
    }
  }
  const { data: res, error: checkErr } = await svc.rpc('zoho_ingest_check', { p_tenant: tenantId, p_rows: rows, p_source: source, p_by: by })
  if (checkErr) throw new Error(`Zoho was read, but the check could not be saved in ShippingDesk (${checkErr.message})`)
  const open: Record<string, unknown>[] = []
  for (let page = 1; page < 200; page++) {
    const r = await zoho(c, tok, 'GET', '/invoices', { status: 'unpaid', page: String(page), per_page: '200' })
    for (const x of r.invoices ?? []) open.push({ invoice_id: x.invoice_id, contact_id: x.customer_id, contact_name: x.customer_name, number: x.invoice_number, date: x.date, due_date: x.due_date, total: x.total, balance: x.balance, currency: x.currency_code, status: x.status })
    if (!r.page_context?.has_more_page) break
  }
  const { error: recErr } = await svc.rpc('zoho_ingest_receivables', { p_tenant: tenantId, p_rows: open })
  if (recErr) throw new Error(`Zoho's ${open.length} open invoice(s) were read but could not be saved in ShippingDesk (${recErr.message})`)
  const k = (res ?? {}) as { checked?: number; mismatches?: number; new_payment_suggestions?: number }
  let bank = ''
  try { bank = ' ' + await readBankLines(svc, c, tok, tenantId) } catch (e) { bank = ` Bank lines could not be read (${e instanceof Error ? e.message : 'error'}).` }
  return `Checked ${k.checked ?? 0} invoice(s): ${k.mismatches ?? 0} differ, ${k.new_payment_suggestions ?? 0} new payment suggestion(s); ${open.length} open invoice(s) read.${bank}`
}

// Z5 (UNTESTED LIVE): unmatched bank credits as Zoho lists them. Read-only.
// 16 Dec: Zoho answers "The account does not exist." when uncategorized lines are asked for without an account, so each active
// bank account is read in turn (GET /bankaccounts, then GET /banktransactions per account).
async function readBankLines(svc: Svc, c: Cfg, tok: Tok, tenantId: string): Promise<string> {
  const rows: Record<string, unknown>[] = []
  const accts = ((await zoho(c, tok, 'GET', '/bankaccounts')).bankaccounts ?? []) as Record<string, unknown>[]
  for (const a of accts) {
    if (a.is_active === false || String(a.account_type ?? 'bank').toLowerCase() !== 'bank') continue
    for (let page = 1; page < 50; page++) {
      const r = await zoho(c, tok, 'GET', '/banktransactions', { account_id: String(a.account_id), status: 'uncategorized', page: String(page), per_page: '200' })
      for (const x of (r.banktransactions ?? []) as Record<string, unknown>[]) {
        if (String(x.debit_or_credit ?? 'credit').toLowerCase() !== 'credit') continue
        rows.push({ txn_id: x.transaction_id, account_id: x.account_id ?? a.account_id, account_name: x.account_name ?? a.account_name, date: x.date, amount: x.amount, currency: x.currency_code ?? null, description: x.description ?? null, reference: x.reference_number ?? null, payee: x.payee ?? null })
      }
      if (!(r.page_context as { has_more_page?: boolean } | undefined)?.has_more_page) break
    }
  }
  const { data: res, error } = await svc.rpc('zoho_ingest_bank_lines', { p_tenant: tenantId, p_rows: rows })
  if (error) throw new Error(error.message)
  const k = (res ?? {}) as { lines?: number; proposals?: number }
  return `Read ${k.lines ?? 0} unmatched bank line(s); ${k.proposals ?? 0} new proposal(s).`
}

/** 1163: the last 180 days of vendor bills from Zoho (read only), handed to zoho_ingest_bill_feed, which suggests a booking for each. */
async function readBills(svc: Svc, c: Cfg, tok: Tok, tenantId: string): Promise<string> {
  const rows: Record<string, unknown>[] = []
  const from = new Date(Date.now() - 180 * 86400000).toISOString().slice(0, 10)
  for (let page = 1; page < 50; page++) {
    const r = await zoho(c, tok, 'GET', '/bills', { date_start: from, page: String(page), per_page: '200' })
    for (const x of (r.bills ?? []) as Record<string, unknown>[]) {
      if (String(x.status ?? '').toLowerCase() === 'void') continue
      rows.push({ bill_id: x.bill_id, bill_number: x.bill_number ?? null, reference_number: x.reference_number ?? null, notes: x.notes ?? null, vendor_name: x.vendor_name ?? null, vendor_id: x.vendor_id ?? null, date: x.date ?? null, total: x.total ?? null, currency: x.currency_code ?? null, status: x.status ?? null })
    }
    if (!(r.page_context as { has_more_page?: boolean } | undefined)?.has_more_page) break
  }
  const { data: res, error } = await svc.rpc('zoho_ingest_bill_feed', { p_tenant: tenantId, p_rows: rows })
  if (error) throw new Error(error.message)
  const k = (res ?? {}) as { bills?: number; suggestions?: number }
  return `Read ${k.bills ?? 0} Zoho bill(s); ${k.suggestions ?? 0} with a suggested booking.`
}
