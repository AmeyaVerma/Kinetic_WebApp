// January changes 4, 5, 6, 16 and 25: the rules of the company summary and the Profit page, every sum worked out by hand
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { againstOf, deltasOf, figuresIn, firstDay, gapsIn, groupBy, monthAdd, monthsList, openOf, perTeu, readFrom, rsShort, spanOf } from '../../src/lib/companyFigures.ts'

const P = (sell, buy, o = {}) => ({ sell, inc: 0, buy, freight: sell - buy, ls: 0, lc: 0, local: 0, anc: 0, ...o })
const B = (id, o) => ({ id, ref: id, nv: false, type: 'Import', customer: 'TEST One', cid: 'c1', pol: 'Mersin (TRMER)', pod: 'Nhava Sheva', fpod: '', line: 'MSC', agent: null, aid: null, n: 2, teu: 2, booked: '2026-12-05', sailed: null, eta: null, closed: null, fx: 90, missing: [], lmiss: [], ...o })
const D = (o = {}) => ({
  from: '2025-04-01', today: '2027-01-02', usd: 95, loose: [], outstanding: { n: 0, inr: 0 }, expenses: [], no_office: [], no_salary: [], one_paid: [], tax: {}, invoices: [], receipts: [],
  bookings: [
    B('A', { closed: '2026-12-20', p: P(90000, 72000, { ls: 50000, lc: 30000, local: 20000, anc: 4500, inc: 9000 }) }), // freight 18,000 = USD 200
    B('B', { closed: '2026-12-31', pol: 'MERSIN', line: 'CMA CGM', teu: 4, p: P(180000, 189000, { ls: null, lc: null, local: null }) }), // a loss of 9,000, local not known
    B('C', { closed: '2027-01-01', customer: 'TEST Two', cid: 'c2', p: null, missing: ['Sell'] }),
    B('D', { booked: '2027-01-01', teu: 10, w: P(95000, 47500) }), B('E', { w: null, missing: ['Buy'] }),
  ], ...o,
})
const FY = spanOf('fy', '2027-01-02')

test('periods: month, quarter, financial year, calendar year, date range', () => {
  assert.deepEqual([FY.from, FY.to, FY.name], ['2026-04-01', '2027-01-02', 'Financial year 2026-27'])
  assert.deepEqual(['month', 'quarter', 'year'].map((k) => { const s = spanOf(k, '2027-01-02'); return [s.from, s.to, s.name] }), [['2027-01-01', '2027-01-02', 'Jan 2027'], ['2027-01-01', '2027-01-02', 'Quarter 4 of 2026-27'], ['2027-01-01', '2027-01-02', 'Calendar year 2027']])
  assert.equal(spanOf('quarter', '2026-05-09').name, 'Quarter 1 of 2026-27')
  assert.deepEqual([spanOf('range', '2027-01-02', '2026-12-10', '2026-12-20').from, spanOf('range', '2027-01-02', '2026-12-20', '2026-12-10').key, spanOf('range', '2027-01-02', null, 'x').key], ['2026-12-10', 'fy', 'fy'])
})
test('each figure is held against as many days as it covers itself', () => {
  const w = (k, a, b) => againstOf(spanOf(k, '2027-01-02', a, b)).map((x) => [x.word, x.was.from, x.was.to])
  assert.deepEqual(w('month'), [['last month', '2026-12-01', '2026-12-02'], ['last year', '2026-01-01', '2026-01-02']])
  assert.deepEqual(w('fy'), [['last month', '2026-12-01', '2026-12-02'], ['last year', '2025-04-01', '2026-01-02']])
  assert.deepEqual(w('range', '2026-12-11', '2026-12-20'), [['the days before', '2026-12-01', '2026-12-10'], ['last year', '2025-12-11', '2025-12-20']])
  assert.equal(monthAdd('2026-05-31', -1), '2026-04-30')
  assert.equal(readFrom(FY, '2027-01-02'), '2025-04-01')
})
test('profit: closed bookings only, freight without the incentive, local only where it is known', () => {
  const f = figuresIn(D(), FY)
  assert.deepEqual([f.closed.length, f.counted.length, f.noRates.map((b) => b.id), f.noLocal.map((b) => b.id)], [3, 2, ['C'], ['B']])
  assert.deepEqual([f.freight, f.usd, f.teu, f.local, f.localTeu, f.anc, f.ancN, f.inc], [9000, 100, 6, 20000, 2, 4500, 1, 9000])
  assert.equal(f.gross, 33500)
  assert.equal(perTeu(f.local, f.localTeu), 10000)
  // the month it was closed in, not the month it was booked in
  assert.deepEqual([figuresIn(D(), { from: '2026-12-01', to: '2026-12-25' }).gross, figuresIn(D(), { from: '2027-01-01', to: '2027-01-02' }).gross], [42500, null])
})
test('bookings by the day they came in; open profit apart', () => {
  const f = figuresIn(D(), FY), o = openOf(D())
  assert.deepEqual([f.booked.length, f.teuBooked], [5, 20])
  assert.deepEqual([o.rows.map((b) => b.id), o.usd, o.teu, o.missing.map((b) => b.id), o.of], [['D'], 47500 / 90, 10, ['E'], 2])
})
test('invoiced and received: credit notes off, sister companies left out', () => {
  const i = (id, o) => ({ id, no: id, kind: 'Tax Invoice', party: 'x', pid: null, d: '2026-12-10', inr: 100, net: 90, bk: null, z: false, sis: false, ...o })
  const f = figuresIn(D({ invoices: [i('1', {}), i('2', { kind: 'Credit Note', inr: -30 }), i('3', { sis: true }), i('4', { d: '2026-03-31' })], receipts: [{ id: 'r', d: '2027-01-02', no: '1', inv: '1', party: 'x', mode: null, bk: null, inr: 60, tds: 2, sis: false }] }), FY)
  assert.deepEqual([f.invoiced, f.invoices.length, f.received], [70, 2, 60])
})
test('net and after tax: nothing is guessed, each year has its own rate', () => {
  assert.deepEqual([figuresIn(D(), FY).net, figuresIn(D(), FY).after], [null, null])
  const ex = [{ m: '2026-12', name: 'Rent', inr: 13500, k: 'office' }, { m: '2026-03', name: 'Old', inr: 1, k: 'office' }]
  let f = figuresIn(D({ expenses: ex }), FY)
  assert.deepEqual([f.spent, f.net, f.tax, f.noTax], [13500, 20000, null, [2026]])
  f = figuresIn(D({ expenses: ex, tax: { 2026: { rate: 25, by: null, at: '' } } }), FY)
  assert.deepEqual([f.tax, f.after, f.rates], [5000, 15000, [25]])
  // a loss pays no tax
  assert.equal(figuresIn(D({ expenses: [{ ...ex[0], inr: 50000 }], tax: { 2026: { rate: 25, by: null, at: '' } } }), FY).after, -16500)
  // two financial years in one range: each part at its own rate
  const two = D({ bookings: [B('X', { closed: '2026-03-10', p: P(1000, 0) }), B('Y', { closed: '2026-04-10', p: P(2000, 0) })], expenses: [{ ...ex[0], m: '2026-03', inr: 200 }, { ...ex[0], m: '2026-04', inr: 1000 }], tax: { 2025: { rate: 10, by: null, at: '' }, 2026: { rate: 20, by: null, at: '' } } })
  assert.deepEqual([figuresIn(two, { from: '2026-03-01', to: '2026-04-30' }).tax, figuresIn(two, { from: '2026-03-01', to: '2026-04-30' }).after], [80 + 200, 1800 - 280])
})
test('costs on no booking count in their month, unless a rate is missing', () => {
  const f = figuresIn(D({ loose: [{ name: 'Empty moves', m: '2026-12', inr: -3500, open: false }, { name: 'Port', m: '2026-12', inr: -9, open: true }] }), FY)
  assert.deepEqual([f.looseInr, f.gross], [-3500, 30000])
})
test('by customer, POL and line', () => {
  const rows = figuresIn(D(), FY).closed, g = groupBy(rows, 'customer')
  assert.deepEqual(g.map((x) => [x.name, x.rows.length, x.n, x.noRates, x.freight, x.local]), [['TEST One', 2, 2, 0, 9000, 20000], ['TEST Two', 1, 0, 1, 0, 0]])
  assert.deepEqual(groupBy(rows, 'pol').map((x) => [x.name, x.rows.length]), [['Mersin', 3]]) // one port written in two ways
  assert.deepEqual(groupBy(rows, 'line').map((x) => [x.name, x.freight]), [['MSC', 18000], ['CMA CGM', -9000]])
})
test('comparison lines', () => {
  const d = D(), at = (r) => figuresIn(d, r), s = spanOf('range', '2027-01-02', '2026-12-21', '2026-12-31')
  const [a, b] = deltasOf(s, { of: (f) => f.gross, as: 'rupees' }, at, firstDay(d))
  assert.deepEqual([a.text, a.up, b.text], ['₹51,500', false, null]) // -9,000 against 42,500; a year ago there was no ERP
  assert.deepEqual(deltasOf(spanOf('month', '2027-01-02'), { of: (f) => f.booked.length, as: 'bookings' }, at, '2026-01-01').map((x) => [x.text, x.up]), [['1 booking', true], ['1 booking', true]])
})
test('what is not typed in yet; amounts in short', () => {
  assert.deepEqual(gapsIn(D({ no_office: ['2026-04', '2026-05', '2026-10', '2026-03'], no_salary: ['2026-04', '2026-06'], one_paid: ['2026-06'] }), FY), ['No office expense is typed for Apr to May 2026, Oct 2026.', 'No staff salary is entered for Apr 2026.', 'Jun 2026: one person was paid, so that salary is not shown or counted until an office expense is typed for the month.'])
  assert.equal(monthsList(['2026-12', '2027-01']), 'Dec 2026 to Jan 2027')
  assert.deepEqual([rsShort(2296000), rsShort(36575837), rsShort(-4250)], ['₹22.96 L', '₹3.66 Cr', '-₹4,250'])
})
