// The approval screens: the line after a rejection is true, the buttons stand on the screen, and the next document cannot be decided by a second press.
import assert from 'node:assert/strict'
import { decisionLine } from '../../src/lib/invoiceApprovals.ts'
import { roomFor, roomScrolled } from '../../src/components/approvals/useRoom.ts'
import { SETTLE_MS } from '../../src/components/approvals/useSettled.ts'

const r = { doc_kind: 'Proforma', ref: 'TEST-1', sent_by: 'Asha Rao' }
// "with your comment" only when one was written
assert.equal(decisionLine(r, { result: 'rejected' }, 'Rate is wrong'), 'Proforma TEST-1 is rejected. Asha is told, with your comment.')
for (const none of ['', '   ', undefined]) assert.equal(decisionLine(r, { result: 'rejected' }, none), 'Proforma TEST-1 is rejected. Asha is told. You wrote no comment.')
// the other lines are as they were
assert.equal(decisionLine(r, { result: 'approved' }, 'fine'), 'Proforma TEST-1 is fully approved. It can go to the customer.')
assert.equal(decisionLine(r, { result: 'next', next: 'Asha Rao and Capt. Vikram Das' }), 'Proforma TEST-1 is approved by you. It still needs Asha and Capt. Das.')

// the bottom edge is on the screen, wherever the document starts, as long as there is room for it at all
for (const [h, top] of [[900, 241], [768, 241], [768, 303], [640, 241], [1080, 160]]) assert.ok(Math.max(top, 16) + roomFor(h, top, 380) <= h, `${h} high, starts at ${top}`)
assert.equal(roomFor(900, -400, 380), 872) // scrolled: it takes the room the title leaves
assert.equal(roomFor(500, 300, 380), 380) // too little room: it stays readable and the page scrolls

assert.equal(roomFor(900, 1100, 380), 872) // far below many cards: the page is scrolled to it anyway, so it takes the window
// scrolled: it grows beside a long list, and never beyond the list, or the page would grow longer with every turn of the wheel
assert.equal(roomScrolled(900, 160, 300, 1200, 380), 872)
assert.equal(roomScrolled(900, 241, 14, 647, 380), 647)

// longer than the 0.7 s in which a button lets no second press through, so a double press never reaches the next one
assert.ok(SETTLE_MS > 700)
console.log('approval screens: ok')
