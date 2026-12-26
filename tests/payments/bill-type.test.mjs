// D11 (SQL 3673): the type a new sales invoice starts with. Run: node tests/payments/bill-type.test.mjs
import assert from 'node:assert/strict'
import { billsFreight, isLocalBill, startLeft, startType } from '../../src/lib/billType.ts'
import { proformaState } from '../../src/lib/proformaState.ts'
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
  const inv = (o = {}) => [{ doc_kind: 'Proforma', status: 'Draft', invoice_lines: [{ particulars: 'Ocean freight' }], ...o }]
  assert.deepEqual([inv(), inv({ status: 'Cancelled' }), inv({ deleted_at: '2026-12-01' }), inv({ doc_kind: 'Credit Note' }), inv({ invoice_lines: [{ particulars: 'FREIGHT CERTIFICATE' }] }), inv({ invoice_lines: null, bill_type: 'freight' }), []].map(billsFreight), [true, false, false, false, false, true, false]) }
// a Kinetic proforma in a list says where its money and its approval stand
{ const p = (bal, asked, o = {}) => proformaState({ type: 'AR', doc_kind: 'Proforma', made_in_erp: true, locked_at: null, status: 'Draft', grand_total: 100, ...o }, bal, asked)
  assert.deepEqual([p(100, 'Waiting'), p(100, 'Approved'), p(40, 'Approved'), p(0, 'Approved'), p(100, null), p(100, 'Rejected'), p(undefined, 'Approved')], ['Pending approval', 'Unpaid', 'Part paid', 'Paid', null, null, 'Unpaid'])
  assert.deepEqual([p(0, null, { status: 'Cancelled' }), p(0, null, { doc_kind: 'Tax Invoice' }), p(0, null, { locked_at: 'x' }), p(0, null, { grand_total: 0 })], [null, null, null, null]) }
console.log('bill types ok')
