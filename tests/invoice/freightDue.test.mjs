// Freight invoices not raised (Ameya, 21 Dec): due 15 days before ETA at POD. Pure rules, no database.
import assert from 'node:assert/strict'
import { freightNotRaised, isFreightLine, lateWords, freightChecked, FREIGHT_NOT_ASKED, FREIGHT_STEP_CODES } from '../../src/lib/freightDue.ts'

const ship = (o = {}) => ({ id: 'a', ref: 'RKSF1', type: 'Import', customer: 'C', vessel: 'V', voyage: '1', pod: 'Nhava Sheva', eta: '2026-12-30', hblTerms: 'Collect', onHold: false, cancelled: false, closed: false, ...o })
const today = '2026-12-21'

// freight lines: ocean, sea and air freight count; the INR freight certificate does not
assert.ok(isFreightLine('OCEAN FREIGHT CHARGES')); assert.ok(isFreightLine('Air freight')); assert.ok(isFreightLine('OCEAN FREIGHT (GST)'))
assert.ok(!isFreightLine('FREIGHT CERTIFICATE')); assert.ok(!isFreightLine('FREIGHT CERTIFICATE FEES')); assert.ok(!isFreightLine('THC')); assert.ok(!isFreightLine(null))

// due on ETA - 15: ETA 3 Jan is due 19 Dec, 2 days overdue on 21 Dec; ETA 5 Jan is due today; ETA 6 Jan is not due yet
let r = freightNotRaised([ship({ eta: '2027-01-03' }), ship({ id: 'b', ref: 'RKSF2', eta: '2027-01-05' }), ship({ id: 'c', ref: 'RKSF3', eta: '2027-01-06' })], new Set(), today)
assert.deepEqual(r.rows.map((x) => [x.ref, x.dueOn, x.late, x.toEta]), [['RKSF1', '2026-12-19', 2, 13], ['RKSF2', '2026-12-21', 0, 15]])
assert.equal(lateWords(0), 'Due today'); assert.equal(lateWords(1), '1 day overdue'); assert.equal(lateWords(2), '2 days overdue')

// raised, cancelled, closed, on hold and prepaid imports are left out; prepaid exports and collect imports stay
r = freightNotRaised([ship(), ship({ id: 'b' }), ship({ id: 'c', cancelled: true }), ship({ id: 'd', closed: true }), ship({ id: 'e', onHold: true }),
  ship({ id: 'f', hblTerms: 'Prepaid' }), ship({ id: 'g', type: 'Export', hblTerms: 'Prepaid' }), ship({ id: 'h', hblTerms: null })], new Set(['b']), today)
assert.deepEqual(r.rows.map((x) => x.id).sort(), ['a', 'g', 'h'])
assert.ok(!freightChecked(ship({ hblTerms: 'prepaid' })))

// no ETA: counted, not listed; most overdue first, ETA already passed shows a negative toEta
r = freightNotRaised([ship({ id: 'x', eta: null }), ship({ id: 'y', ref: 'B', eta: '2026-12-10' }), ship({ id: 'z', ref: 'A', eta: '2026-12-25' })], new Set(), today)
assert.equal(r.noEta, 1)
assert.deepEqual(r.rows.map((x) => [x.id, x.late, x.toEta]), [['y', 26, -11], ['z', 11, 4]])
// a Lifecycle tick on the customer freight invoice step (import or export) counts as raised (Ameya, 21 Dec)
assert.deepEqual(FREIGHT_STEP_CODES, ['imp_cust_freight_inv', 'exp_freight_invoice'])
r = freightNotRaised([ship({ id: 'k' }), ship({ id: 'n', eta: null })], new Set(['k', 'n']), today)
assert.equal(r.rows.length, 0); assert.equal(r.noEta, 0)
// taken off by hand: neither listed nor counted, and the next one stays
assert.equal(FREIGHT_NOT_ASKED.size, 1)
for (const id of FREIGHT_NOT_ASKED) { r = freightNotRaised([ship({ id }), ship({ id, eta: null }), ship({ id: 'stays' })], new Set(), today); assert.deepEqual([r.rows.map((x) => x.id), r.noEta], [['stays'], 0]) }
console.log('freightDue: all checks pass')
