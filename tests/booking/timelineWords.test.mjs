// kr/167: the words of the booking timeline (src/lib/timeline.ts)
import test from 'node:test'
import assert from 'node:assert/strict'
import { changeTitle, changeWas, needsReason, timelineRows } from '../../src/lib/timeline.ts'
const e = (o) => ({ id: o.kind + o.on, was: null, now: null, days: null, words: null, reason: null, rolled: false, old: false, by: 'TEST', mine: false, reason_by: null, ...o })
const d = (etd, eta, vessel = 'TEST PEARL') => ({ etd, eta, vessel })
test('a change says what it was and what it is', () => {
  assert.equal(changeTitle(e({ kind: 'line', on: '2027-01-02', was: 'A', now: 'B' })), 'Line changed')
  assert.equal(changeWas(e({ kind: 'line', on: '2027-01-02', was: 'A', now: 'B' })), 'A to B')
  assert.equal(changeTitle(e({ kind: 'booking_no', on: '2027-01-02', was: 'X1' })), 'Line booking number taken off')
  assert.equal(changeTitle(e({ kind: 'delay', on: '2027-01-02', days: 1 })), 'Delayed by 1 day')
  assert.equal(changeWas(e({ kind: 'delay', on: '2027-01-02', days: 4, was: d('2027-01-09', '2027-01-16'), now: d('2027-01-13', '2027-01-16', 'TEST RUBY') })), 'ETD 09/01/2027 to 13/01/2027, vessel TEST PEARL to TEST RUBY')
})
test('only new changes wait for a reason', () => {
  assert.equal(needsReason(e({ kind: 'line', on: 'x' })), true); assert.equal(needsReason(e({ kind: 'line', on: 'x', old: true })), false)
  assert.equal(needsReason(e({ kind: 'line', on: 'x', reason: 'r' })), false); assert.equal(needsReason(e({ kind: 'note', on: 'x' })), false)
})
test('in order of the day, and within a day in the order things happen', () => {
  const rows = timelineRows({ steps: [{ k: 'closed', on: '2026-12-25' }, { k: 'given', on: '2026-09-09', who: 'MSC', no: 'EBKG1' }, { k: 'sent', on: '2026-09-09', who: 'GNW' }, { k: 'enquiry', on: '2026-09-02', who: 'TEST', pol: 'A', pod: 'B', boxes: [] }],
    entries: [e({ kind: 'delay', on: '2026-09-26', days: 15, reason: 'rolled' }), e({ kind: 'confirmed', on: '2026-09-04' })] }, () => "17x20'GP", (p) => p)
  assert.deepEqual(rows.map((r) => r.title), ['Enquiry received', 'Customer confirmed the booking', 'Booking sent to agent', 'Line booking given', 'Delayed by 15 days', 'Booking closed'])
  assert.equal(rows[0].detail, "From TEST, 17x20'GP, A to B"); assert.equal(rows[4].tone, 'amber'); assert.equal(rows[3].detail, 'MSC · EBKG1')
})
