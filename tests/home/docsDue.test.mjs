// F168: a document counts as pending once its step is reached; the closing list itself is untouched.
import assert from 'node:assert/strict'
import { checklistFor, docDue } from '../../src/lib/docChecklist.ts'
import { FOCUS, focusLink } from '../../src/components/ops/bookingFocus.ts'
const due = (type, sailed, arrived, lineNo = false) => checklistFor({ bookingType: type, mode: 'Sea FCL', hazmatStatus: undefined }).filter((c) => c.mandatory && docDue(c.slot, { type, sailed, arrived, lineNo })).map((c) => c.slot)
assert.deepEqual(due('Import', false, false), []); assert.deepEqual(due('Import', true, false), ['MBL_DRAFT', 'HBL_DRAFT', 'MBL', 'HBL'])
assert.deepEqual(due('Import', true, true), ['MBL_DRAFT', 'HBL_DRAFT', 'MBL', 'HBL', 'DO', 'FREIGHT_CERT'])
assert.deepEqual(due('Export', false, false), []); assert.deepEqual(due('Export', false, false, true), ['BOOKING_COPY']); assert.deepEqual(due('Export', true, false), ['BOOKING_COPY', 'SHIPPING_BILL', 'LEO', 'MBL', 'HBL'])
assert.equal(checklistFor({ bookingType: 'Import', mode: 'Sea FCL', hazmatStatus: undefined }).filter((c) => c.mandatory).length, 6)
const b = { cancelled: false, closed: false, mode: 'Sea FCL', hbl: ' ', mbl: 'M1', vessel: 'V', voyage: '' }
assert.ok(FOCUS.nohbl.test(b)); assert.ok(!FOCUS.nombl.test(b)); assert.ok(FOCUS.novessel.test(b)); assert.ok(!FOCUS.nohbl.test({ ...b, mode: 'Air' })); assert.ok(!FOCUS.nohbl.test({ ...b, closed: true }))
assert.equal(focusLink('nohbl'), '/freight?only=nohbl')
console.log('docsDue: ok')
