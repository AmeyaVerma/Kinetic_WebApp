import test from 'node:test'
import assert from 'node:assert/strict'
import { ageing, billsIn, billState, billWords, saleState } from '../../src/lib/moneyFigures.ts'

const o = (id, party, d, inr, cid = null) => ({ id, no: id, kind: 'Tax Invoice', z: false, cid, party, d, due: null, inr, late: 0, ff: null, nv: null })
const b = (id, d, kind, bal = 0, due = null) => ({ id, no: id, party: 'TEST', d, due, inr: 100, bal, kind, z: true, ff: null, nv: null, ref: null })

test('ageing: three bands by the date of the invoice, edges on day 30 and 60, one row per customer', () => {
  const l = ageing([o('1', 'TEST A', '2027-01-02', 10), o('2', 'TEST  a', '2026-12-03', 20), o('3', 'TEST A', '2026-12-02', 30), o('4', 'TEST B', '2026-11-03', 5), o('5', 'TEST B', '2026-11-02', 500), o('6', 'TEST C', null, 1)], '2027-01-02')
  assert.deepEqual(l.map((r) => [r.name, r.n, r.a, r.b, r.c, r.sum, r.oldest]), [['TEST B', 2, 0, 5, 500, 505, 61], ['TEST A', 3, 30, 30, 0, 60, 31], ['TEST C', 1, 1, 0, 0, 1, null]])
  assert.deepEqual(ageing([], '2027-01-02'), [])
})
test('purchase invoices: in the period, by kind, paid, open or past due', () => {
  const m = { bills: [b('1', '2026-12-31', 'local'), b('2', '2027-01-01', 'local', 50, '2027-01-01'), b('3', '2027-01-02', 'freight', 50, '2027-01-02'), b('4', null, 'local')] }
  const l = billsIn(m, { from: '2027-01-01', to: '2027-01-31' })
  assert.deepEqual(l.map((x) => x.id), ['2', '3'])
  assert.equal(billWords([...l, b('5', null, 'local')]), '2 local · 1 freight')
  assert.deepEqual([b('1', null, 'local', 0.4), ...l].map((x) => billState(x, '2027-01-02')), ['Paid', 'Past due', 'Open'])
})
test('a sales invoice is Paid once it is not in Outstanding', () => {
  const i = { id: 'x', kind: 'Tax Invoice', inr: 100 }
  assert.deepEqual([saleState(i, []), saleState(i, [o('x', 'T', null, 100)]), saleState(i, [o('x', 'T', null, 40)]), saleState({ ...i, kind: 'Credit Note' }, [])], ['Paid', 'Outstanding', 'Part paid', 'Credit note'])
})
