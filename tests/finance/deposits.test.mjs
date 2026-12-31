import assert from 'node:assert/strict'
import { canUse, daysSince, daysWord, heldSum, isDue, stateOf, viewOf } from '../../src/lib/deposits.ts'
const d = (o) => ({ no: 'A', left: 100, voided_at: null, empty_on: null, ...o })
const rows = [d({ no: '1' }), d({ no: '2', empty_on: '2026-12-20' }), d({ no: '3', empty_on: '2026-12-10' }), d({ no: '4', left: 0, empty_on: '2026-12-01' }), d({ no: '5', voided_at: 'x' })]
assert.deepEqual(viewOf(rows, 'after').map((x) => x.no), ['3', '2'], 'longest waiting first; a settled one is not in it')
assert.deepEqual(viewOf(rows, 'with').map((x) => x.no), ['1', '2', '3'])
assert.equal(viewOf(rows, 'all').length, 5)
assert.equal(heldSum(rows), 300)
assert.equal(isDue(rows[0]), false)
assert.equal(stateOf(rows[4]).text, 'Voided'); assert.equal(stateOf(rows[3]).text, 'Settled'); assert.equal(stateOf(rows[1]).tone, 'warn')
assert.equal(daysSince('2026-12-30', '2026-12-31'), 1); assert.equal(daysWord(0), 'today'); assert.equal(daysWord(3), '3 days ago')
assert.equal(canUse(5000, { balance: 1180, rate: 1 }), 1180); assert.equal(canUse(850, { balance: 100, rate: 85 }), 10)
console.log('deposits: all passed')
