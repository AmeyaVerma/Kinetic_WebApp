// Funds and profit for the MD (Siddharth, 24 Dec): Collect and Prepaid, locals learned per line and place, weeks.
import assert from 'node:assert/strict'
import { buildReport } from '../../src/lib/companyReport.ts'
import { fundsOf } from '../../src/lib/companyFunds.ts'
const bk = (id, o = {}) => ({ id, ref: id, type: 'Import', customer: 'ACME', shipper: null, consignee: null, line: 'MSC', line_no: 'L', pol: 'Mersin', pod: 'Nhava Sheva', fpod: null, inland: false, cfs: null, cha: null, vessel: null, hbl: null, mbl: null, etd: null, eta: null,
  fpod_eta: null, n: 2, size: '20GP', hold: false, closed: false, closed_on: null, created: '2026-12-08', do_valid: null, actual: null, t: {}, boxes: [], mbl_t: 'Collect', hbl_t: 'Collect', rates: [], ...o })
const rate = (buy, sell, line = null) => [{ t: '20GP', cur: 'USD', buy, sell, line }]
const inv = (id, ff, net, fr, o = {}) => ({ id, ff, no: id, kind: 'Tax Invoice', party: 'ACME', date: '2026-12-10', due: '2026-12-10', cur: 'INR', total: net, inr: net, got: net, got_on: null, paid: true, status: 'Paid', zoho: true, zbal: 0, zst: null, bank: false, buys: 1, net, fr, frg: fr, ...o })
const buy = (id, ff, net, txt, o = {}) => ({ id, ff, kind: 'other', vendor: 'MSC', no: id, file: null, at: '2026-12-12', sales: 1, bill: null, paid: true, zb: { id: `z${id}`, no: id, status: 'paid', inr: net, bal: 0, net, txt }, ...o })
const data = {
  bookings: [bk('old', { eta: '2026-12-10', rates: rate(900, 1200, 1000) }), bk('odd', { eta: '2026-12-10', n: 1, line: 'COSCO' }), bk('pre', { eta: '2026-12-10', mbl_t: 'Prepaid', rates: rate(500, 600) }),
    bk('c1', { eta: '2026-12-30', rates: rate(790, 1100, 1053) }), bk('c2', { eta: '2027-01-06' }), bk('p1', { eta: '2027-01-07', mbl_t: 'Prepaid', hbl_t: 'Prepaid' }), bk('n1', { eta: '2027-01-08', mbl_t: null, hbl_t: null, line: 'Akkon' }), bk('done', { eta: '2026-12-31', rates: rate(790, 1100) }), bk('hold', { eta: '2026-12-31', hold: true })],
  invoices: [inv('I1', 'old', 300000, 220000), inv('I2', 'odd', 400000, 0), inv('I3', 'pre', 60000, 0), inv('I4', 'done', 210000, 210000, { got: 0, paid: false, due: '2026-12-15' })],
  zinv: [], zbills: [{ id: 'b', no: 'X', ref: null, party: 'NOBLE', date: '2026-12-01', due: '2026-12-01', cur: 'INR', bal: 50000, inr: 50000, ff: null }],
  buys: [buy('F1', 'old', 200000, 'EXTENDED PROTECTION CHARGES | SEA FREIGHT'), buy('L1', 'old', 80000, 'TERMINAL HANDLING CHARGE'), buy('L2', 'pre', 40000, 'TERMINAL HANDLING CHARGE'), buy('L3', 'done', 7000, 'TOLL')], bkbills: [{ id: 'zF1', ff: 'old', no: 'F1', status: 'paid', inr: 200000, net: 200000, txt: 'SEA FREIGHT' }], fx: 100,
}
const f = fundsOf(buildReport(data, '2026-12-24')), p = Object.fromEntries(f.profits.map((x) => [x.ship.id, x])), x = Object.fromEntries(f.rows.map((y) => [y.ship.id, y]))
assert.equal(p.old.profit, 300000 - 280000); assert.deepEqual(p.old.missing, []) // Collect; a bill found twice counts once
assert.equal(p.old.should, 200000); assert.equal(p.old.diff, 0) // checked against payable to line, not buy
assert.equal(p.pre.profit, 20000 + 60000 - 40000); assert.deepEqual(p.pre.missing, []) // Prepaid: sell less buy, plus locals
assert.ok(p.odd.missing.length); assert.equal(f.done.length, 2); assert.equal(f.profit, 60000)
assert.deepEqual(f.lineLocal.map((a) => [a.line, a.place, a.perBox]), [['MSC', 'Nhava Sheva', 30000]]); assert.ok(!f.ourLocal.some((a) => a.line === 'COSCO')) // 4 lakh on one box teaches nothing
assert.equal(x.c1.freight, Math.round(1053 * 100 * 2 * 1.05)); assert.equal(x.c1.locals, 60000); assert.equal(x.c2.freight, null); assert.ok(x.c2.missing.includes('Buy') && x.c2.missing.includes('Sell'))
assert.equal(x.p1.freight, 0); assert.equal(x.p1.locals, 60000); assert.ok(x.n1.missing.includes('MBL freight terms') && x.n1.missing.includes('Akkon locals to Nhava Sheva'))
assert.equal(x.done.locals, 60000); assert.ok(!x.hold && !x.old)
const w = Object.fromEntries(f.weeks.map((y) => [y.key, y])); assert.equal(w['00'].bills, 50000); assert.equal(w['00'].owed, 0); assert.equal(w['2026-12-28'].owed, 210000) // owed on a ship still coming is expected by its ETA
assert.equal(f.need, f.weeks.reduce((a, y) => a + y.need, 0)); assert.equal(f.weeks.at(-1).run, f.come - f.need)
// 3360: the profit the database gives is shown as it is
{ const g = fundsOf(buildReport({ ...data, profit: [{ ff: 'old', terms: 'Collect', sales: 10, cost: 4, margin: null, profit: 6, missing: [], line_fr: 3, should: 2 }, { ff: 'pre', terms: null, sales: 9, cost: 0, margin: null, profit: 9, missing: ['MBL freight terms'], line_fr: 0, should: null }] }, '2026-12-24'))
  assert.equal(g.profit, 6); assert.equal(g.done.length, 1); assert.equal(g.profits.length, 2); assert.equal(g.profits[0].diff, 1) }
// Kinetic: our own containers have no line. Slot cost, then terminal, port and haulage; the freight rows keep today's sums and words
{ const nv = (id, o = {}) => bk(id, { nv: true, line: null, line_no: null, mbl_t: null, hbl_t: null, rates: null, vessel: 'SAMPLE STAR', ...o })
  const kd = { ...data, bookings: [...data.bookings, nv('X1', { type: 'Export', etd: '2026-12-29', eta: '2027-01-04', pod: 'Sohar' }), nv('M1', { eta: '2027-01-02' }), nv('Q', { eta: '2027-01-02' })], profit_kinds: ['ff', 'nv'],
    profit: [{ ff: 'old', terms: 'Collect', sales: 10, cost: 4, margin: null, profit: 6, missing: [], line_fr: 3, should: 2 }, { ff: 'X1', nv: true, terms: 'Prepaid', sales: 90, cost: 40, margin: null, profit: 50, missing: [], line_fr: 0, should: null }],
    profit_month: [{ what: 'Empty moves', month: '2026-12-01', inr: -20, open: false }, { what: 'Repairs', month: '2026-12-01', inr: -5, open: true }],
    nv_funds: [{ ff: 'X1', day: '2026-12-29', terms: 'Prepaid', slot: 80000, other: 2400, coming: 5000, missing: [] }, { ff: 'M1', day: '2027-01-02', terms: 'Prepaid', slot: null, other: 0, coming: 0, missing: ['Slot cost'] }, { ff: 'Q', day: '2027-01-02', terms: 'Collect', slot: 0, other: 0, coming: 0, missing: [] }] }
  const g = fundsOf(buildReport(kd, '2026-12-24')), y = Object.fromEntries(g.rows.map((q) => [q.ship.id, q]))
  assert.equal(y.X1.freight, 80000); assert.equal(y.X1.locals, 2400); assert.equal(y.X1.when, '2026-12-29'); assert.equal(y.M1.freight, null); assert.equal(g.noSlot, 1); assert.ok(!y.Q) // nothing needed and nothing missing: not in the list
  assert.ok(!g.rows.concat(g.profits).filter((q) => q.ship.nv).some((q) => /line/i.test(q.missing.join()))); assert.equal(y.c1.freight, x.c1.freight); assert.equal(y.c1.locals, x.c1.locals)
  assert.equal(g.profit, 6 + 50 - 20); assert.equal(g.apart, -20)
  const only = fundsOf(buildReport({ ...kd, profit_kinds: ['nv'], profit: kd.profit.slice(1) }, '2026-12-24')); assert.equal(only.profits.find((q) => q.ship.id === 'old').profit, 20000) // freight not given: worked out here as before
}
// Y19: Hazira is a port. The word ICD stands only while a booking goes to one
{ const one = (o) => buildReport({ ...data, invoices: [], buys: [], bkbills: [], bookings: [bk('h', { eta: '2026-12-26', ...o }), bk('none', { eta: '2026-12-26' })] }, '2026-12-24')
  const h = one({ inland: true, fpod: 'Hazira Port/Surat' }), t = one({ inland: true, fpod: 'ICD TUMB' })
  assert.ok(!JSON.stringify([h.ships.map((s) => s.dest), h.urgent.map((u) => u.title)]).includes('ICD')); assert.ok(t.urgent.some((u) => u.title === 'CFS or ICD not entered')) }
console.log('companyFunds: ok')
