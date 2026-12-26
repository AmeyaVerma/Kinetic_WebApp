// Receipts, ageing and quotation rules (Phase 12a). Pure maths, no database.
import assert from 'node:assert/strict'
import * as r from '../../src/lib/receipts.ts'
import * as q from '../../src/lib/quoteRules.ts'

// an issued credit note is not owed; it never makes the balance negative, and a round-off settles the paise (SQL 3302, 3351)
assert.equal(r.balanceOf(11800, [], 1180), 10620); assert.equal(r.balanceOf(11800, [{ amount: 10619.4, tds_amount: 0, round_off: 0.6 }], 1180), 0)
assert.equal(r.balanceOf(11800, [{ amount: 11800, tds_amount: 0 }], 1180), 0); assert.equal(r.balanceOf(100, [{ amount: 60, tds_amount: 0 }]), 40)

// cash written as Other (SQL 3665)
assert.equal(r.saysCash('Other', 'Cash given at office'), true); assert.equal(r.saysCash('Other', 'UTR1', 'by CASH'), true)
assert.equal(r.saysCash('Other', 'CASHEW TRADERS', null), false); assert.equal(r.saysCash('Bank transfer', 'cash deposit'), false); assert.equal(r.saysCash('Cash', 'cash'), false)

// buckets: days past the due date
assert.equal(r.bucketOf(-3), 'Not due'); assert.equal(r.bucketOf(0), 'Not due')
assert.equal(r.bucketOf(1), '0-30'); assert.equal(r.bucketOf(30), '0-30')
assert.equal(r.bucketOf(31), '31-60'); assert.equal(r.bucketOf(60), '31-60')
assert.equal(r.bucketOf(61), '61-90'); assert.equal(r.bucketOf(90), '61-90')
assert.equal(r.bucketOf(91), '90+'); assert.equal(r.bucketOf(400), '90+')

// settled = cash + TDS of the receipts not voided; the balance is what is still owed
const rec = [
  { amount: 500, tds_amount: 10 },
  { amount: 300.1, tds_amount: 0 },
  { amount: 999, tds_amount: 999, voided_at: '2026-12-01' },
]
assert.equal(r.settledOf(rec), 810.1)
assert.equal(r.balanceOf(1180, rec), 369.9)
assert.equal(r.balanceOf(810.1, rec), 0)
assert.equal(r.balanceOf(1180, []), 1180)
// 0.1 + 0.2 style drift never shows up
assert.equal(r.settledOf([{ amount: 0.1, tds_amount: 0 }, { amount: 0.2, tds_amount: 0 }]), 0.3)
// up to a rupee given up settles the invoice (3302)
assert.equal(r.balanceOf(341476, [{ amount: 341475.4, tds_amount: 0, round_off: 0.6 }]), 0)
assert.equal(r.maxNextReceipt(-5), 0)

// ageing per customer and currency; currencies are never added together
const rows = [
  { invoice_id: 'a', invoice_ref: 'A', party_id: 'p1', party_name: 'ACME', currency: 'USD', balance: 100, days_past_due: 10 },
  { invoice_id: 'b', invoice_ref: 'B', party_id: 'p1', party_name: 'ACME', currency: 'USD', balance: 250.5, days_past_due: 45 },
  { invoice_id: 'c', invoice_ref: 'C', party_id: 'p1', party_name: 'ACME', currency: 'INR', balance: 9000, days_past_due: 95 },
  { invoice_id: 'd', invoice_ref: 'D', party_id: 'p2', party_name: 'ZED', currency: 'USD', balance: 40, days_past_due: -2 },
  { invoice_id: 'e', invoice_ref: 'E', party_id: 'p2', party_name: 'ZED', currency: 'USD', balance: 60, days_past_due: 120 },
]
const lines = r.ageingByCustomer(rows)
assert.equal(lines.length, 3)
const acmeUsd = lines.find((l) => l.party === 'ACME' && l.currency === 'USD')
assert.deepEqual(acmeUsd.buckets, { 'Not due': 0, '0-30': 100, '31-60': 250.5, '61-90': 0, '90+': 0 })
assert.equal(acmeUsd.total, 350.5); assert.equal(acmeUsd.invoices, 2)
assert.equal(lines.find((l) => l.currency === 'INR').buckets['90+'], 9000)
const t = r.ageingTotals(lines, 'USD')
assert.equal(t.total, 450.5); assert.equal(t['Not due'], 40); assert.equal(t['90+'], 60)
// the overdue list: past due only, oldest first
const od = r.overdueList(rows)
assert.deepEqual(od.map((x) => x.invoice_id), ['e', 'c', 'b', 'a'])

// quotations: default validity by lane
assert.equal(q.defaultValidityDays('Istanbul, Turkey'), 14)
assert.equal(q.defaultValidityDays('Genoa'), 21)
assert.equal(q.defaultValidityDays('La Spezia (Italy)'), 21)
assert.equal(q.defaultValidityDays('Nhava Sheva'), null)
assert.equal(q.defaultValidityDays(''), null)
assert.equal(q.defaultValidTill('Mersin', '2026-12-01'), '2026-12-15')
assert.equal(q.defaultValidTill('Genoa', '2026-12-20'), '2027-01-10')
assert.equal(q.defaultValidTill('Dubai', '2026-12-01'), null)
// margin: below zero needs approval; zero or more does not
assert.equal(q.marginPct(100, 80), 20); assert.equal(q.marginPct(0, 10), null)
assert.equal(q.needsApproval(100, 101), true); assert.equal(q.needsApproval(100, 100), false); assert.equal(q.needsApproval(100, 40), false)
assert.equal(q.canBecomeBooking('Road'), false); assert.equal(q.canBecomeBooking('Air'), true)
assert.deepEqual([...q.QUOTE_MODES], ['Sea FCL', 'Sea LCL', 'Air', 'Road'])
console.log('receipts, ageing and quotation rules: all passed')
