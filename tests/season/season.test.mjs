// Festive look times (Siddharth, 23 Dec): Christmas to 2 pm on 29 Dec, then New Year to 1 Jan, then nothing.   node tests/season/season.test.mjs
import assert from 'node:assert/strict'
import { indiaTime, seasonFor } from '../../src/lib/season.ts'
const at = (iso) => seasonFor(indiaTime(Date.parse(iso)))
const cases = [['2026-12-22T23:59', null], ['2026-12-23T00:00', 'christmas'], ['2026-12-28T23:59', 'christmas'], ['2026-12-29T00:00', 'christmas'], ['2026-12-29T13:59', 'christmas'],
  ['2026-12-29T14:00', 'newyear'], ['2027-01-01T23:59', 'newyear'], ['2027-01-02T00:00', null], ['2027-12-25T12:00', null]]
for (const [t, want] of cases) assert.equal(at(`${t}:00+05:30`), want, t)
console.log(`season: ${cases.length} checks passed`)
