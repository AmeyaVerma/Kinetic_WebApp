// The sales and purchase invoices of a booking against one another, and the rate totals of the MD view's list (30 Dec 2026).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerHooks } from 'node:module'
// the app's files name each other without .ts, and the database is not needed here
registerHooks({ resolve: (s, c, next) => (s.endsWith('supabaseClient') ? { url: 'data:text/javascript,export const supabase = null', shortCircuit: true } : next(/^\.{1,2}\//.test(s) && !/\.[a-z]+$/.test(s) ? `${s}.ts` : s, c)) })
const { alike, matchInvoices } = await import('../../src/lib/invoiceMatch.ts')
const { rateText, rateTotals } = await import('../../src/lib/mdRates.ts')

const sale = (lines, more = {}) => ({ id: 's', no: 'T1', kind: 'Tax Invoice', draft: false, lines: lines.map(([name, qty, rate, currency = 'INR', fx = 1]) => ({ name, qty, rate, currency, inr: qty * rate * fx })), ...more })
const buy = (more) => ({ id: 'b', no: 'V1', vendor: 'LINE', kind: 'local', copyOf: null, read: true, currency: 'INR', taxable: null, charges: [], notes: [], ...more })
const says = (m, w) => m.checks.some((c) => c.text.includes(w))

test('the same charge under two names pairs, another does not', () => {
  assert.ok(alike('CONTAINER MAINTENANCE FEE', 'CONTAINER MAINTENANCE CHARGES') > 0)
  assert.ok(alike('TERMINAL HANDLING CHARGES', 'DTHC') > 0)
  assert.equal(alike('ONCARRIAGE', 'TERMINAL HANDLING CHARGE'), 0)
})
test('all billed on: nothing to check', () => {
  const m = matchInvoices([sale([['TERMINAL HANDLING CHARGES', 10, 10103], ['CONTAINER MAINTENANCE FEE', 10, 5740]])], [buy({ taxable: 158430, charges: [{ name: 'TERMINAL HANDLING CHARGE', cur: 'INR', qty: 10, rate: 10103 }, { name: 'CONTAINER MAINTENANCE CHARGES', cur: 'INR', qty: 10, rate: 5740 }] })])
  assert.equal(m.ok, true); assert.equal(m.groups[0].sale, 158430); assert.equal(m.groups[0].buy, 158430); assert.equal(m.groups[0].rows.length, 2)
})
test('a charge the customer is not billed for, and one billed too low', () => {
  const m = matchInvoices([sale([['TERMINAL HANDLING CHARGES', 10, 9000]])], [buy({ taxable: 158430, charges: [{ name: 'TERMINAL HANDLING CHARGE', cur: 'INR', qty: 10, rate: 10103 }, { name: 'EQUIPMENT SURCHARGE', cur: 'INR', qty: 10, rate: 5740 }] })])
  assert.ok(says(m, 'EQUIPMENT SURCHARGE: ₹57,400')); assert.ok(says(m, 'we are billed ₹11,030 more')); assert.ok(says(m, 'Local charges: we are billed ₹68,430 more')); assert.equal(m.ok, false)
})
test('dollar charges on a rupee bill are turned at the bill\'s own rate', () => {
  const m = matchInvoices([sale([['EQUIPMENT REPOSITIONING CHARGE', 10, 160, 'USD', 97]])], [buy({ taxable: 342125, charges: [{ name: 'EQUIPMENT REPOSITIONING CHARGE', cur: 'USD', qty: 10, rate: 150 }, { name: 'TERMINAL HANDLING CHARGE', cur: 'INR', qty: 10, rate: 10103 }, { name: 'ONCARRIAGE', cur: 'INR', qty: 10, rate: 9750 }] })])
  assert.equal(m.groups[0].rows.find((r) => /REPOSITIONING/.test(r.name)).buy, 143595)
})
test('a rate nobody uses is not made up: the charge stays in dollars and the rest is named', () => {
  const m = matchInvoices([sale([['X FEE', 1, 1]])], [buy({ taxable: 500000, charges: [{ name: 'Y FEE', cur: 'USD', qty: 10, rate: 150 }] })])
  const y = m.groups[0].rows.find((r) => r.name === 'Y FEE'); assert.equal(y.buy, null); assert.equal(y.buyIn, 'USD 1,500')
})
test('freight: only the total is read; more than the customer pays is said', () => {
  const s = sale([['OCEAN FREIGHT CHARGES', 10, 1400, 'USD', 97.88], ['ENDORSEMENT', 1, 3500]])
  const m = matchInvoices([s], [buy({ kind: 'freight', taxable: 1029097.5 })])
  assert.equal(m.ok, true); assert.equal(m.groups[0].key, 'freight'); assert.equal(m.groups[0].rows[0].buy, 1029097.5)
  assert.ok(says(matchInvoices([s], [buy({ kind: 'freight', taxable: 1500000 })]), 'Freight: we are billed ₹1,26,180 more'))
})
test('one side missing, not read, and a second copy', () => {
  assert.ok(says(matchInvoices([sale([['OCEAN FREIGHT', 1, 100]])], []), 'no purchase invoice for freight'))
  assert.ok(says(matchInvoices([], [buy({ taxable: 10 })]), 'not billed for local charges yet'))
  assert.equal(matchInvoices([], [buy({ kind: 'freight', taxable: 10 })], { noFreight: true }).checks.length, 0)
  const m = matchInvoices([sale([['A FEE', 1, 100]])], [buy({ read: false }), buy({ no: 'V2', copyOf: 'V1', taxable: 900 })])
  assert.ok(says(m, 'not read yet')); assert.ok(says(m, 'V2 is a second copy of V1')); assert.equal(m.groups[0].buy, null)
})
const row = (o) => ({ ff_shipment_id: 'x', container_type: '20GP', currency: 'USD', sell_rate: 0, buy_rate: 0, rebate_rate: 0, line_paid_rate: null, saved_qty: 0, rebate_direction: 'from', rebate_party_id: null, incentive_rate: 0, ...o })
test('totals of a booking\'s rates', () => {
  const s = { n: 3, mbl_t: 'Collect', boxes: [{ s: '20GP' }, { s: '20GP' }, { s: '40HC' }] }
  const r = rateTotals(s, [row({ sell_rate: 1000, buy_rate: 800, line_paid_rate: 900, rebate_rate: 100, incentive_rate: 10 }), row({ container_type: '40HC', sell_rate: 2000, buy_rate: 1500 })])
  assert.deepEqual(['sell', 'buy', 'paid', 'rebate', 'incentive', 'profit'].map((k) => rateText(r.t[k])), ['$4,000', '$3,100', '$3,300', '$200', '$20', '$880'])
  assert.equal(rateTotals(s, [row({ sell_rate: 1000, buy_rate: 800 })]).t.profit.length, 0, 'a type without rates: no profit')
})
