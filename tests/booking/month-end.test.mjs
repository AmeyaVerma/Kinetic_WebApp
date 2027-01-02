// kr/171: the month-end MD report
import test from 'node:test'
import assert from 'node:assert/strict'
import { mdReport, monthRange, monthsToShow, reportTables } from '../../src/lib/mdReport.ts'
const P = (usd) => ({ sell: 0, inc: 0, buy: 0, freight: usd * 80, local: 1000, ls: 3000, lc: 2000, anc: 0 })
const bk = (id, teu, o = {}) => ({ id, ref: id, nv: false, type: 'Import', customer: 'Nitco Ltd', cid: 'n', pol: 'Mersin', pod: 'Nhava Sheva', fpod: '', line: 'MSC', agent: 'GNW', aid: 'g', n: teu, teu, fx: 80, booked: '2026-12-05', sailed: null, eta: null, closed: null, missing: [], lmiss: [], ...o })
const inv = (no, d, inr) => ({ id: no, no, kind: 'Tax Invoice', party: 'Nitco Ltd', pid: 'n', d, inr, net: inr, bk: null, z: false, sis: false })
const T = '2027-01-01'
const data = (o = {}) => ({
  company: { from: '2025-12-01', today: T, usd: 80, bookings: [bk('A', 4, { closed: '2026-12-20', p: P(400) }), bk('B', 2, { booked: '2027-01-01' }), bk('C', 10, { booked: '2026-11-10', w: P(100) }), bk('D', 3, { booked: '2026-10-01', closed: '2026-12-31', missing: ['Buy'], p: null })], loose: [],
    invoices: [inv('1', '2026-12-31', 20000000), inv('2', '2027-01-01', 7), inv('3', '2026-11-30', 500)], receipts: [], outstanding: { n: 0, inr: 0 }, expenses: [], no_office: ['2026-12'], no_salary: [], one_paid: [], tax: {} },
  customers: { today: T, pays: [{ id: 'p', no: '1', cid: 'n', party: 'Nitco Ltd', asked: '2026-12-01', paid: '2026-12-11', days: 10, bk: null, nv: false }], incentives: [], enquiries: [], owed: [], terms: [] },
  money: { today: T, bills: [], unread: 0, kinds: {}, owed: [{ id: '1', no: '1', kind: 'tax', z: false, cid: 'n', party: 'Nitco Ltd', d: '2026-10-01', due: null, inr: 700, late: 0, ff: null, nv: null }] },
  agents: { usd: 80, rows: [] }, soa: { credit: 50, paid: 90, net: -40, blank: 0, agents: [] }, rates: { today: T, usd: 80, target_margin: null, rows: [] }, report: { today: T, rows: [] }, over: [], settings: [{ key: 'margin_floor', scope: '', value: 50 }], funds: null, ...o,
})
const F = { weeks: [{ key: '00', label: 'Already due', need: 5, come: 2, run: -3 }, { key: '2027-01-04', label: '', need: 0, come: 0, run: -3 }], next30: { need: 5, come: 2 }, noBills: false, left: 1, of: 2 }
const make = (o) => mdReport({ month: '2026-12-01', at: '2026-12-31T19:00:00Z', by: null, data: data(o) }, F)
test('only what belongs to the month is in its figures; the day it was made is India\'s', () => {
  const r = make(), row = (k) => r.sections[0].tables[0].rows.find((x) => x[0] === k)
  assert.deepEqual([r.month, r.made], ['December 2026', '2027-01-01']); assert.deepEqual(r.cover.map((c) => c.value), ['₹2.00 Cr', '₹0', '4', 'USD 400'])
  assert.deepEqual(row('Invoiced'), ['Invoiced', '₹2,00,00,000', '₹500', '—', '₹2,00,00,500']); assert.deepEqual(row('TEUs'), ['TEUs', '4', '10', '—', '17']); assert.deepEqual(row('Freight profit, closed'), ['Freight profit, closed', 'USD 400', '—', '—', 'USD 400']); assert.equal(row('Net profit')[1], '—')
  const notes = r.sections[0].tables[0].notes.join(' '); assert.match(notes, /1 booking closed in the month has no sell or buy .*: D\./); assert.match(notes, /No office expense is typed for Dec 2026/)
})
test('profit, customers, lanes, Outstanding, funds and alerts', () => {
  const r = make(), t = (s, i) => r.sections[s].tables[i]
  assert.deepEqual(t(1, 0).rows, [['Nitco Ltd', '2', '7', '400', '100', '1,000', '0']]); assert.deepEqual(t(1, 0).total.slice(0, 4), ['Total', '2', '7', '400'])
  assert.deepEqual(t(2, 0).rows, [['Nitco Ltd', '1', '4', '100%', '400', '100%', '10 days']]); assert.deepEqual(t(2, 1).rows, [['Nitco Ltd', '4', '10', '6']])
  assert.equal(t(3, 1).rows[0][0], 'Mersin to Nhava Sheva'); assert.deepEqual(t(3, 2).rows[0].slice(0, 3), ['GNW', '1', '4'])
  assert.deepEqual(t(4, 0).rows, [['Nitco Ltd', '1', '0', '0', '700', '700']]); assert.deepEqual(t(4, 1).rows, [['Already due', '5', '2', '-3', '-3']]); assert.deepEqual([r.sections[4].cards[3].value, r.sections[4].cards[3].sub], ['USD 40', 'we owe'])
  assert.deepEqual(t(5, 0).rows, [['C', 'Nitco Ltd', 'Mersin to Nhava Sheva', 'MSC', '10']]); assert.match(t(5, 2).none, /No credit limit is set/); assert.match(make({ settings: [] }).sections[5].tables[0].none, /No margin floor is set/)
  for (const s of r.sections) for (const q of s.tables) { assert.equal(q.cols.reduce((a, c) => a + c.w, 0), 100, q.title); for (const l of [...q.rows, ...(q.total ? [q.total] : [])]) assert.equal(l.length, q.cols.length, q.title) }
})
test('the Excel holds every table, a table without a row says why', () => {
  const t = reportTables(make()); assert.equal(t.length, 16); assert.deepEqual(t[0].rows[5], ['Freight profit, closed (USD)', '400', '—', '—', '400']); assert.deepEqual(t.find((x) => /credit limit/.test(x.title)).rows, [['No credit limit is set, so this is not checked.']]); assert.equal(t[9].title, '5. Outstanding and funds')
})
test('the months to show', () => {
  assert.deepEqual(monthRange('2026-02'), { from: '2026-02-01', to: '2026-02-28' }); assert.deepEqual(monthsToShow('2027-01-02', '2026-10-15', []), ['2026-12', '2026-11', '2026-10']); assert.deepEqual(monthsToShow('2027-01-02', null, ['2026-12']), ['2026-12']); assert.equal(monthsToShow('2027-01-31', '2020-01-01', []).length, 12)
})
