// "Release DO" on Booking at a glance: when the button shows and what the window asks for (25 Dec 2026). The database decides again.
import assert from 'node:assert/strict'
import { REASON_MIN, asksForNote, canReleaseDo, releaseNeeds } from '../../src/lib/doRelease.ts'

const s = (o = {}) => ({ type: 'Import', stage: 'ongoing', doIn: null, doOut: null, ...o })
assert.ok(canReleaseDo(s({ doIn: '2026-12-20' })), 'the DO is here, still at sea'); assert.ok(canReleaseDo(s({ stage: 'arrived' })), 'arrived, no DO marked')
for (const o of [{}, { doIn: '2026-12-20', doOut: '2026-12-21' }, { type: 'Export', stage: 'arrived' }, { stage: 'closed', doIn: '2026-12-20' }]) assert.ok(!canReleaseDo(s(o)), JSON.stringify(o))

assert.equal(REASON_MIN, 10)
const f = (o = {}) => ({ block: '', date: '2026-12-25', reason: '', today: '2026-12-25', doIn: '2026-12-20', needNote: false, ...o })
assert.equal(releaseNeeds(f()), '', 'paid: only the date')
assert.match(releaseNeeds(f({ block: 'The local invoice is not made yet.' })), /10 letters or more/); assert.equal(releaseNeeds(f({ block: 'x', reason: '  agent ok   ' })), 'Reason: 2 more letters needed.')
assert.equal(releaseNeeds(f({ block: 'x', reason: 'checked with the agent' })), '')
assert.match(releaseNeeds(f({ date: '' })), /Enter the date/); assert.match(releaseNeeds(f({ date: '2026-12-26' })), /after today/); assert.match(releaseNeeds(f({ date: '2026-12-19' })), /before the DO was received/)
assert.ok(asksForNote('This date is earlier than "DO received" (20-Dec-2026). Write the reason in the note to continue.') && !asksForNote('DO not released.'))
assert.match(releaseNeeds(f({ needNote: true })), /why the date is earlier/); assert.equal(releaseNeeds(f({ needNote: true, reason: 'late' })), '')
console.log('DO release: ok')
