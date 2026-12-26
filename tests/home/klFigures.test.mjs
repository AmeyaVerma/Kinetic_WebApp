// E3: the NVOCC figures of the Kinetic Home, and the lists they open, come from the same functions (src/lib/klFigures.ts).
import assert from 'node:assert/strict'
import { nvArriving15, nvLive, nvNoEta, nvNoHbl, nvSailing15, nvThisMonth } from '../../src/lib/klFigures.ts'
const T = '2026-12-26' // a Saturday; the week began on Monday the 21st
const b = (o) => ({ status: 'Sailed', cancelled: false, etd: null, eta: null, created: '2026-12-01', hbl: null, ...o })
assert.deepEqual(['2026-12-20', '2026-12-21', '2026-12-26', '2027-01-10', '2027-01-11', null].map((eta) => nvArriving15(b({ eta }), T)), [false, true, true, true, false, false])
assert.deepEqual(['Arrived', 'Delivered', 'Empty returned', 'Closed', 'Booked'].map((status) => nvArriving15(b({ status, eta: T }), T)), [false, false, false, false, true])
assert.equal(nvSailing15(b({ etd: '2026-12-30' }), T), true); assert.equal(nvSailing15(b({ etd: '2026-12-30', cancelled: true }), T), false)
assert.deepEqual([b({}), b({ eta: T }), b({ status: 'Arrived' }), b({ status: 'Closed' })].map(nvNoEta), [true, false, false, false])
assert.deepEqual([b({}), b({ hbl: ' ' }), b({ hbl: 'KLSAMPLE' }), b({ status: 'Closed' })].map(nvNoHbl), [true, true, false, false])
assert.deepEqual([nvLive(b({ status: 'Void' })), nvLive(b({}))], [false, true])
assert.deepEqual([nvThisMonth(b({ status: 'Closed' }), T), nvThisMonth(b({ created: '2026-11-30' }), T)], [true, false])
console.log('klFigures ok')
