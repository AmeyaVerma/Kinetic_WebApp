// kr/170: alerts, exceptions only
import test from 'node:test'
import assert from 'node:assert/strict'
import { alertsOf, belowFloor, idleIn } from '../../src/lib/alerts.ts'
const T = '2027-01-31', W = (usd) => ({ sell: 0, inc: 0, buy: 0, freight: usd * 80, local: null, ls: null, lc: null, anc: 0 })
const bk = (id, teu, per, o = {}) => ({ id, ref: id, nv: false, customer: 'Nitco Ltd', cid: 'n', pol: 'Mersin', pod: 'Nhava Sheva', fpod: '', line: 'MSC', agent: '', aid: null, n: teu, teu, fx: 80, booked: '2027-01-05', closed: null, missing: [], lmiss: [], w: per === null ? null : W(per * teu), ...o })
test('below the floor: open bookings with both rates, the lowest first; the floor itself is in order', () => {
  const rows = [bk('A', 5, 0), bk('B', 2, 49.99), bk('C', 2, 50), bk('D', 3, null), bk('E', 4, 10, { closed: '2027-01-20', p: W(40), w: null }), bk('F', 9, -20)]
  assert.deepEqual(belowFloor(rows, 50).map((x) => [x.b.ref, x.per]), [['F', -20], ['A', 0], ['B', 49.99]]); assert.deepEqual(belowFloor(rows, null), []); assert.deepEqual(belowFloor([bk('G', 1, 25)], 0), [])
})
test('no booking in 30 days: counted from the last one; 30 days is not yet late, a year ago is no longer a customer', () => {
  const r = (c, d, teu = 2) => bk(c + d, teu, 100, { customer: c, cid: c, booked: d })
  const l = idleIn([r('A', '2027-01-01'), r('B', '2026-12-31', 3), r('B', '2026-11-10', 4), r('C', '2026-10-01', 9), r('D', '2025-12-01'), r('E', '2026-12-01'), r('E', '2027-01-30'), r('—', '2026-12-01')], T)
  assert.deepEqual(l.map((x) => [x.name, x.last, x.days, x.teu90]), [['B', '2026-12-31', 31, 7], ['C', '2026-10-01', 122, 0]])
  const two = idleIn([bk('1', 2, 1, { customer: 'Adi Corp', cid: 'x', booked: '2026-11-10' }), bk('2', 3, 1, { customer: 'ADI CORP.', cid: 'y', booked: '2026-12-05' })], T)
  assert.deepEqual(two.map((x) => [x.key, x.last, x.teu90]), [['y', '2026-12-05', 5]])
})
test('all four together; a limit not reached and a customer without a limit are not listed', () => {
  const owed = (cid, inr) => ({ id: cid, no: '', kind: '', z: false, cid, party: cid, d: T, due: null, inr, late: 0, ff: null, nv: null }), term = (id, limit) => ({ id, name: id, limit, days: null, by: null, at: null })
  const c = { today: T, pays: [], incentives: [], enquiries: [], owed: [owed('a', 500), owed('b', 900), owed('c', 100), owed('d', 9999)], terms: [term('a', 300), term('b', 200), term('c', 100), term('d', null)] }
  const a = alertsOf({ today: T, bookings: [bk('A', 5, 0)] }, c, 50, [{ id: 'x', nv: false, ref: 'X', line: 'MSC', n: 1, billed: 1140, payable: 1000, excess: 140 }])
  assert.deepEqual(a.credit.map((x) => x.key), ['b', 'a']); assert.deepEqual([a.below.length, a.idle.length, a.over.length, a.n], [1, 0, 1, 4])
})
