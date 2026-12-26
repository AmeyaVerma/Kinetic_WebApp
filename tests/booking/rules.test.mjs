// RKS booking rules on screen (audit F119, F128, F143, F191, F70): dates, container count, Apply to all, hold marks, bookings with no ETA.   node tests/booking/rules.run.mjs
import assert from 'node:assert/strict'
import * as dates from '../../src/lib/bookingDates'
import * as all from '../../src/lib/applyAll'
import * as hold from '../../src/lib/holdReasons'
import { fpodDiffersFrom } from '../../src/lib/fpod'
import { bookingStatus } from '../../src/lib/rksBookingStatus'
import { freightNotRaised } from '../../src/lib/freightDue'
const m = { ...dates, ...all, ...hold, bookingStatus, freightNotRaised }
const T = '2026-12-25'
// the real slip of 21 Dec: an arrival 15 days before the sailing
assert.match(m.dateProblem({ polEtd: '2026-12-17', podEta: '2027-01-18' }, { polEtd: '2026-12-17', podEta: '2026-12-02' }, T), /POD ETA .* is before POL ETD/)
assert.match(m.dateProblem({}, { polEtd: '1026-12-17' }, T), /years away/)
assert.match(m.dateProblem({}, { polEta: '2026-12-20', polEtd: '2026-12-18' }, T), /before it reaches/)
assert.equal(m.dateProblem({}, { polEta: '2026-12-18', polEtd: '2026-12-18', podEta: '2026-12-18' }, T), null, 'the same day is fine')
assert.equal(m.dateProblem({ polEtd: '2026-10-01', podEta: '2026-09-01' }, { polEtd: '2026-10-01', podEta: '2026-09-01' }, T), null, 'an old odd date stays until it is changed')
assert.equal(m.dateProblem({ polEtd: '2024-10-01' }, { polEtd: '2024-10-02' }, T), null, 'an old booking can still be corrected')
assert.deepEqual(m.bigMoves({ podEta: '2027-01-18' }, { podEta: '2027-02-08' }), [], '21 days is not asked')
assert.equal(m.bigMoves({ podEta: '2027-01-18' }, { podEta: '2027-02-09' }).length, 1)
assert.deepEqual(m.bigMoves({}, { podEta: '2027-02-09' }), [], 'a first date is not a move')
assert.equal(m.countProblem('99'), null); assert.equal(m.countProblem(''), null); assert.ok(m.countProblem('999')); assert.ok(m.countProblem('0'))
// Apply to all fills blanks; other dates only after a yes that names them
const boxes = [{ id: '1', no: 'A', old: null }, { id: '2', no: 'B', old: '2026-12-23' }, { id: '3', no: 'C', old: '2026-12-17' }]
let asked = ''
assert.deepEqual(m.applyAll(boxes, '2026-12-17', 'Empty return', (t) => { asked = t; return false }), [{ id: '1', d: '2026-12-17', old: null }])
assert.match(asked, /B \(/); assert.doesNotMatch(asked, /C \(/)
assert.equal(m.applyAll(boxes, '2026-12-17', 'Empty return', () => true).length, 2)
assert.equal(m.applyAll(boxes.slice(0, 1), '2026-12-17', 'Empty return', () => { throw new Error('nothing to ask') }).length, 1)
// hold marks
assert.equal(m.holdWord('Payment pending'), 'On hold'); assert.equal(m.holdWord('Cancelled by customer'), 'Cancelled by customer'); assert.equal(m.holdWord('Number free to reuse: Wrong booking'), 'Number free to reuse')
assert.equal(m.holdLine('Payment pending'), 'On hold: Payment pending'); assert.equal(m.holdLine('Number free to reuse: Wrong booking'), 'Number free to reuse: Wrong booking')
assert.equal(m.bookingStatus({ onHold: true, holdReason: 'Cancelled by customer' }).label, 'Cancelled by customer')
// bookings with no ETA are named
const r = m.freightNotRaised([{ id: 'x', ref: 'R1', type: 'Import', eta: null, hblTerms: 'Collect' }], new Set(), T)
assert.equal(r.noEta, 1); assert.deepEqual(r.noEtaShips, [{ id: 'x', ref: 'R1' }])
// one port under two spellings is one place (F71)
assert.equal(fpodDiffersFrom('Jawaharlal Nehru (Nhava Sheva)', 'Nhava Sheva', 'p1', 'p1'), false); assert.equal(fpodDiffersFrom('ICD Tughlakabad', 'Nhava Sheva', 'p2', 'p1'), true); assert.equal(fpodDiffersFrom('ICD Tughlakabad', 'Nhava Sheva', null, null), true)
console.log('booking rules ok')
