// Zoho's item list, copied into the ERP (Siddharth, 24 Dec: an item added in Zoho was not found by "Link to Zoho"). SQL 3230.
// READ ONLY ON ZOHO: only GET /items. The list used to be copied only when an Admin pressed Reload in Settings > Zoho.
// Who may call: the database's hourly tick (x-sync-key = the key in zoho_books_config), or a signed-in person who may send invoices to Zoho
// (the ERP calls it by itself when a charge has no Zoho item, then sends again). verify_jwt is OFF for that reason; both are checked here.
// The access token is the bank feed's kept one (zoho_token_cache).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { logged } from '../_shared/runLog.ts'

const HOSTS: Record<string, { accounts: string; api: string }> = {
  com: { accounts: 'https://accounts.zoho.com', api: 'https://www.zohoapis.com' },
  in: { accounts: 'https://accounts.zoho.in', api: 'https://www.zohoapis.in' },
}
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sd-company, x-sync-key' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const same = (a: string, b: string) => { if (!a || !b || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0 }
type Z = Record<string, unknown>
interface Cfg { clientId: string; clientSecret: string; refreshToken: string; orgId: string; dc: string }

async function loadCfg(svc: SupabaseClient): Promise<Cfg | null> {
  const pick = async (k: string) => String((await svc.rpc('zoho_secret_get', { p_name: `zoho_rks_${k}` })).data ?? '') || (Deno.env.get(`ZOHO_RKS_${k.toUpperCase()}`) ?? '')
  const c = { clientId: await pick('client_id'), clientSecret: await pick('client_secret'), refreshToken: await pick('refresh_token'), orgId: await pick('org_id'), dc: ((await pick('dc')) || 'in').toLowerCase() }
  return c.clientId && c.clientSecret && c.refreshToken && c.orgId && HOSTS[c.dc] ? c : null
}
async function token(svc: SupabaseClient, c: Cfg, force: boolean): Promise<string> {
  if (!force) {
    const { data } = await svc.from('zoho_token_cache').select('access_token, expires_at').eq('co', 'RKS').maybeSingle()
    if (data?.access_token && Date.parse(data.expires_at) > Date.now() + 5 * 60_000) return data.access_token as string
  }
  const r = await fetch(`${HOSTS[c.dc].accounts}/oauth/v2/token`, { signal: AbortSignal.timeout(25_000), method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ refresh_token: c.refreshToken, client_id: c.clientId, client_secret: c.clientSecret, grant_type: 'refresh_token' }) })
  const b = await r.json().catch(() => ({})) as Z
  if (!r.ok || !b.access_token) throw new Error(`Zoho refused the refresh token (${String(b.error ?? r.status)}).`)
  const life = Number(b.expires_in)
  await svc.from('zoho_token_cache').upsert({ co: 'RKS', access_token: b.access_token, expires_at: new Date(Date.now() + (Number.isFinite(life) ? life : 3600) * 1000).toISOString() })
  return b.access_token as string
}

Deno.serve(logged('zoho-items', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const url = Deno.env.get('SUPABASE_URL')!
  const svc = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  try {
    const { data: cs } = await svc.from('company_settings').select('tenant_id').ilike('legal_name', 'rks%').limit(1).maybeSingle()
    const tenant = cs?.tenant_id as string | undefined
    if (!tenant) return json({ error: 'RKS is not set up.' }, 409)
    const given = req.headers.get('x-sync-key') ?? ''
    if (given) {
      const { data: k } = await svc.from('zoho_books_config').select('value').eq('key', 'cron_key').maybeSingle()
      if (!k?.value || !same(given, k.value)) return json({ error: 'Not allowed.' }, 401)
    } else {
      const auth = req.headers.get('Authorization') ?? ''
      if (!auth) return json({ error: 'Sign in first.' }, 401)
      const company = req.headers.get('x-sd-company')
      const headers: Record<string, string> = { Authorization: auth, ...(company && /^[a-z]{2,12}$/.test(company) ? { 'x-sd-company': company } : {}) }
      const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers }, auth: { persistSession: false } })
      const [{ data: mine }, { data: role }, { data: may }] = await Promise.all([asUser.rpc('auth_tenant_id'), asUser.rpc('auth_role'), asUser.rpc('can', { p_key: 'acc.zoho.use' })])
      if (mine !== tenant || !(role === 'admin' || may === true)) return json({ error: 'Not allowed.' }, 403)
    }
    const c = await loadCfg(svc)
    if (!c) return json({ error: 'Zoho is not connected for this company yet.' }, 503)
    let tok = await token(svc, c, false)
    const rows: Z[] = []
    let retried = false
    for (let page = 1; page < 50; page++) {
      const r = await fetch(`${HOSTS[c.dc].api}/books/v3/items?${new URLSearchParams({ organization_id: c.orgId, page: String(page), per_page: '200' })}`, { signal: AbortSignal.timeout(25_000), headers: { Authorization: `Zoho-oauthtoken ${tok}` } })
      const b = await r.json().catch(() => ({})) as Z
      if (!retried && (r.status === 401 || b.code === 57 || b.code === 14)) { retried = true; tok = await token(svc, c, true); page--; continue }
      if (!r.ok || (typeof b.code === 'number' && b.code !== 0)) throw new Error(`Zoho: ${String(b.message ?? r.status)}`)
      for (const it of (b.items ?? []) as Z[]) rows.push({ item_id: String(it.item_id), name: it.name, tax_percentage: it.tax_percentage ?? null, sku: it.sku ?? null, sac: it.hsn_or_sac ?? null, unit: it.unit ?? null, status: it.status ?? null, purchase_account_id: it.purchase_account_id ?? null, purchase_account_name: it.purchase_account_name ?? null })
      if (!(b.page_context as { has_more_page?: boolean } | undefined)?.has_more_page) break
    }
    if (!rows.length) throw new Error('Zoho sent no items, so nothing was changed.')
    const { error: e1 } = await svc.rpc('zoho_ingest_items', { p_tenant: tenant, p_company: 'rks', p_rows: rows, p_full: true })
    if (e1) throw new Error(e1.message)
    const { data: linked, error: e2 } = await svc.rpc('zoho_link_items', { p_tenant: tenant })
    if (e2) throw new Error(e2.message)
    return json({ ok: true, items: rows.length, ...(linked as Z) })
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : 'The Zoho item list could not be read.' }, 502)
  }
}))
