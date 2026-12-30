// kr/066: one rule for what customers owe. The words of a proforma, what is counted, and one customer's account.
import assert from 'node:assert/strict'
import { heldWords, proformaState } from '../../src/lib/proformaState'
import { isOwed, outstandingByCustomer, owedAmount } from '../../src/lib/outstandingByCustomer'
import { docWord, leftOn, partyAccount, settledOn } from '../../src/lib/partyAccount'

let n = 0
const is = (what, got, want) => { assert.deepEqual(got, want, what); n++ }
const today = '2026-12-28'
const pf = (o = {}) => ({ type: 'AR', doc_kind: 'Proforma', made_in_erp: true, locked_at: null, status: 'Draft', grand_total: 100, due_date: '2026-12-31', ...o })

// the word in the list
is('approved, not due yet', proformaState(pf(), 100, 'Approved', today), 'Unpaid')
is('approved, past its date', proformaState(pf({ due_date: '2026-12-27' }), 100, 'Approved', today), 'Overdue')
is('due today is not late', proformaState(pf({ due_date: today }), 100, 'Approved', today), 'Unpaid')
is('approved, part paid', proformaState(pf(), 40, 'Approved', today), 'Part paid')
is('part paid but never approved: the approval word, as in the reports', [proformaState(pf(), 40, null, today), proformaState(pf(), 40, 'Rejected', today), proformaState(pf(), 40, undefined, today)], ['Not sent for approval', 'Rejected', 'Part paid'])
is('paid in full', proformaState(pf({ due_date: '2026-12-01' }), 0, 'Approved', today), 'Paid')
is('waiting', proformaState(pf({ due_date: '2026-12-01' }), 100, 'Waiting', today), 'Pending approval')
is('rejected', proformaState(pf(), 100, 'Rejected', today), 'Rejected')
is('never sent', proformaState(pf({ due_date: '2026-12-01' }), 100, null, today), 'Not sent for approval')
is('changed after approval', proformaState(pf(), 100, 'Changed', today), 'Not sent for approval')
is('taken back', proformaState(pf(), 100, 'Withdrawn', today), 'Not sent for approval')
is('approvals not read: no claim', proformaState(pf(), 100, undefined, today), null)
is('cancelled keeps its word', proformaState(pf({ status: 'Cancelled' }), 100, 'Approved', today), null)
is('a tax invoice keeps its word', proformaState(pf({ doc_kind: 'Tax Invoice' }), 100, 'Approved', today), null)

// what is counted
const row = (id, doc, balance, pay_status, days = 1) => ({ invoice_id: id, invoice_ref: id, doc, invoice_date: '2026-12-01', due_date: null, party_id: 'p', party_name: 'TEST', currency: 'INR', total: balance, balance, days_past_due: days, booking_ref: null, pay_status })
const list = [row('t1', 'Tax Invoice', 300, 'Overdue'), row('p1', 'Proforma', 200, 'Pending', 0), row('p2', 'Proforma', 5000, 'Waiting for approval'), row('p3', 'Proforma', 6000, 'Rejected'), row('p4', 'Proforma', 7000, 'Not sent for approval'), row('t2', 'Tax Invoice', 0, 'Paid')]
const o = outstandingByCustomer(list)
is('only approved proformas and tax invoices', [o.count, o.totals[0].due, o.totals[0].overdue, o.totals[0].tax, o.totals[0].proforma], [2, 500, 300, 300, 200])
is('the same test for the other cards', list.filter(isOwed).map((r) => r.invoice_id), ['t1', 'p1'])
is('an older database has no such word: all count, as before', outstandingByCustomer(list.map(({ pay_status, ...r }) => r)).count, 5)
is('rupees in the Indian way, dollars not', [owedAmount('INR', 1234567), owedAmount('USD', 1234567)], ['12,34,567.00', '1,234,567.00'])
is('what is not counted, in words', heldWords({ n: 3, inr: 1, by: { Rejected: { n: 1, inr: 1 }, 'Waiting for approval': { n: 2, inr: 1 } } }), '3 proformas: 2 waiting for approval, 1 rejected')
is('nothing held, nothing said', heldWords({ n: 0, inr: 0, by: {} }), '')

// one customer's account
const d = (kind, total, o = {}) => ({ kind, currency: 'INR', total, status: 'Approved', ...o })
const paidTds = d('Tax Invoice', 100000, { status: 'Paid', paid_at: '2026-12-26', paid: 98000, settled: 100000, tds: 2000 })
const docs = [paidTds, d('Credit Note', 5000), d('Tax Invoice', 30000, { settled: 10000 }), d('Proforma', 900), d('Tax Invoice', 700, { status: 'Draft' }), d('Tax Invoice', 800, { status: 'Cancelled' }), { ...d('Tax Invoice', 100), currency: 'USD' }]
is('billed less credit less paid with TDS', partyAccount(docs), [
  { currency: 'INR', billed: 130000, credit: 5000, settled: 110000, left: 15000, unpaid: 1 }, { currency: 'USD', billed: 100, credit: 0, settled: 0, left: 100, unpaid: 1 }])
is('a credit after full payment is money in credit', partyAccount([paidTds, d('Credit Note', 5000)])[0].left, -5000)
is('marked paid with no payment here', [settledOn(d('Tax Invoice', 50, { status: 'Paid', settled: null })), leftOn(d('Tax Invoice', 50, { status: 'Paid', settled: null }))], [50, 0])
is('old Kinetic invoice counts as paid at Kinetic only', [leftOn(d('Tax Invoice', 50, { made_here: false }), true), leftOn(d('Tax Invoice', 50, { made_here: false }))], [0, 50])
is('the words', docs.slice(0, 5).map((x) => docWord(x)), ['Paid', 'Taken off the balance', 'Part paid', 'Proforma (not billed)', 'Draft'])
console.log(`owed: ${n} checks passed`)
