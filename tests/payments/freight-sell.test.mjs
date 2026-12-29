// SQL 4052: the ocean freight of an invoice follows the booking's sell. Run: node tests/payments/freight-sell.test.mjs
import assert from 'node:assert/strict'
import { isOceanLine, takeSell } from '../../src/lib/freightSell.ts'
for (const n of ['OCEAN FREIGHT', 'Ocean Freight Charges', 'OCEAN FREIGHT (GST)', 'SEA FREIGHT', 'FREIGHT CHARGES', '20GP FREIGHT CHARGES', 'Air freight']) assert.equal(isOceanLine(n), true, n)
for (const n of ['FREIGHT CERTIFICATE', '20GP BUSY SEASON RAIL FREIGHT', 'THC', '', null]) assert.equal(isOceanLine(n), false, String(n))
let k = 0
const make = (r) => ({ key: `n${++k}`, name: 'OCEAN FREIGHT', qty: r.qty, rate: r.rate, currency: r.currency, exRate: 0, discount: 0 })
const row = (o = {}) => ({ type: '20GP', qty: 2, upto: false, currency: 'USD', rate: 950, ...o }), sell = (...l) => ({ lines: l, missing: null })
const line = (o = {}) => ({ key: 'a', name: 'OCEAN FREIGHT', qty: 2, rate: 950, currency: 'USD', exRate: 84, discount: 0, discountPct: 0, narration: 'x', ...o }), thc = line({ key: 't', name: 'THC', rate: 8450, currency: 'INR', exRate: 1 })
const right = [line(), thc]
assert.equal(takeSell(right, sell(row()), true, make), right) // nothing differs: the same array
assert.deepEqual(takeSell([line({ qty: 5, rate: 1, discount: 3, discountPct: 2 }), thc], sell(row()), true, make), right) // typed over: the sell again, the rest stays
assert.deepEqual(takeSell([line({ rate: 1, currency: 'INR', exRate: 1 })], sell(row()), true, make)[0].exRate, 0) // another currency asks its own rate
assert.equal(takeSell([thc], sell(row()), true, make).length, 2); assert.equal(takeSell([thc], sell(row()), true, make)[0].rate, 950) // freight invoice without the line: put first
const local = [thc]; assert.equal(takeSell(local, sell(row()), false, make), local) // a local invoice gets none
assert.deepEqual(takeSell([line(), line({ key: 'b', rate: 7 })], sell(row()), true, make).map((l) => l.key), ['a']) // one too many goes
const two = takeSell([line({ rate: 1500 })], sell(row(), row({ type: '40HC', rate: 1500, qty: 1 })), true, make)
assert.deepEqual(two.map((l) => [l.qty, l.rate]).sort(), [[1, 1500], [2, 950]])
const part = [line({ qty: 1 })]; assert.equal(takeSell(part, sell(row({ upto: true, qty: 3 })), true, make), part) // one customer's containers
assert.equal(takeSell([line({ qty: 9 })], sell(row({ upto: true, qty: 3 })), true, make)[0].qty, 3)
const none = [line({ rate: 5 })]; assert.equal(takeSell(none, { lines: [], missing: 'not entered' }, true, make), none)
console.log('freight-sell: all right')
