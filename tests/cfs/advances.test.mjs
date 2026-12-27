// Fedrex: what is left of a customer's advance, and which customer a bank line is from. Made-up names and amounts. Run: node tests/cfs/advances.test.mjs
import assert from 'node:assert/strict'
const { advanceSums, customerOfLine } = await import('../../src/lib/cfs/advances.ts')
const row = (id, o) => ({ id, adv_no: id, kind: 'advance', of_id: null, customer_id: 'c', customer_name: 'C', received_on: '2026-12-01', mode: 'IMPS', reference: 'U', amount: 1000, voided_at: null, ...o })
const rows = [row('a'), row('r1', { kind: 'refund', of_id: 'a', amount: 200 }), row('r2', { kind: 'refund', of_id: 'a', amount: 50, voided_at: 'x' }), row('v', { voided_at: 'x' }), row('d', { kind: 'deposit', amount: '500.10' })]
const s = advanceSums(rows, [{ id: 'a', left_amount: '300' }, { id: 'd', left_amount: 500.1 }])
assert.deepEqual(s.map((x) => [x.a.id, x.back, x.used, x.left]), [['a', 200, 500, 300], ['v', 0, 0, 0], ['d', 0, 0, 500.1]], 'refunds are rows of their advance; a voided one counts nowhere')
const line = (narration) => ({ id: 'l', narration, ref: null, debit: 0, credit: 5000, free: 5000 }); const cs = [{ id: '1', name: 'Alpha Example Traders' }, { id: '2', name: 'Bravo Sample Imports' }]
assert.equal(customerOfLine(line('NEFT BRAVO SAMPLE IMP'), cs), '2')
assert.equal(customerOfLine(line('NEFT 12345'), cs), null, 'no name: no guess')
assert.equal(customerOfLine(line('NEFT 12345'), [cs[0]]), null, 'one customer in the list is still no reason')
assert.equal(customerOfLine(line('ALPHA AND BRAVO'), cs), null, 'two names: no guess')
console.log('Fedrex advances: passed')
