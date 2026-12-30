// The factory bond of a consignee: which years count, and what the file has to show.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
const src = fs.readFileSync(new URL('../../src/lib/factoryBond.ts', import.meta.url), 'utf8').replace(/^import .*supabaseClient'$/m, '')
const { bondYears, bondSeen, notShown } = await import('data:text/javascript,' + encodeURIComponent(stripTypeScriptTypes(src)))

test('the year of the day, and in December the next one too', () => {
  assert.deepEqual(bondYears('2026-12-30'), [2026, 2027]); assert.deepEqual(bondYears('2027-01-01'), [2027]); assert.deepEqual(bondYears('2027-11-30'), [2027])
})
test('the right bond shows the word, the year and the name', () => {
  const ok = (t) => assert.equal(notShown(bondSeen(t, 2027, 'TEST GRANITES PVT. LTD.'), 2027), '', t)
  ok('FACTORY DESTUFFING BOND of M/s Test Granites Private Limited, valid 01/01/2027 to 31/12/2027')
  ok('General bond. Test Granites. Valid up to 31-12-27'); ok('BOND for 2026-27 TEST GRANITES')
})
test('another year, another customer or another paper is named', () => {
  assert.equal(notShown(bondSeen('Factory bond Test Granites 2026', 2027, 'Test Granites'), 2027), 'the year 2027')
  assert.equal(notShown(bondSeen('Factory bond Other Marbles 2027', 2027, 'Test Granites'), 2027), 'the name of this customer')
  assert.equal(notShown(bondSeen('Invoice 12027 Test Granites', 2027, 'Test Granites'), 2027), 'the word "bond", the year 2027')
  assert.equal(bondSeen('', 2027, 'Test Granites').name, false)
})
