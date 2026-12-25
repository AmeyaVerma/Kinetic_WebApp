// Shipments to be filed on Odex (Ameya, 21 Dec): due 11 days before ETA at POD, shown until "Filed on Odex" is ticked. Pure rules.
import assert from 'node:assert/strict'
import { odexToFile, odexChecked, odexLateWords, ODEX_DONE_CODES, ODEX_STEP_CODE, ODEX_LEAD_DAYS } from '../../src/lib/odexFiling.ts'

const ship = (o = {}) => ({ id: 'a', ref: 'RKSF1', type: 'Import', mode: 'Sea FCL', customer: 'C', vessel: 'V', voyage: '1', pod: 'Nhava Sheva', eta: '2026-12-30', onHold: false, cancelled: false, closed: false, ...o })
const today = '2026-12-21'
assert.equal(ODEX_LEAD_DAYS, 11)

// due on ETA - 11: ETA 30 Dec is due 19 Dec (2 days overdue on 21 Dec); ETA 1 Jan is due today; ETA 2 Jan is not due yet
let r = odexToFile([ship(), ship({ id: 'b', ref: 'RKSF2', eta: '2027-01-01' }), ship({ id: 'c', ref: 'RKSF3', eta: '2027-01-02' })], new Set(), today)
assert.deepEqual(r.rows.map((x) => [x.ref, x.dueOn, x.late, x.toEta]), [['RKSF1', '2026-12-19', 2, 9], ['RKSF2', '2026-12-21', 0, 11]])
assert.equal(odexLateWords(0), 'Due today'); assert.equal(odexLateWords(1), '1 day overdue'); assert.equal(odexLateWords(5), '5 days overdue')

// stays after the ETA has passed, until filed
r = odexToFile([ship({ eta: '2026-12-01' })], new Set(), today)
assert.deepEqual(r.rows.map((x) => [x.late, x.toEta]), [[31, -20]])

// filed, exports, air, cancelled, closed and on hold are left out; Sea LCL stays
r = odexToFile([ship(), ship({ id: 'b' }), ship({ id: 'c', type: 'Export' }), ship({ id: 'd', mode: 'Air' }), ship({ id: 'e', cancelled: true }),
  ship({ id: 'f', closed: true }), ship({ id: 'g', onHold: true }), ship({ id: 'h', mode: 'Sea LCL' })], new Set(['b']), today)
assert.deepEqual(r.rows.map((x) => x.id).sort(), ['a', 'h'])
assert.ok(!odexChecked(ship({ mode: '' })))

// no ETA: counted, not listed; filed ones with no ETA are not counted
r = odexToFile([ship({ id: 'x', eta: null }), ship({ id: 'y', eta: null })], new Set(['y']), today)
assert.equal(r.rows.length, 0); assert.equal(r.noEta, 1)

// the step codes: Filed on Odex, and the DO steps that come after it
assert.equal(ODEX_STEP_CODE, 'imp_odex_filing')
assert.deepEqual(ODEX_DONE_CODES, ['imp_odex_filing', 'imp_odex', 'imp_do_received', 'imp_do_release_cha'])
console.log('odexFiling: ok')
