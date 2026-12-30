// Number boxes: cells copied from Excel never become one number, and brackets never lose their minus (28 Dec). Pure, no browser.
import assert from 'node:assert/strict'
import { pasteNumber } from '../../src/lib/numberBoxes.ts'
assert.deepEqual(pasteNumber('1250.50\t18\t9', false), { put: '1250.50', say: '3 cells were copied. Only the first one, 1250.50, was put in.' })
assert.equal(pasteNumber('1,250.50\r\n18\r\n', false).put, '1250.50')
assert.equal(pasteNumber('₹ 1,250.50\n₹ 9', false).put, '1250.50')
assert.equal(pasteNumber('USD 845.00\t4', false).put, '845.00')
// one cell and its own line break: the browser takes it as before
assert.equal(pasteNumber('1250.50\r\n', false), null)
assert.equal(pasteNumber('1250.50', false), null)
assert.equal(pasteNumber('', false), null)
// below zero
assert.ok(pasteNumber('(500)', false).refuse); assert.ok(pasteNumber('-500', false).refuse); assert.ok(pasteNumber('₹(1,500.00)', false).refuse)
assert.equal(pasteNumber('(1,500.00)', true).put, '-1500.00'); assert.equal(pasteNumber('-500', true), null); assert.equal(pasteNumber('-500\t2', true).put, '-500')
// words are not a number
assert.ok(pasteNumber('Ocean freight\t845', false).refuse); assert.ok(pasteNumber('20GP x 4\t9', false).refuse)
// one cell, or a row copied from a PDF: two figures are never joined, and the dot of Rs. is no decimal point
for (const t of ['1250.50 18 9', '1250 18', '12/05/2026', '20GP x 4', '1.250,50', '1.250.50', 'abc']) assert.ok(pasteNumber(t, false).refuse, t)
assert.equal(pasteNumber('1 250.50', false).put, '1250.50'); assert.equal(pasteNumber('₹1,250.50', false).put, '1250.50'); assert.equal(pasteNumber('1,25,000', false).put, '125000')
assert.equal(pasteNumber('Rs. 500\t18', false).put, '500'); assert.equal(pasteNumber('Rs.500', false).put, '500'); assert.equal(pasteNumber('500/-', false).put, '500'); assert.equal(pasteNumber('.5', false), null); assert.equal(pasteNumber('USD 845', false).put, '845')
console.log('number boxes: ok')
