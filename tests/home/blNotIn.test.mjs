// HBL or MBL not received yet (Siddharth, 28 Dec): sea freight bookings sailing in 3 days or less, or sailed, with either BL missing. Pure rules.
import assert from 'node:assert/strict'
import { BL_NOT_ASKED, blMissing, blNotIn, sailWords } from '../../src/lib/blNotIn.ts'

const ship = (o = {}) => ({ id: 'a', hbl: '', mbl: '', sea: true, live: true, onHold: false, sailed: false, etd: '2026-12-30', ...o })
const today = '2026-12-28', none = new Map()
const one = (o, files = none) => blNotIn([ship(o)], files, today)
const shown = (o, files) => one(o, files).rows.get('a')

// 3 days before is in, 4 days before is not; past ETDs stay however old
assert.equal(shown({ etd: '2026-12-31' }).toEtd, 3)
assert.equal(shown({ etd: '2027-01-01' }), undefined)
assert.equal(shown({ etd: '2026-10-15' }).toEtd, -74)
// amber until 2 days before, then red
assert.deepEqual(['2026-12-31', '2026-12-30', '2026-12-29', '2026-12-28', '2026-12-27'].map((etd) => shown({ etd }).red), [false, false, true, true, true])
// marked sailed counts whatever the ETD says, or with none
assert.equal(shown({ sailed: true, etd: null }).red, true)
assert.equal(shown({ sailed: true, etd: '2027-01-20' }).sailed, true)

// a number or a draft or final copy counts as received; which one is missing is named
assert.equal(blMissing(ship(), undefined), 'HBL and MBL')
assert.equal(blMissing(ship({ hbl: 'H1' }), undefined), 'MBL')
assert.equal(blMissing(ship({ mbl: 'M1', hbl: '  ' }), undefined), 'HBL')
assert.equal(blMissing(ship({ hbl: 'H1' }), new Set(['MBL_DRAFT'])), null)
assert.equal(blMissing(ship(), new Set(['HBL', 'MBL'])), null)
assert.equal(blMissing(ship(), new Set(['SI', 'HBL_DRAFT'])), 'MBL')
assert.equal(shown({ hbl: 'H1' }, new Map([['a', new Set(['MBL'])]])), undefined)
assert.equal(shown({ hbl: 'H1' }, new Map([['b', new Set(['MBL'])]])).missing, 'MBL') // another booking's file does not count

// air and road, closed and cancelled are never shown; on hold and no ETD are counted apart
assert.equal(shown({ sea: false }), undefined)
assert.equal(shown({ live: false }), undefined)
assert.deepEqual(one({ onHold: true }).hold, ['a'])
assert.equal(shown({ onHold: true }), undefined)
assert.deepEqual(one({ onHold: true, etd: '2027-02-01' }).hold, [])
assert.deepEqual(one({ etd: null }).noEtd, ['a'])
assert.deepEqual(one({ etd: null, hbl: 'H', mbl: 'M' }).noEtd, [])

assert.deepEqual([[3, false], [1, false], [0, false], [-1, false], [-5, true], [null, true], [2, true]].map(([toEtd, sailed]) => sailWords({ toEtd, sailed })),
  ['Sails in 3 days', 'Sails tomorrow', 'Sails today', 'ETD passed 1 day ago', 'Sailed 5 days ago', 'Sailed', 'Sailed'])
// the two bookings taken off the list (Siddharth, 31 Dec) are in no part of it; every other booking still is
assert.equal(BL_NOT_ASKED.size, 2)
for (const id of BL_NOT_ASKED) for (const o of [{}, { sailed: true }, { onHold: true }, { etd: null }]) { const r = one({ id, ...o }); assert.deepEqual([r.rows.size, r.hold, r.noEtd], [0, [], []]) }
console.log('blNotIn: ok')
