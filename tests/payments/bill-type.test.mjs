// D11 (SQL 3673): the type a new sales invoice starts with. Run: node tests/payments/bill-type.test.mjs
import assert from 'node:assert/strict'
import { isLocalBill, startType } from '../../src/lib/billType.ts'
assert.equal(startType(['Detention TEMU1234567 01/12 to 05/12'], true), 'detention')
assert.equal(startType(['M&R MR-0012 Floor board'], true), 'repair')
assert.equal(startType(['Container repair'], true), 'repair')
assert.equal(startType(['Detention TEMU1234567', 'OCEAN FREIGHT'], true), 'freight')
assert.equal(startType(['Detention TEMU1234567', 'THC'], true), 'local')
assert.equal(startType(['Detention TEMU1234567'], false), 'local') // RKS and Kinetic freight: as before
assert.equal(startType([''], true), 'local'); assert.equal(startType(['OCEAN FREIGHT'], false), 'freight')
assert.deepEqual(['freight', 'local', 'additional_local', 'detention', 'repair'].map(isLocalBill), [false, true, true, false, false])
console.log('bill types ok')
