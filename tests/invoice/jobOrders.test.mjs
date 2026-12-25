// Job orders to be sent (Ameya, 21 Dec): due 15 days before ETA at POD, only where a CFS is involved (FPOD = POD), shown until
// "Job order sent to CFS" is ticked. Pure rules.
import assert from 'node:assert/strict'
import { jobOrdersToSend, jobOrderChecked, jobOrderLateWords, viaCfs, JOB_ORDER_LEAD_DAYS, JOB_ORDER_STEP_CODE, JOB_ORDER_ROUTE } from '../../src/lib/jobOrders.ts'

const ship = (o = {}) => ({ id: 'a', ref: 'RKSF1', type: 'Import', mode: 'Sea FCL', customer: 'C', vessel: 'V', voyage: '1', pod: 'Nhava Sheva', fpod: 'Nhava Sheva',
  podPortId: 'p1', fpodPortId: 'p1', eta: '2026-12-30', onHold: false, cancelled: false, closed: false, ...o })
const today = '2026-12-21'
assert.equal(JOB_ORDER_LEAD_DAYS, 15)
assert.equal(JOB_ORDER_STEP_CODE, 'imp_job_order')
assert.equal(JOB_ORDER_ROUTE, 'cfs')

// due on ETA - 15: ETA 3 Jan is due 19 Dec (2 days overdue on 21 Dec); ETA 5 Jan is due today; ETA 6 Jan is not due yet
let r = jobOrdersToSend([ship({ eta: '2027-01-03' }), ship({ id: 'b', ref: 'RKSF2', eta: '2027-01-05' }), ship({ id: 'c', ref: 'RKSF3', eta: '2027-01-06' })], new Set(), today)
assert.deepEqual(r.rows.map((x) => [x.ref, x.dueOn, x.late, x.toEta]), [['RKSF1', '2026-12-19', 2, 13], ['RKSF2', '2026-12-21', 0, 15]])
assert.equal(jobOrderLateWords(0), 'Due today'); assert.equal(jobOrderLateWords(1), '1 day overdue'); assert.equal(jobOrderLateWords(5), '5 days overdue')

// stays after the ETA has passed, until sent
r = jobOrdersToSend([ship({ eta: '2026-12-01' })], new Set(), today)
assert.deepEqual(r.rows.map((x) => [x.late, x.toEta]), [[35, -20]])

// CFS route only: FPOD = POD (by port id or name) or no FPOD stays; an onward ICD is left out
assert.ok(viaCfs(ship())); assert.ok(viaCfs(ship({ fpod: '', fpodPortId: null })))
assert.ok(viaCfs(ship({ fpod: 'Jawaharlal Nehru (Nhava Sheva)', fpodPortId: 'p1' })))
assert.ok(!viaCfs(ship({ fpod: 'ICD TUMB', fpodPortId: 'p2' })))
assert.ok(!jobOrderChecked(ship({ fpod: 'ICD TUMB', fpodPortId: 'p2' })))
// discharged at Mundra or Hazira with no onward place: a CFS booking like any other
for (const pod of ['Mundra', 'Hazira Port/Surat']) assert.ok(viaCfs(ship({ pod, fpod: pod, podPortId: 'p3', fpodPortId: 'p3' })) && viaCfs(ship({ pod, fpod: '', fpodPortId: null })), pod)

// sent, exports, air, cancelled, closed, on hold and ICD bookings are left out; Sea LCL stays
r = jobOrdersToSend([ship(), ship({ id: 'b' }), ship({ id: 'c', type: 'Export' }), ship({ id: 'd', mode: 'Air' }), ship({ id: 'e', cancelled: true }),
  ship({ id: 'f', closed: true }), ship({ id: 'g', onHold: true }), ship({ id: 'h', mode: 'Sea LCL' }), ship({ id: 'i', fpod: 'ICD TUMB', fpodPortId: 'p2' })], new Set(['b']), today)
assert.deepEqual(r.rows.map((x) => x.id).sort(), ['a', 'h'])

// no ETA: counted, not listed; sent ones and ICD ones with no ETA are not counted
r = jobOrdersToSend([ship({ id: 'x', eta: null }), ship({ id: 'y', eta: null }), ship({ id: 'z', eta: null, fpod: 'ICD TUMB', fpodPortId: 'p2' })], new Set(['y']), today)
assert.equal(r.rows.length, 0); assert.equal(r.noEta, 1)
console.log('jobOrders: ok')
