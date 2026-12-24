// RKS agent SOA (SQL 3350): the balance, the two copies, and that nothing private can reach the agent's copy.
import assert from 'node:assert/strict'
import * as r from '../../src/lib/rksSoa.ts'

const row = (o) => ({ id: o.ref, ref: 'B1', date: '2026-12-02', hbl: 'HBL1', mbl: 'SECRETMBL', pol: 'Mersin', pod: 'Nhava Sheva', containers: 12, mix: '12X20', by_size: { 20: 12 }, shipper: 'S', consignee: 'C', etd: '2026-12-05', eta: '2026-12-22', arrived: '2026-12-23', terms: 'Collect',
  has_rates: true, other_cur: 0, sell: 10811, buy: 9613, payable: 10217, rebate: 604, rebate_dir: 'from', rebate_with: 'SECRETPARTY', to_invoice: 604, incentive: 127, line_paid: 10239, line_nos: 'SECRETLINE', margin: 1049, margin_actual: true, ...o })
const sheet = (o = {}) => ({
  agent: { id: 'a', name: 'Sample Agent', country: 'Turkey', address: null },
  month: { id: 'm', status: 'Finalised', opening: 25, net: 0, sent_at: null },
  sheet: {
    rows: [row({ ref: 'B1' }), row({ ref: 'B2', terms: 'Prepaid', by_size: { 20: 5, 40: 2 }, mix: '5X20 + 2X40', sell: 2251, buy: 1753, payable: null, rebate: 0, to_invoice: 0, incentive: 51, line_paid: null, line_nos: null, margin: 447, margin_actual: false, arrived: null }),
      row({ ref: 'B3', rebate: 333, to_invoice: 0 })],   // a rebate with somebody else: ours only
    left_out: [], charges: [{ id: 'x', ref: null, what: 'Late fee', amount: 40, currency: 'USD', asked_on: null, paper_path: null, paper_name: null }], not_usd: [],
    credits: [{ id: 'c', ref: 'B2', what: 'freight paid by the agent', amount: 350, currency: 'USD', asked_on: '2026-12-21', paper_path: 'p', paper_name: 'bill.pdf' }],
    totals: { bookings: 3, containers: 31, sell: 23873, buy: 20979, payable: 20434, incentive: 305, line_paid: 20478, margin: 2545, rebate: 604, charges: 40, credits: 350, to_invoice: 644, net: 294, no_terms: 0, no_rates: 0, waiting_rebate: 0, other_cur: 0 },
  }, live_net: 294, live_bookings: 3, carry: [{ month: '2026-11-01', amount: 100, status: 'Finalised' }], missing: [], invoice: null, cancelled: [], ...o })

// the balance: net + months not settled + the balance typed at the start
const s = sheet()
assert.deepEqual(r.balance(s), { net: 294, carried: 100, opening: 25, total: 419, words: 'Agent owes us' })
assert.equal(r.balance(sheet({ month: null, carry: [{ month: '2026-11-01', amount: -500, status: 'Finalised' }] })).words, 'We owe the agent')
assert.equal(r.balance(sheet({ month: null, carry: [{ month: '2026-11-01', amount: -294, status: 'x' }] })).words, 'Nothing to settle')
assert.equal(r.mixOf(s.sheet.rows), '29X20 + 2X40')
assert.equal(r.arrivedText(s.sheet.rows[0]), '23/12/2026'); assert.equal(r.arrivedText(s.sheet.rows[1]), 'ETA 22/12/2026')
assert.equal(r.amt(1200), '1,200.00'); assert.equal(r.dmy('2026-12-05'), '05/12/2026')

// F28: the agent's copy has no sell, buy, payable, incentive, margin, line invoice or rebate with somebody else, in the words or in the figures
const ag = r.agentCopy(s), flat = JSON.stringify(ag)
for (const word of ['Sell', 'Buy', 'Margin', 'Incentive', 'Payable', 'line', 'SECRETPARTY', 'SECRETLINE']) assert.ok(!flat.includes(word), `agent's copy holds ${word}`)
for (const n of [10811, 9613, 10217, 127, 10239, 1049, 2251, 1753, 51, 447, 333, 23873, 20979, 20434, 305, 20478, 2545]) assert.ok(!flat.includes(String(n)), `agent's copy holds ${n}`)
assert.equal(ag.length, 1)
const nums = (i) => ag[0].rows.reduce((a, x) => a + (typeof x[i] === 'number' ? x[i] : 0), 0)
assert.equal(nums(11), 644); assert.equal(nums(12), 350)                       // debits and credits add up to the totals row
assert.deepEqual(ag[0].total.slice(-2), [644, 350]); assert.deepEqual(ag[0].foot.at(-1), ['Balance due to us (USD)', 419])
for (const x of ag[0].rows) assert.equal(x.length, ag[0].cols.length)

// our copy: summary, detailed and credits, every row as wide as its header
const our = r.ourCopy(s)
assert.deepEqual(our.map((x) => x.name), ['Summary', 'Detailed', 'Credits'])
assert.deepEqual(our[0].cols.map((c) => c.label), ['Booking date', 'Booking no.', 'POL', 'POD', 'Containers', 'Shipper', 'Consignee', 'ETD origin', 'Arrived destination', 'Agent', 'Freight', 'Sell', 'Buy', 'Margin actual', 'Rebate to invoice'])
for (const sh of our) for (const x of [...sh.rows, ...(sh.total ? [sh.total] : [])]) assert.equal(x.length, sh.cols.length, sh.name)
assert.equal(our[1].rows[0][9], 10239); assert.equal(our[1].rows[0][12], 'Line invoice'); assert.equal(our[1].rows[1][12], 'Typed buy')

// the steps
assert.equal(r.soaStep(null), 'Not started'); assert.equal(r.soaStep({ status: 'Reopened' }), 'Draft'); assert.equal(r.soaStep({ status: 'Finalised', sent_at: null }), 'Approved')
assert.equal(r.soaStep({ status: 'Finalised', sent_at: 'x' }), 'Sent'); assert.equal(r.soaStep({ status: 'Completed' }), 'Settled')
console.log('rks soa ok')
