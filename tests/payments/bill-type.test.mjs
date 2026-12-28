// D11 (SQL 3673): the type a new sales invoice starts with. Run: node tests/payments/bill-type.test.mjs
import assert from 'node:assert/strict'
import { billsFreight, billsLocal, freightBack, isLocalBill, startLeft, startType } from '../../src/lib/billType.ts'
import { proformaState } from '../../src/lib/proformaState.ts'
import { asksReason } from '../../src/lib/invoiceReason.ts'
assert.equal(startType(['Detention TEMU1234567 01/12 to 05/12'], true), 'detention')
assert.equal(startType(['M&R MR-0012 Floor board'], true), 'repair')
assert.equal(startType(['Container repair'], true), 'repair')
assert.equal(startType(['Detention TEMU1234567', 'OCEAN FREIGHT'], true), 'freight')
assert.equal(startType(['Detention TEMU1234567', 'THC'], true), 'local')
assert.equal(startType(['Detention TEMU1234567'], false), 'local') // RKS and Kinetic freight: as before
assert.equal(startType([''], true), 'local'); assert.equal(startType(['OCEAN FREIGHT'], false), 'freight')
assert.deepEqual(['freight', 'local', 'additional_local', 'detention', 'repair'].map(isLocalBill), [false, true, true, false, false])
// the ocean freight a new invoice starts with: it goes with Local unless somebody changed it; the freight is billed already on a live proforma or tax invoice
{ const L = (key, name, rate = 100, qty = 2) => ({ key, name, rate, qty, currency: 'USD' }), start = [L('a', 'OCEAN FREIGHT'), L('b', 'OCEAN FREIGHT', 200), L('c', 'BL FEES')]
  assert.deepEqual(startLeft([L('a', 'OCEAN FREIGHT'), L('b', 'OCEAN FREIGHT', 250), L('c', 'BL FEES')], start), ['a']); assert.deepEqual(startLeft([], start), [])
  // what somebody typed on it is a change too: it is not taken away
  assert.deepEqual(startLeft([{ ...start[0], narration: 'Nhava Sheva' }, { ...start[1], discount: 5, discountPct: 10 }], start), []); assert.deepEqual(startLeft([{ ...start[0], narration: ' ', discount: 0 }], start), ['a'])
  // back to Freight: it returns before a local line that was added meanwhile, once
  assert.deepEqual(freightBack([L('n', 'BL FEES')], [start[0]]).map((l) => l.key), ['a', 'n']); assert.deepEqual(freightBack([], [start[0]]).map((l) => l.key), ['a']); assert.deepEqual(freightBack([L('n', 'Ocean freight')], [start[0]]).map((l) => l.key), ['n'])
  const inv = (o = {}) => [{ doc_kind: 'Proforma', status: 'Draft', invoice_lines: [{ particulars: 'Ocean freight' }], ...o }]
  assert.deepEqual([inv(), inv({ status: 'Cancelled' }), inv({ deleted_at: '2026-12-01' }), inv({ doc_kind: 'Credit Note' }), inv({ invoice_lines: [{ particulars: 'FREIGHT CERTIFICATE' }] }), inv({ invoice_lines: null, bill_type: 'freight' }), []].map(billsFreight), [true, false, false, false, false, true, false]) }
// a Kinetic proforma in a list says where its money and its approval stand
{ const p = (bal, asked, o = {}) => proformaState({ type: 'AR', doc_kind: 'Proforma', made_in_erp: true, locked_at: null, status: 'Draft', grand_total: 100, ...o }, bal, asked)
  assert.deepEqual([p(100, 'Waiting'), p(100, 'Approved'), p(40, 'Approved'), p(0, 'Approved'), p(100, null), p(100, 'Rejected'), p(undefined, 'Approved')], ['Pending approval', 'Unpaid', 'Part paid', 'Paid', null, null, 'Unpaid'])
  assert.deepEqual([p(0, null, { status: 'Cancelled' }), p(0, null, { doc_kind: 'Tax Invoice' }), p(0, null, { locked_at: 'x' }), p(0, null, { grand_total: 0 })], [null, null, null, null]) }
// the page asks for a reason when the database does (SQL 3756)
assert.deepEqual([['Zoho', 'x'], ['Check not made', 'x'], ['Local charges', 'THC: last time this customer paid less: 100 on LF/1, 01/12/2026.'], ['Local charges', 'THC: less than the standard local charges: 90, agreed 100. Reason: agreed by phone (Sample)'],
  ['Local charges', 'THC: less than the standard local charges: 90, agreed 100. No reason is written.'], ['Ocean freight', 'Ocean freight of this booking is billed already on LF/1.']].map(([topic, text]) => asksReason({ topic, text })), [false, false, false, false, true, true])
// SQL 4016: a second local invoice starts as an additional one; what counts as the first
assert.deepEqual([startType(['PORT STORAGE'], false, true), startType([''], true, true), startType(['OCEAN FREIGHT'], false, true), startType(['Detention TEMU1234567'], true, true)], ['additional_local', 'additional_local', 'freight', 'detention']); assert.equal(startType(['THC'], false, true), 'local')
{ const L = (o = {}) => [{ id: 'a', created_at: '2026-12-01T10:00:00Z', doc_kind: 'Tax Invoice', status: 'Paid', made_in_erp: true, invoice_lines: [{ particulars: 'TERMINAL HANDLING' }, { particulars: 'FREIGHT CERTIFICATE' }], ...o }]
  assert.deepEqual([L(), L({ bill_type: 'local', invoice_lines: null }), L({ doc_kind: 'Proforma', status: 'Draft' }), L({ bill_type: 'additional_local' }), L({ bill_type: 'freight' }), L({ status: 'Cancelled' }), L({ deleted_at: 'x' }), L({ doc_kind: 'Credit Note' }),
    L({ invoice_lines: [{ particulars: 'Ocean freight' }] }), L({ invoice_lines: [{ particulars: 'Detention X' }] }), L({ document_request_id: 'd' }), []].map((r) => billsLocal(r)), [true, true, true, ...Array(9).fill(false)])
  assert.deepEqual([billsLocal(L(), { id: 'a' }), ...[L(), L({ invoice_lines: [{ particulars: 'TOLL' }] })].flatMap((r) => ['2026-12-02T10:00:00Z', '2026-11-30T10:00:00Z'].map((created_at) => billsLocal(r, { id: 'b', created_at })))], [false, true, true, true, false]) }
console.log('bill types ok')
