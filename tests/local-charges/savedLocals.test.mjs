import assert from 'node:assert/strict'
import { cleanRows, localsDiff, qtyOf, sumLocals, typedRows, wrongRow } from '../../src/lib/savedLocals.ts'
import { sumWords } from '../../src/lib/localWords.ts'
const r = (o) => ({ key: 'a', name: 'THC', per: 'container', type_id: null, type: null, currency: 'INR', amount: 100, on: true, ...o })
const boxes = [{ type_id: 'd', type: '20GP', n: 3 }, { type_id: 'f', type: '40RF', n: 1 }]
assert.equal(qtyOf(r({}), boxes, 1), 4); assert.equal(qtyOf(r({ type_id: 'f' }), boxes, 1), 1); assert.equal(qtyOf(r({ per: 'bl' }), boxes, 2), 2); assert.equal(qtyOf(r({ per: 'shipment' }), boxes, 2), 1)
const rows = [r({}), r({ key: 'b', name: 'Seal', currency: 'USD', amount: 10 }), r({ key: 'c', name: 'Toll', on: false }), r({ key: 'd', name: 'Plug-in', amount: null })]
assert.deepEqual(sumLocals(rows, boxes, 1), { INR: 400, USD: 40 }); assert.equal(sumWords({ INR: 57270, USD: 25 }), '₹57,270 + $25')
assert.equal(wrongRow(typedRows(rows)), ''); assert.match(wrongRow([{ ...r({}), text: '1o' }]), /not an amount/); assert.match(wrongRow([{ ...r({ name: 'Ocean Freight' }), text: '1' }]), /sell of the booking/)
assert.match(wrongRow([{ ...r({}), text: '1' }, { ...r({ key: 'z', name: 'thc ' }), text: '2' }]), /ticked twice/)
const now = cleanRows(typedRows(rows)); assert.deepEqual(localsDiff(rows, now), [])
now[0].amount = 90; now[2].on = true; now.pop()
assert.deepEqual(localsDiff(rows, now), [{ name: 'THC', was: '₹100 per container', now: '₹90 per container' }, { name: 'Toll', was: '₹100 per container, not charged', now: '₹100 per container, charged' }, { name: 'Plug-in', was: 'At actuals per container, charged', now: 'taken out' }])
console.log('saved locals: all right')
