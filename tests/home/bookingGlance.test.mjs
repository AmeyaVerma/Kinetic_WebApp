// The top of the RKS booking page: what needs somebody, the ship over the 8 phases, the one next button and what is left (src/lib/bookingGlance.ts; RKS audit F176, F185, mockup 5)
import assert from 'node:assert/strict'
import { alertLine, daysChip, fullyPaid, mainAction, stopsOf, whatIsLeft } from '../../src/lib/bookingGlance.ts'
import { currentPhase, phaseRows, voyageFraction } from '../../src/components/rks-booking/phaseRows.ts'
import { emptiesAfter } from '../../src/lib/scenes.ts'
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
assert.deepEqual(mainAction(half, null, all, free), { label: 'Make local invoice', tab: 'invoicing', make: 'local' })
// somebody without Invoicing is not sent there, and is not told to release a DO that is still blocked
assert.equal(mainAction(half, { code: 'imp_do_release_cha', name: 'DO release to CHA', planned: null }, new Set(['container']), free).label, 'Enter empty returns')
// paid, DO here, not released
assert.equal(mainAction({ ...base, do_on: null, last_day: '2027-01-20' }, null, all, free).label, 'Release the DO')
// a booking on the water: one stop is next, nothing is red
const water = { ...base, arrived: false, arrived_on: null, eta: '2027-01-08', pay: 'Not invoiced', paid_on: null, freight_missing: true, local_missing: true, do_on: null, do_in: false, last_day: null }
assert.equal(st(water), 'done done now todo todo todo todo')
assert.equal(stopsOf(water)[2].sub, 'ETA 8 Jan 2027')
assert.deepEqual(mainAction(water, null, all, free), { label: 'Make freight invoice', tab: 'invoicing', make: 'freight' }) // opens the new invoice itself
// an ETA that has passed is red
assert.equal(stopsOf({ ...water, eta: '2026-12-20' })[2].state, 'alert')
// nothing to press on a held, cancelled or closed booking
for (const k of ['hold', 'cancelled', 'locked']) assert.equal(mainAction(base, null, all, { ...free, [k]: true }), null)
assert.equal(mainAction({ ...base, closed_on: '2026-12-25' }, null, all, free), null)
assert.deepEqual(whatIsLeft({ ...base, closed_on: '2026-12-25' }, null, ['x'], all), [])
// Kinetic (3751): closed, and still on the list of Accounts to invoice: the page says the same, and only that
const shut = (to_invoice, may = all) => whatIsLeft({ ...base, closed_on: '2026-12-25', to_invoice }, null, ['x'], may)
assert.deepEqual(shut({ part: 'both', proforma: false }).map((x) => [x.title, x.go?.tab]), [['No invoice is made', 'invoicing']])
assert.equal(shut({ part: 'both', proforma: true })[0].title, 'Tax Invoice not made'); assert.equal(shut({ part: 'local', proforma: true })[0].title, 'Local invoice not made')
assert.equal(shut({ part: 'both', proforma: false }, new Set(['documents']))[0].go, undefined)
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

// Kinetic (SQL 3680): on a Prepaid House BL the agent collects the freight, so the DO waits for the agent's confirmation and nothing calls it ready before that
const agent = { ...base, do_on: null, last_day: '2027-01-20', agent_collects: true, agent_on: null, terms_missing: false, credit_waiting: false }
assert.equal(mainAction(agent, null, all, free).label, 'Mark agent collected')
assert.equal(alertLine(agent), '')
assert.ok(whatIsLeft(agent, null, [], all).some((x) => x.key === 'agent' && x.go.tab === 'lifecycle'))
assert.equal(mainAction({ ...agent, agent_on: '2026-12-24' }, null, all, free).label, 'Release the DO')
assert.equal(whatIsLeft({ ...agent, agent_on: '2026-12-24' }, null, [], all).some((x) => x.key === 'agent'), false)
assert.notEqual(mainAction({ ...agent, agent_collects: false, credit_waiting: true }, null, all, free)?.label, 'Release the DO')
assert.deepEqual(whatIsLeft({ ...agent, agent_collects: false, terms_missing: true, credit_waiting: true }, null, [], all).map((x) => x.key).filter((k) => ['terms', 'credit', 'agent'].includes(k)), ['terms', 'credit'])

// the one line under the phases: only what is red, in words
assert.equal(alertLine({ ...base, boxes: 13, back: 10, last_day: '2026-12-25' }), 'Empties back: 10 of 13, by 25 Dec')
assert.equal(alertLine({ ...base, pay: 'Pending', paid_on: null, do_on: null, last_day: '2027-01-20' }), 'Paid: not paid yet')
assert.equal(alertLine({ ...base, do_on: null, last_day: null }), 'DO is here, not released yet')
assert.equal(alertLine({ ...water, eta: '2026-12-20' }), 'Not arrived yet: ETA 20 Dec')
assert.equal(alertLine({ ...water, eta: null }), 'Not arrived yet: no ETA')
assert.equal(alertLine(water), '')
assert.equal(alertLine({ ...base, closed_on: '2026-12-25' }), '')
assert.equal(alertLine({ ...base, pay: 'Pending', do_on: null, last_day: null }, true), '')
assert.equal(alertLine(base, true), 'Empties back: 0 of 12, by 29 Dec')

// the 8 phases and the ship: it stands in the first phase not finished; Billing never holds it back; optional steps are not counted
const steps = [1, 1, 2, 2, 3, 4, 5, 6, 7, 7, 8].map((phase, i) => ({ id: `s${i}`, name: `s${i}`, seq: i, phase })), opt = { id: 'o', name: 'o', seq: 99, phase: 2, optional: true }
const rowsOf = (...ids) => phaseRows({ steps: [...steps, opt], live: new Set(ids) }, 'Import')
assert.deepEqual(rowsOf('s0', 's1', 's2').slice(0, 2).map((r) => [r.name, r.done, r.total]), [['Booking', 2, 2], ['Documents', 1, 2]])
assert.equal(voyageFraction(rowsOf()), 0)
assert.equal(voyageFraction(rowsOf('s0', 's1', 's2')), 1.5 / 8)
assert.equal(currentPhase(rowsOf('s0', 's1', 's2', 's3', 's4', 's5', 's6', 's7')), 7) // Billing is open, the ship is on its way to Close
assert.equal(voyageFraction(rowsOf('s0', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 's10')), 1)
assert.equal(phaseRows({ steps: steps.map((s) => ({ ...s, phase: null })), live: new Set() }, 'Export').some((r) => r.total > 0), false)

// the empties scene: only containers that came back with this save; a date still to come is a plan
const boxes3 = [{ id: 'a', back: '2026-12-20' }, { id: 'b', back: null }, { id: 'c', back: null }]
const set = (id, d, old = null) => ({ id, d, old })
assert.deepEqual(emptiesAfter(boxes3, [set('b', '2026-12-25')], '2026-12-25'), { added: 1, back: 2, total: 3 })
assert.deepEqual(emptiesAfter(boxes3, [set('b', '2026-12-25'), set('c', '2026-12-24')], '2026-12-25'), { added: 2, back: 3, total: 3 })
assert.deepEqual(emptiesAfter(boxes3, [set('b', '2026-12-28')], '2026-12-25'), { added: 0, back: 1, total: 3 })
assert.deepEqual(emptiesAfter(boxes3, [set('a', '2026-12-21', '2026-12-20')], '2026-12-25'), { added: 0, back: 1, total: 3 })
assert.deepEqual(emptiesAfter(boxes3, [set('a', null, '2026-12-20')], '2026-12-25'), { added: 0, back: 0, total: 3 })
console.log('bookingGlance ok')
