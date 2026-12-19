// 19 Dec (Ameya): the Zoho sales and purchases sync (supabase/functions/zoho-books-sync): how Zoho rows are saved, when paging
// stops, and one whole run against a stand-in database and a fake Zoho (only GET is sent, the call budget is kept, the shared token
// is reused). Run: node tests/zoho/books-sync.test.mjs
import { afterPage, detailText, mapDetail, mapListRow, pagesFor } from '../../supabase/functions/zoho-books-sync/work.ts'
import { runSync } from '../../supabase/functions/zoho-books-sync/sync.ts'
import { booksLine, docStatusLabel, matchLabel } from '../../src/components/finance/section/zohoBooksText.ts'

let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }

// list rows
eq(mapListRow('invoice', { invoice_id: '9', invoice_number: 'RKS2627045', reference_number: 'RKSF2627000018', customer_name: 'NITCO LTD', customer_id: 'C1',
  date: '2026-12-05', due_date: '2026-12-20', status: 'Overdue', currency_code: 'inr', total: '118000', balance: 118000, last_modified_time: '2026-12-05T10:00:00+0530' }),
  { kind: 'invoice', zoho_id: '9', number: 'RKS2627045', reference: 'RKSF2627000018', party_name: 'NITCO LTD', zoho_contact_id: 'C1', date: '2026-12-05', due_date: '2026-12-20',
    status: 'overdue', currency: 'INR', exchange_rate: 1, total: 118000, balance: 118000, last_modified: '2026-12-05T10:00:00+0530' }, 'invoice row saved as Zoho lists it')
const b = mapListRow('bill', { bill_id: 'B', bill_number: 'X/1', vendor_name: 'MSC', vendor_id: 'V', date: 'bad', currency_code: 'USD', exchange_rate: 84.2, total: 500 })
eq([b.zoho_id, b.party_name, b.date, b.exchange_rate, b.reference], ['B', 'MSC', null, 84.2, ''], 'bill row: vendor, a bad date is null, rate kept')

// details
const det = { reference_number: 'R1', notes: 'Job RKSF2627000018', terms: 'Pay in 15 days', custom_fields: [{ label: 'Job no', value: 'RKSF2627000019' }],
  line_items: [{ name: 'Ocean freight', description: 'MEDU 1234567' }], sub_total: 100, tax_total: 18, total: 118, exchange_rate: 1, last_modified_time: 't2' }
eq(detailText(det), 'R1 | Job RKSF2627000018 | RKSF2627000019 | Ocean freight | MEDU 1234567', 'detail text: reference, notes, custom fields, lines; no terms')
eq(mapDetail('invoice', '9', det).sub_total, 100, 'sub-total kept')
eq(mapDetail('bill', 'B', {}).sub_total, null, 'no sub-total: null, not 0')

// paging
const rows = (dates) => dates.map((d) => ({ date: d }))
eq(pagesFor('quick'), 1, 'quick: one page'); eq(pagesFor('detail'), 0, 'detail: no list page')
eq(afterPage(rows(['2026-12-01', '2026-11-01']), false, '2026-04-01', 1, 25), { stop: true, complete: true }, 'no more pages: complete')
eq(afterPage(rows(['2026-05-01', '2026-03-20']), true, '2026-04-01', 2, 25), { stop: true, complete: true }, 'reached before from_date: complete')
eq(afterPage(rows(['2026-12-01', '2026-10-01']), true, '2026-04-01', 1, 25), { stop: false, complete: false }, 'more pages in range: go on')
eq(afterPage(rows(['2026-12-01']), true, '2026-04-01', 1, 1), { stop: true, complete: false }, 'page cap reached: not complete (nothing marked removed)')

// screen text
eq(matchLabel({ match_state: 'auto', match_on: 'BL' }), 'Matched by BL', 'match label')
eq(matchLabel({ match_state: 'picked', match_on: 'Picked', picked_by: 'Sudarshan' }), 'Picked by Sudarshan', 'picked label')
eq(docStatusLabel('partially_paid'), 'Part paid', 'status label')
eq(booksLine({ enabled: false, connected: true }, Date.now()).text.startsWith('The sync is not switched on'), true, 'off line')

// a whole run
function fakeDb(start) {
  const log = { rpc: [], upserts: [] }
  const secrets = { zoho_rks_client_id: 'cid', zoho_rks_client_secret: 'cs', zoho_rks_refresh_token: 'rt', zoho_rks_org_id: '999', zoho_rks_dc: 'in' }
  const table = (name) => {
    const rows = () => name === 'company_settings' ? [{ legal_name: 'RKS GLOBAL LOGISTICS PRIVATE LIMITED' }]
      : name === 'zoho_token_cache' ? [{ access_token: 'kept', expires_at: new Date(Date.now() + 30 * 60_000).toISOString() }] : []
    const q = { select: () => q, eq: () => q, maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
      upsert: (r) => { log.upserts.push(r); return Promise.resolve({ error: null }) } }
    return q
  }
  return { log, db: { from: table, rpc: (fn, args) => {
    if (fn === 'zoho_secret_get') return Promise.resolve({ data: secrets[args.p_name] ?? null, error: null })
    log.rpc.push([fn, args])
    if (fn === 'zoho_books_ingest') return Promise.resolve({ data: { docs_new: args.p_docs.length, need_detail: [{ kind: 'invoice', zoho_id: 'I1' }, { kind: 'bill', zoho_id: 'B1' }, { kind: 'bill', zoho_id: 'B2' }] }, error: null })
    if (fn === 'zoho_books_need_detail') return Promise.resolve({ data: [{ kind: 'bill', zoho_id: 'B9' }], error: null })
    return Promise.resolve({ data: { details_saved: args.p_details?.length ?? 0 }, error: null })
  } } }
}
const seen = []
globalThis.Deno = { env: { get: () => undefined } }
globalThis.fetch = async (input, init) => {
  const u = new URL(String(input))
  seen.push({ method: init?.method ?? 'GET', path: u.pathname, page: u.searchParams.get('page'), token: init?.headers?.Authorization, org: u.searchParams.get('organization_id') })
  if (u.pathname.endsWith('/invoices')) return new Response(JSON.stringify({ code: 0, invoices: [{ invoice_id: 'I1', invoice_number: 'A', date: '2026-12-01' }, { invoice_id: 'I0', date: '2026-03-01' }], page_context: { has_more_page: true } }))
  if (u.pathname.endsWith('/bills')) return new Response(JSON.stringify({ code: 0, bills: [{ bill_id: 'B1', date: '2026-12-02' }], page_context: { has_more_page: false } }))
  if (u.pathname.includes('/invoices/')) return new Response(JSON.stringify({ code: 0, invoice: { sub_total: 10, notes: 'RKSF2627000018' } }))
  if (u.pathname.includes('/bills/')) return new Response(JSON.stringify({ code: 0, bill: { sub_total: 5 } }))
  return new Response('{}', { status: 404 })
}

const start = { run_id: 'r', kind: 'full', tenant_id: 't', budget: 4, detail_per_run: 50, from_date: '2026-04-01' }
const { db, log } = fakeDb(start)
const calls = { n: 0 }
const res = await runSync(db, start, calls)
eq(seen.every((s) => s.method === 'GET'), true, 'only GET is sent to Zoho')
eq(seen.every((s) => s.token === 'Zoho-oauthtoken kept' && s.org === '999'), true, 'the kept token and the org are used, no new token asked for')
eq(calls.n, 4, 'never more calls than the budget (4)')
const ing = log.rpc.find((r) => r[0] === 'zoho_books_ingest')[1]
eq(ing.p_docs.map((d) => d.zoho_id), ['I1', 'B1'], 'a document dated before from_date is not saved')
eq(ing.p_complete, ['invoice', 'bill'], 'both kinds read back to from_date: complete')
eq(res.details_read, 2, 'two detail reads fit in the budget')
eq(res.out_of_calls, true, 'run says it ran out of calls')

seen.length = 0
const d2 = fakeDb(); const c2 = { n: 0 }
await runSync(d2.db, { ...start, kind: 'detail', budget: 10 }, c2)
eq(seen.map((s) => s.path), ['/books/v3/bills/B9'], 'detail run reads no list page, only the waiting detail')

seen.length = 0
const d3 = fakeDb(); const c3 = { n: 0 }
await runSync(d3.db, { ...start, kind: 'quick', budget: 10 }, c3)
eq(d3.log.rpc.find((r) => r[0] === 'zoho_books_ingest')[1].p_complete, [], 'quick run never marks anything removed')
eq(seen.filter((s) => s.path.endsWith('/invoices')).length, 1, 'quick run reads one invoice page')

if (bad) { console.error(`${bad} failed`); process.exit(1) }
console.log('zoho books sync: all passed')
