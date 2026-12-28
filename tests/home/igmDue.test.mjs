// IGM to be filed (Siddharth, 28 Dec): Kinetic NVOCC imports arriving in 4 days or less, or arrived, with no IGM. Pure rules.
import assert from 'node:assert/strict'
import { igmDue, igmWords } from '../../src/lib/igmDue.ts'

const today = '2026-12-28'
const ship = (o = {}) => ({ id: 'a', ref: 'A', importing: true, crossTrade: false, held: false, stage: 3, eta: '2026-12-30', ticked: false, igmNo: null, ...o })
const one = (o) => igmDue([ship(o)], today), row = (o) => one(o).rows[0]

// 4 days before is in, 5 days before is not; a passed ETA stays
assert.equal(row({ eta: '2027-01-01' }).toEta, 4)
assert.equal(row({ eta: '2027-01-02' }), undefined)
assert.equal(row({ eta: '2026-12-20' }).toEta, -8)
// amber until 2 days before, then red
assert.deepEqual(['2027-01-01', '2026-12-30', '2026-12-29', '2026-12-28', '2026-12-27'].map((eta) => row({ eta }).red), [false, false, true, true, true])
// arrived counts with any ETA or none; delivered does not
assert.equal(row({ stage: 5, eta: null }).red, true)
assert.equal(row({ stage: 5, eta: '2027-02-01' }).arrived, true)
assert.equal(row({ stage: 6 }), undefined)
// filed: the tick or the number; spaces are no number
assert.equal(row({ ticked: true }), undefined)
assert.equal(row({ igmNo: '1234567' }), undefined)
assert.ok(row({ igmNo: '  ' }))
// never: exports, cross trades, on hold
for (const o of [{ importing: false }, { crossTrade: true }, { held: true }]) assert.deepEqual(one(o), { rows: [], noEta: [] })
// no ETA: named apart
assert.deepEqual(one({ eta: null }), { rows: [], noEta: [{ id: 'a', ref: 'A' }] })
assert.deepEqual(one({ eta: null, igmNo: '1' }).noEta, [])
// arrived first, then the one due next
assert.deepEqual(igmDue([ship({ id: 'x', eta: '2027-01-01' }), ship({ id: 'y', eta: '2026-12-29' }), ship({ id: 'z', stage: 5 })], today).rows.map((r) => r.id), ['z', 'y', 'x'])
assert.deepEqual([[2, false], [1, false], [0, false], [-1, false], [-3, true], [null, true]].map(([toEta, arrived]) => igmWords({ toEta, arrived })),
  ['Arrives in 2 days', 'Arrives tomorrow', 'Arrives today', 'ETA passed 1 day ago', 'Arrived, ETA was 3 days ago', 'Arrived'])
console.log('igmDue ok')
