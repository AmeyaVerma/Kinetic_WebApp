// One bank payment over several invoices (Siddharth, 24 Dec; SQL 3210): the sums the screen shows and sends.
import assert from 'node:assert/strict'
import { fitsWithTds, noTdsRoundOff, planOf, roundOffTds } from '../../src/components/finance/section/bankSeveral.ts'
const D = (id, open, taxable, o = {}) => ({ id, doc_no: id, kind: 'Tax Invoice', party: 'N', date: null, booking_ref: null, open, taxable, tds_done: 0, ...o })
const docs = [D('a', 245131, 207738.14), D('b', 420467, 356327.97), D('c', 372504, 315681.36), D('d', 35491.92, 30077.9), D('e', 109000, 92372.88), D('f', 5000, 4237)]
const P = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? { rate: v } : v]))
// five invoices, TDS on three, exactly the payment
let p = planOf(docs, P({ a: 2, b: 2, c: 2, d: 0, e: 0 }), 1164998.97)
assert.deepEqual([p.rows.length, p.total, p.tds, p.rest, p.ok], [5, 1164998.97, 17594.95, 0, true])
// the payment is less than they add up to: the last one takes what is left; one more has nothing and cannot be saved
p = planOf(docs, P({ a: 0, b: 0 }), 500000); assert.deepEqual([p.rows.map((r) => r.amount), p.rest, p.ok], [[245131, 254869], 0, true])
p = planOf(docs, P({ a: 0, b: 0, f: 0 }), 500000); assert.equal(p.ok, false); assert.match(p.rows[2].bad, /Nothing/)
// more than they add up to: the extra stays on the payment
p = planOf(docs, P({ d: 0 }), 50000); assert.deepEqual([p.rest, p.ok], [14508.08, true])
// typed amounts are kept and the others share the rest; too much, too little or more than is due is refused
p = planOf(docs, P({ a: { rate: 0, typed: '100000' }, b: 0 }), 300000); assert.deepEqual(p.rows.map((r) => r.amount), [100000, 200000]); assert.ok(p.ok)
assert.equal(planOf(docs, P({ f: { rate: 0, typed: '5001' } }), 90000).ok, false); assert.equal(planOf(docs, P({ f: { rate: 0, typed: '' } }), 90000).ok, false)
assert.equal(planOf(docs, P({ a: { rate: 0, typed: '200000' }, b: { rate: 0, typed: '200000' } }), 300000).ok, false); assert.equal(planOf(docs, {}, 100).ok, false)
// TDS already recorded on an earlier part payment is not cut again
assert.equal(planOf([D('x', 1000, 50000, { tds_done: 900 })], P({ x: 2 }), 5000).rows[0].tds, 100)
// short by just the 2% on all of them
assert.equal(fitsWithTds(docs, P({ a: 0, b: 0 }), 245131 + 420467 - 4154.76 - 7126.56), true); assert.equal(fitsWithTds(docs, P({ a: 0, b: 0 }), 665598), false); assert.equal(fitsWithTds(docs, P({ a: 0, b: 0 }), 600000), false)
// round-off (24 Dec): 0.50 short because the customer cut whole-rupee TDS. PF2627-0010 as it stood
assert.equal(roundOffTds(470909, 462927, 7981.5), 7982); assert.equal(roundOffTds(470909, 462928, 7981.5), 7981); assert.equal(roundOffTds(470909, 462900, 7981.5), 7981.5)
assert.equal(roundOffTds(1000, 999.5, 0), 0) // no TDS: nothing is rounded away
const N = [D('n', 470909, 399075), D('m', 100000, 84745.76), D('k', 50000, 42372.88)]
p = planOf(N, P({ n: 2 }), 462927); assert.deepEqual([p.rows[0].amount, p.tds, p.rest, p.ok], [462927, 7982, 0, true])
p = planOf(N, P({ n: 2 }), 462928); assert.deepEqual([p.rows[0].amount, p.tds, p.rest, p.ok], [462928, 7981, 0, true])
p = planOf(N, P({ n: { rate: 2, typed: '462927' } }), 462927); assert.deepEqual([p.tds, p.ok], [7982, true])
// rounded on each of three invoices: 7982 + 1695 + 847
p = planOf(N, P({ n: 2, m: 2, k: 2 }), 620909 - 7982 - 1695 - 847); assert.deepEqual([p.rows.map((r) => r.tds), p.rest, p.ok], [[7982, 1695, 847], 0, true])
// a real shortfall is still a part payment
p = planOf(N, P({ n: 2 }), 462900); assert.deepEqual([p.rows[0].amount, p.tds], [462900, 7981.5])
// F69: the NITCO payment of 23 Dec as it came, TDS rounded up on each of six invoices: every one is settled, none is left 2.92 short
const six = [D('60', 372504, 315681.12), D('61', 420467, 356327.6), D('62', 420467, 356327.6), D('63', 420467, 356327.6), D('64', 245131, 207738.4), D('65', 371408, 314752.2)]
p = planOf(six, P({ 60: 2, 61: 2, 62: 2, 63: 2, 64: 2, 65: 2 }), 2212298)
assert.deepEqual([p.rows.map((r) => r.tds), p.rows.map((r) => r.short), p.rest, p.ok], [[6314, 7127, 7127, 7127, 4155, 6296], [0, 0, 0, 0, 0, 0], 0, true])
// up to one rupee short settles an invoice with no TDS too, and is not called TDS
assert.equal(noTdsRoundOff(341476, 341475.4, 0), 0.6); assert.equal(noTdsRoundOff(341476, 341474.9, 0), 0)
p = planOf([D('q', 341476, 320557.51)], P({ q: 0 }), 341475.4); assert.deepEqual([p.rows[0].amount, p.tds, p.rows[0].round, p.rows[0].short, p.ok], [341475.4, 0, 0.6, 0, true])
// 1.60 short over two invoices: at most a rupee each; 2.40 over two is a real shortfall and is named on the last
p = planOf([D('q', 1000, 800), D('w', 2000, 1600)], P({ q: 0, w: 0 }), 2998.4); assert.deepEqual([p.rows.map((r) => r.round), p.rows.map((r) => r.short), p.rest], [[0.6, 1], [0, 0], 0])
p = planOf([D('q', 1000, 800), D('w', 2000, 1600)], P({ q: 0, w: 0 }), 2997.6); assert.deepEqual([p.rows.map((r) => r.round), p.rows.map((r) => r.short)], [[0, 0], [0, 2.4]])
// bills and other currencies are not rounded
p = planOf([D('b', 1000, null, { bill_source: 'zoho', bill_ref: 'x' })], P({ b: 0 }), 999.5); assert.deepEqual([p.rows[0].round, p.rows[0].short], [0, 0.5])
p = planOf([D('u', 1000, 800)], P({ u: 0 }), 999.5, false); assert.equal(p.rows[0].short, 0.5)
console.log('bank several: all checks passed')
