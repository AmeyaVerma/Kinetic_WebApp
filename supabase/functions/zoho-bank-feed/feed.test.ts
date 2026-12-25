// One bank feed run against a stand-in database and a fake Zoho (no network): only GET is sent to Zoho, the kept token is reused,
// a refused token is replaced once, a quick run with nothing changed costs one Zoho call, and fingerprints are saved only for
// accounts that were read or did not change.   deno test supabase/functions/zoho-bank-feed/feed.test.ts
import { runFeed } from './feed.ts'
import { fingerprint } from './work.ts'

const assert = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg) }
type Row = Record<string, unknown>

function fakeDb(opts: { token?: { access_token: string; expires_at: string }; saved?: Row[] }) {
  const log: { rpc: [string, Row][]; upserts: Row[] } = { rpc: [], upserts: [] }
  const secrets: Record<string, string> = { zoho_rks_client_id: 'cid', zoho_rks_client_secret: 'cs', zoho_rks_refresh_token: 'rt', zoho_rks_org_id: '999', zoho_rks_dc: 'in' }
  const table = (name: string) => {
    const rows = (): Row[] => name === 'company_settings' ? [{ legal_name: 'RKS GLOBAL LOGISTICS PRIVATE LIMITED' }]
      : name === 'zoho_token_cache' ? (opts.token ? [opts.token] : []) : name === 'zoho_bank_accounts' ? (opts.saved ?? []) : []
    const q = { select: () => q, eq: () => q, maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
      then: (f: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(f),
      upsert: (r: Row) => { log.upserts.push(r); return Promise.resolve({ error: null }) } }
    return q
  }
  const db = {
    from: table,
    rpc: (fn: string, args: Row) => {
      if (fn === 'zoho_secret_get') return Promise.resolve({ data: secrets[String(args.p_name)] ?? null, error: null })
      log.rpc.push([fn, args])
      return Promise.resolve({ data: { lines_new: 1, lines_changed: 0, lines_removed: 0 }, error: null })
    },
  }
  return { db, log }
}

const acct = (id: string, bank_balance: number, uncategorized = 0) => ({ account_id: id, account_name: 'Acc ' + id, account_type: 'bank', currency_code: 'INR', balance: 10, bank_balance, uncategorized_transactions: uncategorized, is_active: true })

function fakeZoho(accounts: Row[], opts: { refuseToken?: string } = {}) {
  const seen: { method: string; path: string; token: string }[] = []
  let issued = 0
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(input))
    const method = init?.method ?? 'GET'
    if (u.pathname === '/oauth/v2/token') { issued++; return new Response(JSON.stringify({ access_token: 'new' + issued, expires_in: 3600 })) }
    const token = String((init?.headers as Record<string, string>)?.Authorization ?? '').replace('Zoho-oauthtoken ', '')
    seen.push({ method, path: u.pathname, token })
    if (token === opts.refuseToken) return new Response(JSON.stringify({ code: 57, message: 'You are not authorized' }), { status: 401 })
    if (u.searchParams.get('organization_id') !== '999') return new Response(JSON.stringify({ code: 1, message: 'org' }), { status: 400 })
    if (u.pathname.endsWith('/bankaccounts')) return new Response(JSON.stringify({ code: 0, bankaccounts: accounts }))
    if (u.pathname.endsWith('/banktransactions')) {
      const id = u.searchParams.get('account_id')
      // Like Zoho: the plain list leaves out uncategorized lines; filter_by=Status.Uncategorized lists only them.
      if (u.searchParams.get('filter_by') === 'Status.Uncategorized')
        return new Response(JSON.stringify({ code: 0, banktransactions: [{ transaction_id: 'U' + id, date: '2026-12-19', amount: 7, debit_or_credit: 'debit', status: 'uncategorized' }], page_context: { has_more_page: false } }))
      return new Response(JSON.stringify({ code: 0, banktransactions: [{ transaction_id: 'T' + id, date: '2026-12-18', amount: 5, debit_or_credit: 'credit', status: 'categorized' }], page_context: { has_more_page: false } }))
    }
    return new Response('{}', { status: 404 })
  }) as typeof fetch
  return { seen, issued: () => issued }
}

const later = new Date(Date.now() + 30 * 60_000).toISOString()

Deno.test('quick run with nothing changed: one Zoho call, kept token, nothing read', async () => {
  const a1 = acct('1', 100)
  const { db, log } = fakeDb({ token: { access_token: 'kept', expires_at: later }, saved: [{ account_id: '1', fingerprint: fingerprint(a1) }] })
  const z = fakeZoho([a1])
  const calls = { n: 0 }
  await runFeed(db as never, 't', 'quick', calls)
  assert(calls.n === 1 && z.seen.length === 1, `one call, got ${calls.n}`)
  assert(z.issued() === 0 && z.seen[0].token === 'kept', 'the kept token is used, no new one asked for')
  assert(z.seen.every((s) => s.method === 'GET'), 'only GET')
  const ingest = log.rpc.find(([fn]) => fn === 'zoho_bank_ingest')![1] as { p_reads: unknown[]; p_accounts: Row[] }
  assert(ingest.p_reads.length === 0 && ingest.p_accounts[0].fingerprint === fingerprint(a1), 'no reads; unchanged fingerprint kept')
})

Deno.test('quick run: only the changed account is read; its fingerprint saved', async () => {
  const a1 = acct('1', 100), a2 = acct('2', 50)
  const { db, log } = fakeDb({ token: { access_token: 'kept', expires_at: later }, saved: [{ account_id: '1', fingerprint: fingerprint(a1) }, { account_id: '2', fingerprint: 'old' }] })
  const z = fakeZoho([a1, a2])
  const calls = { n: 0 }
  await runFeed(db as never, 't', 'quick', calls)
  assert(calls.n === 2, `two calls, got ${calls.n}`)
  assert(z.seen[1].path.endsWith('/banktransactions'), 'lines read for the changed account')
  const ingest = log.rpc.find(([fn]) => fn === 'zoho_bank_ingest')![1] as { p_reads: { account_id: string; all: boolean }[]; p_accounts: Row[] }
  assert(ingest.p_reads.length === 1 && ingest.p_reads[0].account_id === '2' && ingest.p_reads[0].all, 'account 2 read whole')
  assert(ingest.p_accounts.find((x) => x.account_id === '2')!.fingerprint === fingerprint(a2), 'fingerprint saved for the read account')
})

Deno.test('a refused token is replaced once and kept', async () => {
  const { db, log } = fakeDb({ token: { access_token: 'stale', expires_at: later } })
  const z = fakeZoho([acct('1', 1)], { refuseToken: 'stale' })
  const calls = { n: 0 }
  await runFeed(db as never, 't', 'full', calls)
  assert(z.issued() === 1, 'one new token')
  assert(log.upserts.length === 1 && log.upserts[0].access_token === 'new1' && log.upserts[0].co === 'RKS', 'new token kept for RKS')
  assert(z.seen.slice(1).every((s) => s.token === 'new1'), 'later calls use the new token')
})

Deno.test('an expiring kept token is not used', async () => {
  const { db } = fakeDb({ token: { access_token: 'old', expires_at: new Date(Date.now() + 60_000).toISOString() } })
  const z = fakeZoho([acct('1', 1)])
  await runFeed(db as never, 't', 'full', { n: 0 })
  assert(z.issued() === 1 && z.seen[0].token === 'new1', 'a token with a minute left is replaced first')
})

Deno.test('an account with unmatched lines: they are read with their own filter and added (19 Dec, today\'s lines were missing)', async () => {
  const a1 = acct('1', 100, 3)
  const { db, log } = fakeDb({ token: { access_token: 'kept', expires_at: later }, saved: [{ account_id: '1', fingerprint: 'old' }] })
  const z = fakeZoho([a1])
  const calls = { n: 0 }
  await runFeed(db as never, 't', 'quick', calls)
  assert(calls.n === 3, `accounts + list + unmatched list, got ${calls.n}`)
  const ingest = log.rpc.find(([fn]) => fn === 'zoho_bank_ingest')![1] as { p_reads: { all: boolean; txns: { txn_id: string; direction: string; status: string }[] }[] }
  const ids = ingest.p_reads[0].txns.map((x) => `${x.txn_id}:${x.direction}:${x.status}`)
  assert(ids.join(',') === 'T1:out:categorized,U1:in:uncategorized', `both lines saved, got ${ids}`)
  assert(ingest.p_reads[0].all, 'window still from the plain list')
})
