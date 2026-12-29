// The customer statement counts credit notes as a minus, and its lines add up to its closing balance.   node tests/soa/run.mjs
import assert from 'node:assert/strict'
import { soaMonths, soaDetail, soaWord, soaOpen } from '../../src/lib/customerSoa'
const d = (id, doc_kind, invoice_date, grand_total, against_invoice_id = null, currency = 'INR') => ({ id, erp_ref: id, invoice_no: null, invoice_date, currency, grand_total, status: 'Approved', doc_kind, against_invoice_id })
const r = (invoice_id, received_on, amount, tds_amount = 0) => ({ invoice_id, received_on, amount, tds_amount, round_off: null })
const docs = [d('A', 'Tax Invoice', '2026-10-05', 1000), d('CA', 'Credit Note', '2026-11-02', 300, 'A'), d('B', 'Tax Invoice', '2026-10-09', 500), d('CB', 'Credit Note', '2026-10-20', 500, 'B'),
  d('P', 'Tax Invoice', '2026-11-05', 200), d('CP', 'Credit Note', '2026-11-06', 50, 'P'), d('N', 'Debit Note', '2026-12-01', 80, 'P'), d('U', 'Tax Invoice', '2026-11-05', 10, null, 'USD')]
const rec = [r('P', '2026-11-10', 180, 20)]
const m = soaMonths(docs, rec, 'INR')
assert.deepEqual(m.map((x) => [x.ym, x.opening, x.raised, x.credited, x.got, x.closing]), [['2026-12', 650, 80, 0, 0, 730], ['2026-11', 1000, 200, 350, 200, 650], ['2026-10', 0, 1500, 500, 0, 1000]])
for (const x of m) assert.equal(Math.round(soaDetail(docs, rec, 'INR', x.ym).reduce((a, y) => a + y.bal, 0) * 100) / 100, x.closing, `lines of ${x.ym} add up`)
const nov = soaDetail(docs, rec, 'INR', '2026-11')
assert.deepEqual(nov.map((x) => [x.i.id, x.amount, x.bal, soaWord(x)]), [['A', 1000, 1000, 'Open'], ['CA', -300, -300, 'Credit note'], ['P', 200, 0, 'Paid'], ['CP', -50, -50, 'Credit note']], 'a fully credited invoice and its note leave the next month')
assert.equal(soaWord(soaDetail(docs, rec, 'INR', '2026-10').find((x) => x.i.id === 'B')), 'Credited')
assert.equal(soaMonths(docs, rec, 'USD')[0].closing, 10)
// the list: an unpaid invoice less its credit notes; a credit note alone still lists its customer
const o = soaOpen(docs.map((x) => ({ ...x, party_id: 'p', party_name: 'TEST' })).filter((x) => x.id !== 'P'))
assert.deepEqual(o.map((x) => [x.id, x.left]), [['A', 700], ['CA', 0], ['B', 0], ['CB', 0], ['CP', 0], ['N', 80], ['U', 10]])
console.log('customer statement with credit notes: ok')
