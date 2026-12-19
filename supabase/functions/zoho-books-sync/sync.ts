// The work of one sales and purchases sync run (see index.ts). Separate from index.ts so a test can run it with a stand-in database
// and Zoho:   deno test supabase/functions/zoho-books-sync/sync.test.ts
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { afterPage, isTokenProblem, mapDetail, mapListRow, pagesFor, PATHS, type DetailDoc, type Kind, type ListDoc, type RunKind } from './work.ts'

export const HOSTS: Record<string, { accounts: string; api: string }> = {
  com: { accounts: 'https://accounts.zoho.com', api: 'https://www.zohoapis.com' },
  in: { accounts: 'https://accounts.zoho.in', api: 'https://www.zohoapis.in' },
  eu: { accounts: 'https://accounts.zoho.eu', api: 'https://www.zohoapis.eu' },
  'com.au': { accounts: 'https://accounts.zoho.com.au', api: 'https://www.zohoapis.com.au' },
  jp: { accounts: 'https://accounts.zoho.jp', api: 'https://www.zohoapis.jp' },
}
export interface Cfg { clientId: string; clientSecret: string; refreshToken: string; orgId: string; dc: string }
export interface Start { run_id: string; kind: RunKind; tenant_id: string; budget: number; detail_per_run: number; from_date: string }
type Z = Record<string, unknown>

class OutOfCalls extends Error {}

export async function runSync(svc: SupabaseClient, s: Start, calls: { n: number }) {
  const co = await companyOf(svc, s.tenant_id)
  const c = await loadCfg(svc, co)
  if (!c) throw new Error('Zoho is not connected for this company.')
  let tok = await cachedToken(svc, co, c, false)
  const get = async (path: string, params: Record<string, string> = {}): Promise<Z> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (calls.n >= s.budget) throw new OutOfCalls()
      const q = new URLSearchParams({ organization_id: c.orgId, ...params })
      calls.n++
      const r = await fetch(`${HOSTS[c.dc].api}/books/v3${path}?${q}`, { headers: { Authorization: `Zoho-oauthtoken ${tok}` } })
      const b = await r.json().catch(() => ({})) as Z
      if (attempt === 0 && isTokenProblem(r.status, b)) { tok = await cachedToken(svc, co, c, true); continue }
      if (!r.ok || (typeof b.code === 'number' && b.code !== 0)) throw new Error(`Zoho: ${String(b.message ?? r.status)}`)
      return b
    }
    throw new Error('Zoho refused the access token twice.')
  }

  let outOfCalls = false
  const summary: Z = { kind: s.kind }
  let need: { kind: Kind; zoho_id: string }[] = []

  // 1. list pages (quick: newest page; full: every page back to from_date)
  if (s.kind !== 'detail') {
    const docs: ListDoc[] = []
    const complete: Kind[] = []
    for (const kind of ['invoice', 'bill'] as Kind[]) {
      const max = pagesFor(s.kind)
      let done = false
      for (let page = 1; page <= max && !done; page++) {
        let r: Z
        try {
          r = await get(PATHS[kind].list, { sort_column: 'date', sort_order: 'D', page: String(page), per_page: '200' })
        } catch (e) { if (e instanceof OutOfCalls) { outOfCalls = true; break } throw e }
        const rows = ((r[PATHS[kind].key] ?? []) as Z[]).map((x) => mapListRow(kind, x)).filter((x) => x.zoho_id)
        docs.push(...rows.filter((x) => !x.date || x.date >= s.from_date))
        const step = afterPage(rows, Boolean((r.page_context as { has_more_page?: boolean } | undefined)?.has_more_page), s.from_date, page, max)
        if (step.stop) { done = true; if (step.complete && s.kind === 'full') complete.push(kind) }
      }
      if (outOfCalls) break
    }
    const { data, error } = await svc.rpc('zoho_books_ingest', { p_tenant: s.tenant_id, p_docs: docs, p_complete: complete, p_detail_limit: s.detail_per_run })
    if (error) throw new Error(`Zoho was read, but the documents could not be saved (${error.message})`)
    const res = data as Z
    need = (res.need_detail ?? []) as typeof need
    Object.assign(summary, { listed: docs.length, docs_new: res.docs_new, docs_changed: res.docs_changed, docs_removed: res.docs_removed })
  } else {
    const { data, error } = await svc.rpc('zoho_books_need_detail', { p_tenant: s.tenant_id, p_limit: s.detail_per_run })
    if (error) throw new Error(`Could not read which documents wait (${error.message})`)
    need = (data ?? []) as typeof need
  }

  // 2. detail reads (one call each), saved together
  const details: DetailDoc[] = []
  for (const d of need) {
    if (outOfCalls) break
    try {
      const r = await get(`${PATHS[d.kind].list}/${encodeURIComponent(d.zoho_id)}`)
      details.push(mapDetail(d.kind, d.zoho_id, (r[PATHS[d.kind].one] ?? {}) as Z))
    } catch (e) {
      if (e instanceof OutOfCalls) { outOfCalls = true; break }
      // a document deleted in Zoho between the list and its detail read: left for the next full read to mark removed
      if (e instanceof Error && /does not exist|not found/i.test(e.message)) continue
      throw e
    }
  }
  if (details.length) {
    const { data, error } = await svc.rpc('zoho_books_ingest_detail', { p_tenant: s.tenant_id, p_details: details })
    if (error) throw new Error(`Zoho was read, but the details could not be saved (${error.message})`)
    Object.assign(summary, data as Z)
  }
  return { ...summary, details_read: details.length, out_of_calls: outOfCalls }
}

/** The kept access token (zoho_token_cache, shared with the bank feed) while it has more than 5 minutes left; otherwise (or when
    forced) a new one, which is kept for the next run. Same rule as zoho-bank-feed, so the two never ask Zoho for more than they need. */
async function cachedToken(svc: SupabaseClient, co: string, c: Cfg, force: boolean): Promise<string> {
  if (!force) {
    const { data } = await svc.from('zoho_token_cache').select('access_token, expires_at').eq('co', co).maybeSingle()
    if (data?.access_token && Date.parse(data.expires_at) > Date.now() + 5 * 60_000) return data.access_token as string
  }
  const r = await fetch(`${HOSTS[c.dc].accounts}/oauth/v2/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ refresh_token: c.refreshToken, client_id: c.clientId, client_secret: c.clientSecret, grant_type: 'refresh_token' }),
  })
  const b = await r.json().catch(() => ({})) as Z
  if (!r.ok || !b.access_token) throw new Error(`Zoho refused the refresh token (${String(b.error ?? r.status)}).`)
  const life = Number(b.expires_in ?? 3600)
  await svc.from('zoho_token_cache').upsert({ co, access_token: b.access_token, expires_at: new Date(Date.now() + (Number.isFinite(life) ? life : 3600) * 1000).toISOString() })
  return b.access_token as string
}

/** Same credentials and company slot as zoho-invoice and zoho-bank-feed (Vault zoho_<co>_*, then ZOHO_<CO>_* edge secrets). */
async function loadCfg(svc: SupabaseClient, co: string): Promise<Cfg | null> {
  const v = async (n: string) => ((await svc.rpc('zoho_secret_get', { p_name: `zoho_${co.toLowerCase()}_${n}` })).data as string | null) ?? ''
  const pick = async (n: string, env: string) => (await v(n)) || (Deno.env.get(`ZOHO_${co}_${env}`) ?? '')
  const c = { clientId: await pick('client_id', 'CLIENT_ID'), clientSecret: await pick('client_secret', 'CLIENT_SECRET'), refreshToken: await pick('refresh_token', 'REFRESH_TOKEN'), orgId: await pick('org_id', 'ORG_ID'), dc: ((await pick('dc', 'DC')) || 'in').toLowerCase() }
  return c.clientId && c.clientSecret && c.refreshToken && c.orgId && HOSTS[c.dc] ? c : null
}

export async function companyOf(svc: SupabaseClient, tenantId: string): Promise<string> {
  const { data } = await svc.from('company_settings').select('legal_name').eq('tenant_id', tenantId).maybeSingle()
  const name = String(data?.legal_name ?? '')
  if (/^rks/i.test(name)) return 'RKS'
  if (/^kinetic/i.test(name)) return 'KINETIC'
  return 'T' + tenantId.replace(/[^0-9a-f]/gi, '').slice(0, 8).toUpperCase()
}
