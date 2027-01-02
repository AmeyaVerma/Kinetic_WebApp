// kr/161: the rules of the Customers page, the scorecard and the credit page
import test from 'node:test'
import assert from 'node:assert/strict'
import { creditOf, customersIn, droppingOf, lostIn, monthsOf, names, pct, trendOf, windowOf } from '../../src/lib/customerFigures.ts'
import { linkNames, spanOf } from '../../src/lib/companyFigures.ts'
const T = '2027-01-02', part = (freight) => ({ sell: 0, inc: 0, buy: 0, freight, ls: 0, lc: 0, local: null, anc: 0 })
const bk = (id, customer, teu, booked, o = {}) => ({ id, ref: id, nv: false, type: null, customer, cid: null, pol: '', pod: '', fpod: '', line: null, agent: null, aid: null, n: teu, teu, booked, sailed: null, eta: null, closed: null, fx: 80, missing: [], lmiss: [], ...o })
const C = { today: T, pays: [], incentives: [], enquiries: [], owed: [], terms: [] }
const D = (bookings) => ({ today: T, usd: 80, bookings, loose: [], invoices: [], receipts: [], expenses: [] })

test('shares, profit of closed bookings only, incentive and payment days', () => {
  const rows = customersIn(D([bk('1', 'A', 30, '2026-12-01', { cid: 'a', closed: '2026-12-20', p: part(80 * 3000) }), bk('2', 'A', 10, '2026-12-05', { cid: 'a', w: part(80 * 9999) }), bk('3', 'B', 60, '2026-11-01', { cid: 'b', closed: '2026-12-01', p: part(80 * 1000) }), bk('4', '—', 0, '2026-11-01')]),
    { ...C, pays: [{ cid: 'a', party: 'A', paid: '2026-12-20', days: 10 }, { cid: 'a', party: 'A', paid: '2026-12-21', days: 20 }, { cid: 'a', party: 'A', paid: '2025-12-21', days: 900 }],
      incentives: [{ cid: 'a', customer: 'A', cur: 'USD', amt: 300, closed: '2026-12-20', paid_on: '2026-12-22', paid: 300 }, { cid: 'a', customer: 'A', cur: 'USD', amt: 100, closed: null, paid_on: null, paid: null }],
      enquiries: [{ cid: 'a', customer: 'A', d: '2026-12-01', status: 'Won' }, { cid: 'a', customer: 'A', d: '2026-12-02', status: 'Lost' }] }, spanOf('fy', T))
  assert.deepEqual(rows.map((r) => [r.name, r.teu]), [['B', 60], ['A', 40], ['', 0]])
  const a = rows[1]
  assert.deepEqual([pct(a.share), a.usd, pct(a.profitShare), a.inc, a.incPaid, a.days, a.won, a.asked], ['40%', 3000, '75%', 300, 300, 15, 1, 2])
})
test('a year is judged by its last 90 days against the 90 before', () => {
  const w = windowOf(spanOf('fy', T)); assert.deepEqual([w.now.from, w.was.from, w.was.to], ['2026-10-05', '2026-07-07', '2026-10-04'])
  const t = (...r) => trendOf(r.map(([teu, d], i) => bk(String(i), 'A', teu, d)), w).trend
  assert.equal(t([10, '2026-08-01'], [5, '2026-11-01']), 'Dropping'); assert.equal(t([10, '2026-08-01'], [20, '2026-11-01']), 'Rising'); assert.equal(t([10, '2026-08-01'], [10, '2026-11-01']), 'Steady')
  assert.equal(t([5, '2026-11-01']), 'New'); assert.equal(t([5, '2026-05-01']), 'Quiet'); assert.equal(t([5, '2026-05-01'], [5, '2026-11-01']), 'Rising')
  assert.deepEqual(droppingOf(customersIn(D([bk('1', 'A', 10, '2026-08-01'), bk('2', 'B', 30, '2026-08-01')]), C, spanOf('fy', T))).map((r) => r.name), ['B', 'A'])
})
test('credit: over the limit, pays late, in order, not set', () => {
  const t = (id, limit, days) => ({ id, name: id, limit, days, by: null, at: null }), owe = (cid, inr) => ({ cid, party: cid, inr }), pay = (cid, days) => ({ cid, party: cid, paid: '2026-12-01', days })
  const r = creditOf({ ...C, terms: [t('a', 100, 30), t('b', 100, 10), t('c', 100, 30), t('d', null, null), t('e', 0, null)], owed: [owe('a', 150), owe('b', 50), owe('c', 100), owe('d', 999), owe('e', 1)], pays: [pay('a', 40), pay('b', 11), pay('c', 30)] })
  assert.deepEqual(Object.fromEntries(r.map((x) => [x.name, [x.standing, x.late]])), { a: ['Over limit', true], e: ['Over limit', false], b: ['Pays late', true], d: ['Not set', false], c: ['In order', false] })
})
test('months by ETD run to this month; a name takes the link of the same name', () => {
  assert.deepEqual(monthsOf([bk('1', 'A', 5, T, { sailed: '2026-11-03' }), bk('2', 'A', 2, T)], T), { months: [{ ym: '2026-11', teu: 5 }, { ym: '2026-12', teu: 0 }, { ym: '2027-01', teu: 0 }], noEtd: 1 })
  assert.deepEqual(linkNames([bk('1', 'Acme Ltd', 1, T, { cid: 'x' }), bk('2', 'ACME LTD.', 1, T), bk('3', 'Two', 1, T), bk('4', '—', 1, T)], [{ id: 'p', name: 'Two' }, { id: 'q', name: 'Two' }]).map((b) => b.cid), ['x', 'x', null, null])
  assert.equal(names(['A', 'B', 'C', 'D', 'E']), 'A, B, C and 2 more'); assert.equal(names(['A', 'B']), 'A and B')
})
test('lost enquiries: why, conversion of the decided ones, the gap per TEU and TEUs', () => {
  const e = (id, status, o = {}) => ({ id, d: '2026-12-10', customer: 'A', pol: 'Izmir', pod: 'Nhava Sheva', fpod: 'ICD Tumb', agent: null, status, reason: null, note: null, rate: null, cur: 'USD', wanted: null, boxes: [], ...o })
  const teu = (t) => (t.startsWith('2') ? 1 : t.startsWith('4') ? 2 : 0), f = lostIn({ ...C, enquiries: [e('w', 'Won'), e('o', 'Open'), e('old', 'Lost', { d: '2025-01-01', reason: 'rate', wanted: 1 }),
    e('r', 'Lost', { reason: 'rate', wanted: 890, boxes: [{ type: '20GP', n: 3, rate: 940 }] }), e('f', 'Lost', { reason: 'rate', wanted: 1800, boxes: [{ type: '40HC', n: 2, rate: 2000 }, { type: '20GP', n: 1, rate: 900 }], d: '2026-12-12' }),
    e('i', 'Lost', { reason: 'rate', wanted: 100, cur: 'INR', boxes: [{ type: '20GP', n: 1, rate: 200 }] }), e('t', 'Lost', { reason: 'transit_time' })] }, { from: '2026-12-01', to: '2026-12-31' }, teu)
  assert.deepEqual([f.won, f.decided, f.open, f.teu, f.unsized, f.gap, f.gapN], [1, 5, 1, 9, 1, 75, 2])
  assert.deepEqual(f.why.map((w) => [w.reason, w.n, pct(w.share)]), [['rate', 3, '75%'], ['transit_time', 1, '25%']])
  assert.deepEqual([f.lost[0].e.id, f.lost[0].lane, f.lost[0].sells.length, f.lost[0].sell, f.lost[0].lostTo], ['f', 'Izmir → ICD Tumb', 2, 2000, 1800])
})
