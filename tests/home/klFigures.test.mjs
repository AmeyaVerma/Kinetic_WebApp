// E3: the NVOCC figures of the Kinetic Home, and the lists they open, come from the same functions (src/lib/klFigures.ts).
import assert from 'node:assert/strict'
import { nvArriving15, nvLive, nvNoHbl, nvOpen, nvPick, nvSailing15 } from '../../src/lib/klFigures.ts'
const T = '2026-12-26' // the window is today to 15 days ahead, as /nvocc?show=arriving15 lists (SQL 3688)
const b = (o) => ({ status: 'Sailed', cancelled: false, etd: null, eta: null, hbl: null, ...o })
assert.deepEqual(['2026-12-20', '2026-12-21', '2026-12-26', '2027-01-10', '2027-01-11', null].map((eta) => nvArriving15(b({ eta }), T)), [false, false, true, true, false, false])
assert.deepEqual(['Arrived', 'Delivered', 'Empty returned', 'Closed', 'Booked'].map((status) => nvArriving15(b({ status, eta: T }), T)), [false, false, false, false, true])
assert.equal(nvSailing15(b({ etd: '2026-12-30' }), T), true); assert.equal(nvSailing15(b({ etd: '2026-12-30', cancelled: true }), T), false)
assert.deepEqual([b({}), b({ hbl: ' ' }), b({ hbl: 'KLSAMPLE' }), b({ status: 'Closed' }), b({ status: 'Empty returned' })].map(nvNoHbl), [true, true, false, false, false])
// the database's own list wins over the rule; without it the rule counts
const two = [{ id: 'a', ...b({}) }, { id: 'b', ...b({ hbl: 'KLSAMPLE' }) }]
assert.deepEqual([nvPick(two, new Set(['b']), nvNoHbl), nvPick(two, undefined, nvNoHbl), nvPick(two, new Set(), nvNoHbl)].map((l) => l.map((x) => x.id)), [['b'], ['a'], []])
assert.deepEqual([nvLive(b({ status: 'Void' })), nvLive(b({}))], [false, true])
// "Open" on Home is the list's own word: Booked to Delivered, not the ones whose empties are all back
assert.deepEqual(['Booked', 'Hold', 'Delivered', 'Empty returned', 'Closed', 'Cancelled'].map((status) => nvOpen(b({ status }))), [true, true, true, false, false, false])
console.log('klFigures ok')
