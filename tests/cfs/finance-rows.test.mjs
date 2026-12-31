/** Fedrex 025: Fedrex's invoices, notes, bills and receipts as the RKS Finance screens read them. Made-up data. */
import assert from 'node:assert/strict'
import { gstByMonth, jobMoney, toApDoc, toArDoc, toNoteDoc, toReceiptRow, zohoDeadline } from '../../src/lib/cfs/financeRows.ts'
import { creditByInvoice } from '../../src/lib/cfs/money.ts'

const jobs = new Map([['j1', 'JO-1']]), today = '2026-12-31'
const inv = { id: 'i1', invoice_no: 'T/1', invoice_date: '2026-12-01', partner_code: 'MSWC', customer_name: 'Sample', subtotal: 1000, cgst: 90, sgst: 90, igst: 0, gst_mode: 'intra', total: 1180, paid_amount: 0, status: 'issued', job_order_id: 'j1' }
const note = (o) => ({ id: 'n1', kind: 'credit', note_no: 'CN/1', note_date: '2026-12-20', invoice_id: 'i1', bill_id: null, amount: 100, gst: 18, cgst: 9, sgst: 9, igst: 0, total: 118, status: 'approved', ...o })
const none = new Map()

// what is owed: total less approved credit notes less received; under half a rupee is paid
assert.equal(toArDoc(inv, none, jobs, today).balance, 1180)
assert.equal(toArDoc(inv, creditByInvoice([note()]), jobs, today).balance, 1062)
assert.deepEqual([toArDoc({ ...inv, paid_amount: 1179.7 }, none, jobs, today)].map((r) => [r.balance, r.status]), [[0, 'Paid']])
assert.deepEqual([toArDoc(inv, none, jobs, today)].map((r) => [r.booking_ref, r.ff_shipment_id, r.status, r.due_date, r.tax_total]), [['JO-1', 'j1', 'Overdue', null, 180]])
assert.equal(toArDoc({ ...inv, invoice_date: today }, none, jobs, today).status, 'Open')
// a credit note takes away from the register, a debit note adds; neither has a balance of its own
assert.deepEqual([toNoteDoc(note(), inv, jobs)].map((r) => [r.doc_kind, r.sub_total, r.tax_total, r.total_inr, r.balance_inr, r.doc_date]), [['Credit Note', -100, -18, -118, 0, '2026-12-20']])
assert.equal(toNoteDoc(note({ kind: 'debit' }), inv, jobs).total_inr, 118)
// a bill: after TDS, less paid; one still waiting for approval owes nothing
const bill = { id: 'b1', bill_no: 'B1', bill_date: '2026-12-05', due_date: '2026-12-20', vendor_name: 'CFS', partner_code: 'MSWC', subtotal: 500, gst: 90, total: 590, paid_amount: 100, net_payable: 580, tds_amount: 10, job_order_id: 'j1', zoho_ref: null, status: 'approved' }
assert.deepEqual([toApDoc(bill, jobs, today)].map((r) => [r.balance, r.tds, r.paid, r.status]), [[480, 10, 100, 'Overdue']])
assert.equal(toApDoc({ ...bill, status: 'entered' }, jobs, today).balance, 0)
// days to collect: from the invoice date; paid before the tax invoice is 0
const rc = { id: 'r', invoice_id: 'i1', received_on: '2026-12-11', mode: 'UPI', reference: 'X', amount: 5, tds_amount: 1, bank_txn_id: null, advance_id: null }
assert.equal(toReceiptRow(rc, inv, jobs).days_to_collect, 10)
assert.equal(toReceiptRow({ ...rc, received_on: '2026-11-20' }, inv, jobs).days_to_collect, 0)
// Zoho: 15 days or the month's end, whichever comes first
assert.deepEqual(['2026-12-01', '2026-12-20', '2026-02-10', '2026-02-27', '2028-02-20'].map(zohoDeadline), ['2026-12-16', '2026-12-31', '2026-02-25', '2026-02-28', '2028-02-29'])
// GST by month: the note counts in its own month, an old note without its split follows its invoice
assert.deepEqual(gstByMonth([inv], [note({ note_date: '2027-01-02' }), note({ id: 'n2', cgst: 0, sgst: 0, gst: 20 })], [bill]),
  [{ month: '2027-01', cgst: -9, sgst: -9, igst: 0, input: 0, net: -18 }, { month: '2026-12', cgst: 80, sgst: 80, igst: 0, input: 90, net: 70 }])
// job order profit between two days: billed less credit notes, less bills and other billing; what has no job order stands apart
const jm = jobMoney({ inv: [inv, { ...inv, id: 'i2', job_order_id: null, subtotal: 70 }, { ...inv, id: 'i3', invoice_date: '2027-01-01' }], notes: [note()], bills: [bill, { ...bill, job_order_id: null, subtotal: 30 }], other: [{ job_order_id: 'j1', spent_on: '2026-12-09', amount: 50 }], jobs: [{ id: 'j1', jo_no: 'JO-1', customer_name: 'Sample', partner_code: 'MSWC' }] }, '2026-12-01', '2026-12-31')
assert.deepEqual(jm, { rows: [{ id: 'j1', no: 'JO-1', customer: 'Sample', cfs: 'MSWC', billed: 900, bills: 500, other: 50, profit: 350 }], loose: { billed: 70, bills: 30 } })
console.log('finance-rows: all passed')
