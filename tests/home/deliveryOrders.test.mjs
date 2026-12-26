// Delivery orders (audit F187) and My work today (F167, F182, F190): whose turn it is, and what stands on each person's list. Sample names only.
import assert from 'node:assert/strict'
import { calledName, doChips, doTurn, freeDayTone, isMine, whoName } from '../../src/lib/deliveryOrders'
import { isUrgent, myWork, waitingOnOthers, whenChip } from '../../src/lib/myWork'

const today = '2026-12-25'
const people = { documents: { id: 'c', name: 'Asha Rao', known_as: "Asha ma'am" }, accounts: { id: 's', name: 'Ravi Kumar' }, containers: { id: 'd', name: null } }
const DOCS = { documents: true, accounts: false, containers: false, admin: false }, ACC = { ...DOCS, documents: false, accounts: true }, BOX = { ...DOCS, documents: false, containers: true }, ADMIN = { ...BOX, containers: false, admin: true }
const row = (o = {}) => ({ id: 'a', ref: 'S-1', customer: 'Sample', eta: '2026-12-22', arrived_on: '2026-12-22', boxes: '4X20', line_inv_on: '2026-12-20', line_freight_on: null, missing: [], approval: false, unsent: false, paid: true, credit_wait: false,
  may_release: true, line_paid_on: '2026-12-23', line_paid_mark: false, do_in_on: '2026-12-24', do_out_on: null, last_free_day: '2026-12-29', started: true, n: 4, back: 0, on_hold: false, hold_reason: null, ...o })
const turn = (o) => { const t = doTurn(row(o), today); return [t.who, t.act] }

// the six rows of the agreed mockup
assert.deepEqual(turn({}), ['documents', 'release'])
assert.deepEqual(turn({ line_paid_on: null, do_in_on: null }), ['accounts', 'line_paid'])
assert.deepEqual(turn({ paid: false, may_release: false, line_paid_on: null }), ['customer', 'open'])
const none = { line_inv_on: null, missing: ['freight', 'local'], paid: false, may_release: false, line_paid_on: null, do_in_on: null, arrived_on: null, started: false, last_free_day: null }
assert.deepEqual(turn({ ...none, eta: '2027-01-01' }), ['documents', 'upload'])
assert.deepEqual(turn({ ...none, eta: '2027-01-06' }), ['line', 'open'])
assert.deepEqual(turn({ do_out_on: '2026-12-24' }), ['containers', 'containers'])
// in between
assert.deepEqual(turn({ missing: ['local'], paid: false, may_release: false }), ['accounts', 'invoice'])
assert.deepEqual(turn({ approval: true, paid: false, may_release: false }), ['approval', 'open'])
assert.deepEqual(turn({ unsent: true, paid: false, may_release: false }), ['accounts', 'invoice'])
assert.deepEqual(turn({ credit_wait: true, may_release: false }), ['admin', 'open'])
assert.deepEqual(turn({ do_in_on: null }), ['documents', 'upload']) // line is paid, the DO is not in
assert.deepEqual(turn({ on_hold: true, hold_reason: 'Customs issue' }), ['hold', 'open'])
// a DO that is in no longer waits for the line's invoice, but our own invoices still stand before the release
assert.deepEqual(turn({ line_inv_on: null }), ['documents', 'release'])
assert.deepEqual(turn({ line_inv_on: null, paid: false, may_release: false }), ['customer', 'open'])

assert.equal(freeDayTone('2026-12-27', today), 'danger'); assert.equal(freeDayTone('2026-12-29', today), 'warn'); assert.equal(freeDayTone(null, today), null)
assert.equal(whoName('documents', people), "Asha ma'am"); assert.equal(whoName('accounts', people), 'Ravi'); assert.equal(calledName(people.containers, 'containers'), 'Containers')
assert.ok(isMine('admin', ADMIN) && isMine('approval', ADMIN) && !isMine('documents', ADMIN) && !isMine('customer', DOCS))
const list = [row(), row({ id: 'b', ref: 'S-2', line_paid_on: null, do_in_on: null }), row({ id: 'c', ref: 'S-3', paid: false, may_release: false })]
assert.deepEqual(doChips(list, people, DOCS, today).map((c) => `${c.label} ${c.n}`), ['All 3', 'Mine 1', 'Ravi 1', 'Customer 1'])

// the chip
assert.deepEqual([-2, 0, 1, 2, 3, 7, 8, null].map((d) => whenChip(d).label), ['2 days late', 'Today', '1 day', '2 days', '3 days', '7 days', '8 days', 'This week'])
assert.deepEqual([0, 2, 3, 8].map((d) => whenChip(d).tone), ['danger', 'danger', 'warn', 'muted'])

const box = (o = {}) => ({ ffId: 'a', ref: 'S-1', customer: 'Sample', line: 'Line A', discharged: '2026-12-12', returned: null, left: 0, ...o })
const facts = (me, o = {}) => ({ today, me, people, dos: list, odex: [{ id: 'o', ref: 'S-5', customer: 'Sample', eta: '2026-12-27', pod: 'Port A' }], jobs: [{ id: 'j', ref: 'S-6', customer: 'Sample', eta: '2026-12-28', pod: 'Port A' }],
  releaseBl: [{ ff_id: 'r', ref: 'S-7', customer: 'Sample', days_since_arrival: 2, agent_hold: false }], freight: [{ id: 'f', ref: 'S-8', customer: 'Sample', eta: '2027-01-05' }, { id: 'm', ref: 'S-9', customer: 'Sample', eta: '2027-01-02' }],
  toMake: [{ ff_id: 'm', ref: 'S-9', customer: 'Sample', days: 1, freight: 0, local: 1, other: 0 }], sentBack: [], boxes: [box(), box(), box({ left: 5 }), box({ returned: '2026-12-20' }), box({ ffId: 'u', ref: 'S-4', left: null })], usual: new Map([['line a', 14]]),
  passes: [{ id: 'p', ff_id: 'x', ref: 'S-10', what: 'Upload the MBL', note: null, due_at: null, to_me: true, from_name: 'Ravi', to_name: 'Asha', status: 'Open', created_at: '2026-12-24T05:00:00Z', done_at: null }], counts: [{ key: 'line', title: 'Line booking no. missing', n: 3, one: 'booking', to: '/x' }], ...o })
const keys = (me, o) => myWork(facts(me, o)).map((r) => r.key)

// documents: containers, the release, Odex, release BL, job order, a passed job; no invoice and no payment
assert.deepEqual(keys(DOCS), ['free:a', 'do:a', 'rbl:r', 'odex:o', 'job:j', 'unset:u', 'pass:p', 'n:line'])
// more than a week late stands after today's lines; a container past its free days still stands first
assert.deepEqual(keys(DOCS, { jobs: [{ id: 'j', ref: 'S-6', customer: 'Sample', eta: '2026-12-10', pod: 'Port A' }], boxes: [box({ left: -9 })], counts: [], passes: [] }), ['free:a', 'do:a', 'rbl:r', 'job:j', 'odex:o'])
// a Prepaid HBL has no freight invoice to make: only an admin lets the DO go
assert.deepEqual(turn({ prepaid: true, may_release: false }), ['admin', 'open'])
assert.deepEqual(turn({ prepaid: true, may_release: false, missing: ['local'], paid: false }), ['accounts', 'invoice'])
// containers: never an invoice, a payment, Odex or a DO
assert.deepEqual(keys(BOX, { counts: [] }), ['free:a', 'job:j', 'unset:u', 'pass:p'])
// accounts: invoices and the line's payment, one line per booking even when two lists name it
assert.deepEqual(keys(ACC, { counts: [], passes: [] }), ['make:m', 'do:b', 'freight:f'])
// last check: the invoice is in the ERP and only its step is open: that is what the line asks for, at both companies
for (const kl of [false, true]) assert.deepEqual(myWork(facts(ACC, { kl, toMake: [], freight: [{ id: 'f', ref: 'S-8', customer: 'Sample', eta: '2027-01-05', made: true }] })).filter((r) => r.key === 'freight:f').map((r) => [r.title, r.button, r.act.to]), [['Freight invoice is made: tick it once it is sent', 'Open lifecycle', '/freight/f?tab=lifecycle']])
const w = myWork(facts(DOCS))
assert.equal(w[0].title, 'Last free day: 2 containers still out'); assert.match(w[0].sub, /2 of 4 containers/)
assert.equal(w.find((r) => r.key === 'unset:u').button, 'Set 14 days')
assert.deepEqual(myWork(facts(BOX)).find((r) => r.key === 'unset:u').act, { kind: 'go', to: '/mnr-tracking/u' }) // only documents may type the booking's free days
assert.equal(w.filter(isUrgent).length, 4)
// no amount on anybody's list
assert.ok(![...w, ...myWork(facts(ACC))].some((r) => /₹|\$|USD|INR/.test(r.title + r.sub)))

const wait = waitingOnOthers(facts(DOCS, { passes: [{ ...facts(DOCS).passes[0], to_me: false }] }))
assert.deepEqual(wait.map((x) => x.who), ['Asha', 'Ravi', 'Customer'])
assert.deepEqual(waitingOnOthers(facts(BOX, { passes: [] })), []) // the containers list does not carry other people's DOs
console.log('delivery orders and my work: ok')

// E2, Kinetic freight (SQL 3702): Prepaid or Collect is chosen first, and an agent who collects has to confirm; without these two facts (RKS) nothing changes
assert.deepEqual(turn({ no_terms: true, missing: ['freight', 'local'], paid: false, may_release: false }), ['documents', 'open'])
assert.deepEqual(turn({ agent_wait: true, may_release: false }), ['agent', 'open'])
assert.deepEqual(turn({ agent_wait: true, paid: false, may_release: false }), ['customer', 'open'])
assert.deepEqual(turn({ agent_wait: false, no_terms: false }), turn({}))
