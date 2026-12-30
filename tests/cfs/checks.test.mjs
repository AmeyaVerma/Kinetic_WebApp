// Fedrex 015: what a person types or picks (src/lib/cfs/checks.ts). Made-up data only.
import assert from 'node:assert/strict'
import { amountText, fileProblem, mergeSave, numProblem, partyProblem, toNum } from '../../src/lib/cfs/checks.ts'
import { readEdiTable, readEdiText } from '../../src/lib/cfs/edi.ts'
import { fromEdi } from '../../src/lib/cfs/joRead.ts'
import { readMasterTable } from '../../src/lib/cfs/masterImport.ts'

assert.equal(amountText('-500'), '-500'); assert.equal(amountText('₹ 1,2-3.5'), '123.5')
assert.equal(toNum(''), null); assert.equal(toNum('26,100'), 26100)
assert.match(numProblem('Packages', 'abc', true), /"abc" is not a number/); assert.match(numProblem('Packages', '-4', true), /below zero/); assert.match(numProblem('Packages', '4.5', true), /whole number/); assert.equal(numProblem('Weight', '4.5'), null); assert.equal(numProblem('Weight', ' '), null)

const good = { bank_ifsc: 'HDFC0001234', bank_account: '50200012345678', pan: 'AABCK1234F', phone: '022 2345 6789, +91 98200 00000', email: 'a@example.com; b@example.co.in', pincode: '400 001', tds_pct: 2, payment_terms: 30 }
assert.equal(partyProblem(good), null)
for (const [k, v, w] of [['bank_ifsc', 'HDFC1234', /IFSC/], ['bank_account', '12AB', /account/], ['pan', 'AABC1', /PAN/], ['phone', '12', /phone/], ['phone', 'call me', /phone/], ['email', 'abc', /mail/], ['pincode', '4000', /PIN/], ['tds_pct', 200, /TDS/], ['payment_terms', -1, /Credit days/]]) assert.match(partyProblem({ ...good, [k]: v }), w, k)
assert.equal(partyProblem({ pan: 'OLD', name: 'x' }, { pan: 'OLD' }), null, 'what was saved before is not looked at again')
assert.equal(partyProblem({ pincode: 'SW1A 1AA', gst_treatment: 'Overseas' }), null)

// two tabs: mine goes on top, only the same field changed by both is asked about
assert.deepEqual(mergeSave({ a: '1', b: '1', c: '1' }, { a: '2', b: '1', c: '3' }, { a: '1', b: '9', c: '4' }), { patch: { a: '2', c: '3' }, clash: ['c'] })
assert.deepEqual(mergeSave({ a: '1' }, { a: '2' }, { a: '2' }), { patch: {}, clash: [] })

assert.match(fileProblem(new File([], 'a.pdf', { type: 'application/pdf' })), /a\.pdf was not taken\. The file is empty/); assert.match(fileProblem(new File(['x'], 'a.exe')), /Only PDF/); assert.equal(fileProblem(new File(['x'], 'list.igm')), null); assert.equal(fileProblem(new File(['x'], 'a.pdf')), null)

// a container number that cannot be read is told, not dropped
const list = readEdiTable([['Container No', 'Size'], ['MSKU1111116', '20GP'], ['MSKU11111', '40HC'], ['', ''], ['Total', '2']])
assert.deepEqual([list.boxes.length, list.unread], [1, ['MSKU11111']]); assert.deepEqual(fromEdi(list).unread, ['MSKU11111'])
assert.deepEqual(readEdiText("UNB+UNOA:2'EQD+CN+MSKU1111116+22G1:102:5'EQD+CN+MSKU111+22G1'").unread, ['MSKU111'])

// a list that finds a saved customer by its GSTIN does not rename it without being told
const F = [{ k: 'name', label: 'Name' }, { k: 'gstin', label: 'GSTIN', upper: true }, { k: 'city', label: 'City' }]
const im = readMasterTable([['Name', 'GSTIN', 'City'], ['Sample', '27AAACT1111A1Z1', 'Pune'], ['Other', '27AAACT2222A1Z1', '']], F, [{ id: 'a', name: 'Sample Importer Pvt Ltd', gstin: '27AAACT1111A1Z1', city: 'Mumbai' }, { id: 'b', name: 'One', gstin: '27AAACT2222A1Z1' }, { id: 'c', name: 'Two', gstin: '27AAACT2222A1Z1' }], () => null)
assert.deepEqual([im.rows[0].id, im.rows[0].was, im.rows[0].changes], ['a', 'Sample Importer Pvt Ltd', ['City: Mumbai to Pune']]); assert.match(im.rows[1].problem, /is on 2 saved entries \(One, Two\)/)
console.log('Fedrex checks on what is typed or picked: passed')
