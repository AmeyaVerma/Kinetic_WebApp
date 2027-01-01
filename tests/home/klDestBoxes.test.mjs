// Kinetic Home, "Containers at destination" (Siddharth, 2 Jan 2027: "Add NVOCC boxes"): the NVOCC boxes in the freight card's four groups (src/lib/klDestBoxes.ts).
import assert from 'node:assert/strict'
import { nvDest } from '../../src/lib/klDestBoxes.ts'
const box = (o) => ({ no: 'SAMPLE', back: false, clock: 't', left: null, d: { discharge: '2026-12-20' }, ...o })
const n = (rows) => Object.fromEntries(nvDest(rows).parts.map((p) => [p.key, p.value]))
// the groups: more than 3 days left, 0 to 3 days left, past the last day, and back
assert.deepEqual(n([box({ left: 10 }), box({ left: 4 }), box({ left: 3 }), box({ left: 0 }), box({ left: -1 }), box({ left: -30 }), box({ back: true }), box({ back: true, d: {} })]), { in: 2, soon: 2, over: 2, back: 2 })
// Port in counts as landed, as on MNR tracking
assert.deepEqual(n([box({ left: 5, d: { port_in: '2026-12-20' } })]), { in: 1, soon: 0, over: 0, back: 0 })
// not landed yet: on the water, or an export still on its pick-up or port clock, is in no group
assert.deepEqual(n([box({ left: 2, clock: 'p', d: { gate_out: '2026-12-20' } }), box({ left: -4, clock: 'o', d: { gate_in: '2026-12-20' } }), box({ d: { vessel_sailed: '2026-12-20' } })]), { in: 0, soon: 0, over: 0, back: 0 })
// a booking with no container yet comes as a row with no number and is never counted
assert.deepEqual(n([box({ no: null, left: 1 }), box({ no: null, back: true })]), { in: 0, soon: 0, over: 0, back: 0 })
// landed with no days set, or with the destination clock not running: named in the note, in no group
const odd = nvDest([box({}), box({ left: 2, clock: 'o' }), box({ left: 6 })])
assert.equal(odd.noFree, 2); assert.deepEqual(odd.parts.map((p) => p.value), [1, 0, 0, 0])
// every figure opens MNR tracking's NVOCC list on the filter that holds it
assert.deepEqual(nvDest([]).parts.map((p) => p.to), ['/free-days?tab=tracking', '/free-days?tab=tracking&nf=soon', '/free-days?tab=tracking&nf=over', '/free-days?tab=tracking&nf=back'])
console.log('klDestBoxes ok')
