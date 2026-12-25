// The top of the RKS booking page: seven stops, the one next button and what is left (src/lib/bookingGlance.ts; RKS audit F176, F185, mockup 5)
import assert from 'node:assert/strict'
import { daysChip, fullyPaid, mainAction, stopsOf, whatIsLeft } from '../../src/lib/bookingGlance.ts'
const base = { import: true, booked: '2026-11-18', sailed: true, sailed_on: '2026-12-04', arrived: true, arrived_on: '2026-12-21', eta: '2026-12-21', pay: 'Paid', paid_on: '2026-12-23', freight_missing: false, local_missing: false,
  do_on: '2026-12-23', do_skipped: false, do_in: true, do_valid: '2026-12-29', bl_on: null, gated: 0, gated_on: null, cutoff: null, boxes: 12, no_number: 0, back: 0, back_on: null, last_day: '2026-12-29', no_last_day: false, closed_on: null, today: '2026-12-25' }
const all = new Set(['shipment', 'container', 'documents', 'lifecycle', 'invoicing']), free = { hold: false, cancelled: false, locked: false }
const st = (g) => stopsOf(g).map((x) => x.state).join(' ')

// the mockup: paid and released, the empties are due
assert.deepEqual(stopsOf(base).map((x) => x.label), ['Booked', 'Sailed', 'Arrived', 'Paid', 'DO released', 'Empties back', 'Closed'])
assert.equal(st(base), 'done done done done done alert todo')
assert.equal(stopsOf(base)[5].sub, '0 of 12 · by 29 Dec')
assert.deepEqual(mainAction(base, { code: 'imp_port_out', name: 'Port out', planned: null }, all, free), { label: 'Enter empty returns', tab: 'container' })
assert.deepEqual(whatIsLeft(base, null, ['Freight certificate'], all).map((x) => [x.title, x.sub, x.chip?.text ?? x.go?.label]), [['12 empties to return', 'Last day 29 Dec', '4 days'], ['Freight certificate missing', 'Not uploaded yet', 'Upload']])

// nothing is said to be paid while one of the two invoices is not made
const half = { ...base, local_missing: true, do_on: null }
assert.equal(fullyPaid(half), false)
assert.equal(stopsOf(half)[3].sub, 'Local invoice missing')
assert.equal(stopsOf(half)[3].state, 'alert')
assert.equal(mainAction(half, null, all, free).label, 'Make local invoice')
// somebody without Invoicing is not sent there, and is not told to release a DO that is still blocked
assert.equal(mainAction(half, { code: 'imp_do_release_cha', name: 'DO release to CHA', planned: null }, new Set(['container']), free).label, 'Enter empty returns')
// paid, DO here, not released
assert.equal(mainAction({ ...base, do_on: null, last_day: '2027-01-20' }, null, all, free).label, 'Release the DO')
// a booking on the water: one stop is next, nothing is red
const water = { ...base, arrived: false, arrived_on: null, eta: '2027-01-08', pay: 'Not invoiced', paid_on: null, freight_missing: true, local_missing: true, do_on: null, do_in: false, last_day: null }
assert.equal(st(water), 'done done now todo todo todo todo')
assert.equal(stopsOf(water)[2].sub, 'ETA 8 Jan 2027')
assert.equal(mainAction(water, null, all, free).label, 'Make freight invoice')
// an ETA that has passed is red
assert.equal(stopsOf({ ...water, eta: '2026-12-20' })[2].state, 'alert')
// nothing to press on a held, cancelled or closed booking
for (const k of ['hold', 'cancelled', 'locked']) assert.equal(mainAction(base, null, all, { ...free, [k]: true }), null)
assert.equal(mainAction({ ...base, closed_on: '2026-12-25' }, null, all, free), null)
assert.deepEqual(whatIsLeft({ ...base, closed_on: '2026-12-25' }, null, ['x'], all), [])
// a closed, held or cancelled booking asks for nothing
assert.equal(/alert|now/.test(st({ ...base, closed_on: '2026-12-25' })), false)
assert.equal(/alert|now/.test(stopsOf({ ...base, pay: 'Pending', do_on: null, last_day: null }, true).map((x) => x.state).join(' ')), false)
// but empties that are due stay red during a hold: detention runs on
assert.equal(stopsOf(base, true)[5].state, 'alert')
// exports have their own stops; a sailed export was gated in
const ex = { ...base, import: false, arrived: false, arrived_on: null, eta: '2027-01-03', boxes: 2, gated: 0, bl_on: null }
assert.deepEqual(stopsOf(ex).map((x) => x.label), ['Booked', 'Gated in', 'Sailed', 'BL released', 'Arrived', 'Paid', 'Closed'])
assert.equal(st(ex), 'done done done now todo done todo')
assert.deepEqual([daysChip('2026-12-25', '2026-12-25').text, daysChip('2026-12-23', '2026-12-25').text, daysChip('2026-12-26', '2026-12-25').text], ['Today', '2 days late', '1 day'])
// many documents do not push everything else off the card
assert.equal(whatIsLeft(base, null, ['a', 'b', 'c', 'd', 'e'], all).filter((x) => /missing/.test(x.title)).length, 3)
console.log('bookingGlance ok')
