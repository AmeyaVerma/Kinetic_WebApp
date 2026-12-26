// node tests/payments/cost-type.test.mjs
import assert from 'node:assert/strict'
import { costTypeOf, isNvCostType } from '../../src/lib/nvCostType.ts'
const inv = (names, vendor = null, kind = 'local') => ({ vendor, kind, charges: names.map((name) => ({ name, qty: null, rate: null, cur: null, inr: null })) })
assert.equal(costTypeOf(null), null)
assert.equal(costTypeOf(inv(['ROAD HAULAGE ICD TO PORT', 'FUEL SURCHARGE'])), 'haulage')
assert.equal(costTypeOf(inv(['TERMINAL HANDLING CHARGE', 'THC ORIGIN'])), 'terminal')
assert.equal(costTypeOf(inv(['LIFT ON', 'Lift-Off'])), 'depot')
assert.equal(costTypeOf(inv(['SLOT 20GP', 'TERMINAL HANDLING'])), 'slot')
assert.equal(costTypeOf(inv(['CONTAINER WASHING'])), 'repair')
assert.equal(costTypeOf(inv(['LIFT ON', 'TRANSPORT'])), null, 'two different things: a person chooses')
assert.equal(costTypeOf(inv([], 'SAMPLE TRUCKING CO')), 'haulage')
assert.equal(costTypeOf(inv([], null, 'freight')), 'slot')
assert.equal(costTypeOf(inv(['ADMINISTRATION FEE'])), null)
assert.ok(isNvCostType('slot') && !isNvCostType('freight') && !isNvCostType(null))
console.log('cost types: ok')
