// What the "it is done" motions decide (lib/doneMotion.ts): which rows stay in place, which circle was pressed, how fast the stamps follow each other.
import assert from 'node:assert/strict'
import { inHeldOrder, pressedSteps, stampGap } from '../../src/lib/doneMotion.ts'

const id = (x) => x.id
const all = [{ id: 'a' }, { id: 'b', done: true }, { id: 'c' }]
// nothing pressed: the page's own order, as it is
assert.deepEqual(inHeldOrder(all, [all[2], all[0]], null, id).map(id), ['c', 'a'])
// pressed: the old order with the new facts, also for a row the chip no longer shows; a new row comes last; a row that is gone is gone
const held = inHeldOrder(all, [all[2], all[0]], ['b', 'x', 'a'], id)
assert.deepEqual(held.map(id), ['b', 'a', 'c'])
assert.equal(held[0].done, true)

const p = (step, decision = null, at = null) => ({ step, name: `N${step}`, decision, comment: null, at })
const req = (...people) => ({ people })
// this person's own circle
assert.deepEqual(pressedSteps(req(p(1), p(2), p(3)), req(p(1), p(2, 'Approved', '2026-01-02T10:00'), p(3))), [2])
// a colleague decided since the list was read: only the last one is this press
assert.deepEqual(pressedSteps(req(p(1), p(2), p(3)), req(p(1, 'Approved', '2026-01-02T09:59'), p(2, 'Approved', '2026-01-02T10:00'), p(3))), [2])
// one press that gives two decisions (a stand-in); a rejection or an unknown request gives none
assert.deepEqual(pressedSteps(req(p(1, 'Approved', 'x'), p(2), p(3)), req(p(1, 'Approved', 'x'), p(2, 'Approved', 'y'), p(3, 'Approved', 'y'))), [2, 3])
assert.deepEqual(pressedSteps(req(p(1), p(2), p(3)), req(p(1, 'Rejected', 'y'), p(2), p(3))), [])
assert.deepEqual(pressedSteps(req(p(1)), undefined), [])

assert.equal(stampGap(1), 0)
assert.equal(stampGap(3), 160)
assert.ok(stampGap(20) * 19 <= 700)
console.log('doneMotion: ok')
