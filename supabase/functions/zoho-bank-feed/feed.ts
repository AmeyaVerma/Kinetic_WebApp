// The work of one bank feed run (see index.ts). Separate from index.ts so a test can run it with a stand-in database and Zoho:
//   deno test supabase/functions/zoho-bank-feed/feed.test.ts
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { fingerprint, isFeedAccount, isTokenProblem, mapAccount, mapTxn, oldestWanted, pickAccounts, windowOf, type AccountRead, type FeedAccount, type RunKind } from './work.ts'

export const HOSTS: Record<string, { accounts: string; api: string }> = {
  com: { accounts: 'https://accounts.zoho.com', api: 'https://www.zohoapis.com' },
  in: { accounts: 'https://accounts.zoho.in', api: 'https://www.zohoapis.in' },
  eu: { accounts: 'https://accounts.zoho.eu', api: 'https://www.zohoapis.eu' },
  'com.au': { accounts: 'https://accounts.zoho.com.au', api: 'https://www.zohoapis.com.au' },
  jp: { accounts: 'https://accounts.zoho.jp', api: 'https://www.zohoapis.jp' },
}
export interface Cfg { clientId: string; clientSecret: string; refreshToken: string; orgId: string; dc: string }
type Z = Record<string, unknown>
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

export async function runFeed(svc: SupabaseClient, tenantId: string, kind: RunKind, calls: { n: number }) {
  const co = await companyOf(svc, tenantId)
  const c = await loadCfg(svc, co)
  if (!c) throw new Error('Zoho is not connected for this company.')
  let tok = await cachedToken(svc, co, c, false)
  const get = async (path: string, params: Record<string, string> = {}): Promise<Z> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const q = new URLSearchParams({ organization_id: c.orgId, ...params })
      calls.n++
      const r = await fetch(`${HOSTS[c.dc].api}/books/v3${path}?${q}`, { signal: AbortSignal.timeout(25_000), headers: { Authorization: `Zoho-oauthtoken ${tok}` } })
      const b = await r.json().catch(() => ({})) as Z
      if (attempt === 0 && isTokenProblem(r.status, b)) { tok = await cachedToken(svc, co, c, true); continue }
      if (!r.ok || (typeof b.code === 'number' && b.code !== 0)) throw new Error(`Zoho: ${String(b.message ?? r.status)}`)
      return b
    }
    throw new Error('Zoho refused the access token twice.')
  }

  const zAccounts = ((await get('/bankaccounts')).bankaccounts ?? []) as Z[]
  const { data: savedRows } = await svc.from('zoho_bank_accounts').select('account_id, fingerprint').eq('tenant_id', tenantId)
  const saved = new Map<string, string | null>((savedRows ?? []).map((r: { account_id: string; fingerprint: string | null }) => [r.account_id, r.fingerprint]))
  const targets = pickAccounts(kind, zAccounts, saved)
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
  const floor = oldestWanted(today)

  const reads: AccountRead[] = []
  const uncatErrors: string[] = []
  for (const t of targets) {
    const a = zAccounts.find((x) => String(x.account_id) === t.account_id)!
    const txns: AccountRead['txns'] = []
    let hasMore = false
    for (let page = 1; page <= t.pages; page++) {
      const r = await get('/banktransactions', { account_id: t.account_id, sort_column: 'date', sort_order: 'D', page: String(page), per_page: '200' })
      for (const x of (r.banktransactions ?? []) as Z[]) txns.push(mapTxn(x, a))
      hasMore = Boolean((r.page_context as { has_more_page?: boolean } | undefined)?.has_more_page)
      const oldest = txns.length ? txns[txns.length - 1].date : ''
      if (!hasMore || (oldest && oldest < floor)) break
    }
    let window = windowOf(txns.length ? txns[txns.length - 1].date : '', hasMore, txns.length)
    // 19 Dec (Ameya: "the morning transaction as shown in zoho isnt available"): Zoho's plain list leaves out the lines the bank feed
    // brought in that nobody has matched or categorised yet (status uncategorized), which are the newest ones. They are read with their
    // own filter and added, so today's lines show as soon as Zoho has them. Only when Zoho says the account has some.
    // If Zoho refuses this extra read, the run still saves what the plain list gave (the feed never stops over it).
    if (num(a.uncategorized_transactions) > 0) {
      const seen = new Set(txns.map((x) => x.txn_id))
      try {
        for (let page = 1; page <= t.pages; page++) {
          const r = await get('/banktransactions', { account_id: t.account_id, filter_by: 'Status.Uncategorized', sort_column: 'date', sort_order: 'D', page: String(page), per_page: '200' })
          for (const x of (r.banktransactions ?? []) as Z[]) { const m = mapTxn(x, a); if (m.txn_id && !seen.has(m.txn_id)) { seen.add(m.txn_id); txns.push(m) } }
          if (!(r.page_context as { has_more_page?: boolean } | undefined)?.has_more_page) break
        }
      } catch (e) {
        uncatErrors.push(e instanceof Error ? e.message : String(e))
        window = { all: false, window_from: null } // nothing is marked removed from a read that missed the unmatched lines
      }
    }
    reads.push({ account_id: t.account_id, ...window, txns })
  }

  // A fingerprint is saved only for an account that was read in this run or did not change, so a change is never skipped.
  const readIds = new Set(reads.map((r) => r.account_id))
  const accounts: FeedAccount[] = zAccounts.filter(isFeedAccount).map((a) => {
    const id = String(a.account_id)
    const fp = fingerprint(a)
    return { ...mapAccount(a), fingerprint: readIds.has(id) || saved.get(id) === fp ? fp : null }
  })
  const { data: res, error } = await svc.rpc('zoho_bank_ingest', { p_tenant: tenantId, p_accounts: accounts, p_reads: reads })
  if (error) throw new Error(`Zoho was read, but the bank lines could not be saved (${error.message})`)
  return { accounts_read: reads.length, ...(uncatErrors.length ? { unmatched_read_failed: uncatErrors[0] } : {}), ...(res as Z) }
}

/** The kept access token while it has more than 5 minutes left; otherwise (or when forced) a new one, which is kept for the next run. */
async function cachedToken(svc: SupabaseClient, co: string, c: Cfg, force: boolean): Promise<string> {
  if (!force) {
    const { data } = await svc.from('zoho_token_cache').select('access_token, expires_at').eq('co', co).maybeSingle()
    if (data?.access_token && Date.parse(data.expires_at) > Date.now() + 5 * 60_000) return data.access_token as string
  }
  const r = await fetch(`${HOSTS[c.dc].accounts}/oauth/v2/token`, { signal: AbortSignal.timeout(25_000),
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ refresh_token: c.refreshToken, client_id: c.clientId, client_secret: c.clientSecret, grant_type: 'refresh_token' }),
  })
  const b = await r.json().catch(() => ({})) as Z
  if (!r.ok || !b.access_token) throw new Error(`Zoho refused the refresh token (${String(b.error ?? r.status)}).`)
  const life = Number(b.expires_in ?? 3600)
  await svc.from('zoho_token_cache').upsert({ co, access_token: b.access_token, expires_at: new Date(Date.now() + (Number.isFinite(life) ? life : 3600) * 1000).toISOString() })
  return b.access_token as string
}

/** Same credentials and company slot as zoho-invoice (Vault zoho_<co>_*, then ZOHO_<CO>_* edge secrets). */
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

