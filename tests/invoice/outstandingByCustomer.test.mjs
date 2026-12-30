// Capt. Khurana's Invoicing: what customers owe, per customer and in total. Run: node tests/invoice/outstandingByCustomer.run.mjs
import assert from 'node:assert/strict'
import { daysLate, outstandingByCustomer, owedAmount } from '../../src/lib/outstandingByCustomer.ts'
import { ageingByCustomer, ageingTotals } from '../../src/lib/receipts.ts'

let n = 0
const row = (o) => ({ invoice_id: `i${++n}`, invoice_ref: `R${n}`, doc: 'Draft', invoice_date: '2026-12-01', due_date: '2026-12-08', party_id: 'a', party_name: 'Alpha', currency: 'INR', total: o.balance, days_past_due: 0, booking_ref: null, ...o })
const rows = [
  row({ balance: '100000.10', total: '100000.10', days_past_due: 5 }), row({ balance: '0.20', days_past_due: 40, doc: 'Tax Invoice' }),
  row({ balance: 0, total: 50000, doc: 'Tax Invoice' }), // paid in full: not listed
  row({ party_id: 'b', party_name: 'Beta', balance: 309938 }), row({ party_id: 'b', party_name: 'Beta', balance: 1850, currency: 'USD', days_past_due: 1 }),
  row({ party_id: 'c', party_name: 'Gamma', balance: 900, currency: 'USD' }), row({ party_id: null, party_name: null, balance: 5, invoice_ref: null, due_date: null }),
]
const o = outstandingByCustomer(rows)
assert.equal(o.count, 6)
assert.deepEqual(o.totals, [{ currency: 'INR', due: 409943.3, overdue: 100000.3, tax: 0.2, proforma: 409943.1 }, { currency: 'USD', due: 2750, overdue: 1850, tax: 0, proforma: 2750 }], 'rupees and dollars stay apart')
assert.deepEqual(o.customers.map((c) => c.name), ['Beta', 'Alpha', 'No customer name', 'Gamma'], 'who owes most in rupees first')
assert.deepEqual(o.customers[0].due, [{ currency: 'INR', amount: 309938 }, { currency: 'USD', amount: 1850 }], 'one row per customer, both currencies on it')
assert.deepEqual(o.customers[1].invoices.map((i) => i.days), [40, 5], 'oldest first'); assert.equal(o.customers[1].oldest, 40)
assert.equal(o.customers[2].invoices[0].ref, 'Proforma'); assert.equal(o.customers[2].invoices[0].due, '2026-12-01', 'no due date: the invoice date, as the report counts it')
for (const t of o.totals) assert.equal(Math.round(o.customers.flatMap((c) => c.due).filter((d) => d.currency === t.currency).reduce((a, d) => a + d.amount * 100, 0)), Math.round(t.due * 100), 'customers add up to the total')
// the Tax Invoice part is the figure of Receipts and ageing on the same invoices
const tax = rows.filter((r) => r.doc === 'Tax Invoice' && Number(r.balance) > 0)
assert.equal(ageingTotals(ageingByCustomer(tax), 'INR').total, o.totals[0].tax)
assert.deepEqual(outstandingByCustomer([]), { customers: [], totals: [], count: 0, held: {} })
assert.equal(owedAmount('INR', 309938), '3,09,938.00'); assert.equal(owedAmount('USD', 309938), '309,938.00')
assert.equal(daysLate(1), '1 day overdue'); assert.equal(daysLate(24), '24 days overdue')
console.log('ok   outstanding per customer: totals, currencies, order, same figure as Receipts and ageing')
