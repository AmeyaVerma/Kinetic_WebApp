// Festive look dates (Siddharth, 23 Dec): Christmas to 28 Dec, New Year to 1 Jan, then nothing.   node tests/season/season.test.mjs
import assert from 'node:assert/strict'
import { seasonFor } from '../../src/lib/season.ts'
for (const [day, want] of [['2026-12-22', null], ['2026-12-23', 'christmas'], ['2026-12-28', 'christmas'], ['2026-12-29', 'newyear'], ['2027-01-01', 'newyear'], ['2027-01-02', null], ['2027-12-25', null]]) assert.equal(seasonFor(day, true), want, day)
assert.equal(seasonFor('2026-12-28'), 'christmas'); assert.equal(seasonFor('2026-12-31'), null, 'New Year stays off until approved')
console.log('season: 9 checks passed')
