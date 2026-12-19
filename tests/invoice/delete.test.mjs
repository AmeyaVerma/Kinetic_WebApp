// SQL 1940: the line the Admin Delete box shows about the payments. Run: node tests/invoice/delete.test.mjs
import assert from 'node:assert/strict'
import { paymentsLine } from '../../src/lib/invoiceDelete.ts'

const r = (o = {}) => ({ id: 'r', received_on: '2026-12-19', amount: 35492, tds: 0, currency: 'INR', mode: 'Bank transfer', reference: 'UTR1', from_advance: false, ...o })
assert.equal(paymentsLine([], 'void', 'INR'), 'No payment is recorded on it.')
assert.match(paymentsLine([r()], 'void', 'INR'), /^₹35,492\.00 received is voided with your reason\.$/)
assert.match(paymentsLine([r()], 'credit', 'INR'), /kept as customer credit/)
assert.match(paymentsLine([r({ from_advance: true })], 'credit', 'INR'), /came from an advance and goes back to that advance/)
assert.doesNotMatch(paymentsLine([r({ from_advance: true })], 'credit', 'INR'), /customer credit/)
assert.match(paymentsLine([r({ tds: 700 })], 'credit', 'INR'), /TDS of ₹700\.00 is voided with the payment and is not carried into the credit/)
assert.match(paymentsLine([r({ currency: 'USD', amount: 100 })], 'void', 'USD'), /^USD 100\.00 received/)
console.log('invoice delete ok')
