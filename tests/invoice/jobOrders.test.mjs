// Job orders to be sent (Ameya, 21 Dec): due 15 days before ETA at POD, only where the FPOD (else the POD) is Nhava Sheva, shown until
// "Job order sent to CFS" is ticked. Pure rules.
import assert from 'node:assert/strict'
import { jobOrdersToSend, jobOrderChecked, jobOrderLateWords, needsJobOrder, JOB_ORDER_LEAD_DAYS, JOB_ORDER_STEP_CODE } from '../../src/lib/jobOrders.ts'

const ship = (o = {}) => ({ id: 'a', ref: 'RKSF1', type: 'Import', mode: 'Sea FCL', customer: 'C', vessel: 'V', voyage: '1', pod: 'Nhava Sheva', fpod: 'Nhava Sheva',
  podPortId: 'p1', fpodPortId: 'p1', eta: '2026-12-30', onHold: false, cancelled: false, closed: false, ...o })
const today = '2026-12-21'
assert.equal(JOB_ORDER_LEAD_DAYS, 15)
assert.equal(JOB_ORDER_STEP_CODE, 'imp_job_order')

// due on ETA - 15: ETA 3 Jan is due 19 Dec (2 days overdue on 21 Dec); ETA 5 Jan is due today; ETA 6 Jan is not due yet
let r = jobOrdersToSend([ship({ eta: '2027-01-03' }), ship({ id: 'b', ref: 'RKSF2', eta: '2027-01-05' }), ship({ id: 'c', ref: 'RKSF3', eta: '2027-01-06' })], new Set(), today)
assert.deepEqual(r.rows.map((x) => [x.ref, x.dueOn, x.late, x.toEta]), [['RKSF1', '2026-12-19', 2, 13], ['RKSF2', '2026-12-21', 0, 15]])
assert.equal(jobOrderLateWords(0), 'Due today'); assert.equal(jobOrderLateWords(1), '1 day overdue'); assert.equal(jobOrderLateWords(5), '5 days overdue')

// stays after the ETA has passed, until sent
r = jobOrdersToSend([ship({ eta: '2026-12-01' })], new Set(), today)
assert.deepEqual(r.rows.map((x) => [x.late, x.toEta]), [[35, -20]])

// the FPOD decides, the POD when no FPOD is filled: Nhava Sheva in any of its spellings, and nothing else (Siddharth, 28 Dec)
for (const [fpod, pod, yes] of [['Nhava Sheva', 'Nhava Sheva', true], ['', 'Nhava Sheva', true], [null, 'Jawaharlal Nehru (Nhava Sheva)', true], ['JNPT', 'Mundra', true], ['Nhava Sheva', 'Hazira Port/Surat', true], ['', '', true],
  ['Hazira Port/Surat', 'Hazira Port/Surat', false], ['', 'Hazira Port/Surat', false], ['Hazira Port/Surat', 'Nhava Sheva', false], ['Mundra', 'Mundra', false], ['ICD TUMB', 'Nhava Sheva', false], ['MUNDRA PORT SEZ', '', false]])
  { assert.equal(needsJobOrder(fpod, pod), yes, `${fpod} / ${pod}`); assert.equal(jobOrderChecked(ship({ fpod: fpod ?? '', pod })), yes) }

// sent, exports, air, cancelled, closed, on hold and ICD bookings are left out; Sea LCL stays
r = jobOrdersToSend([ship(), ship({ id: 'b' }), ship({ id: 'c', type: 'Export' }), ship({ id: 'd', mode: 'Air' }), ship({ id: 'e', cancelled: true }),
  ship({ id: 'f', closed: true }), ship({ id: 'g', onHold: true }), ship({ id: 'h', mode: 'Sea LCL' }), ship({ id: 'i', fpod: 'ICD TUMB', fpodPortId: 'p2' }), ship({ id: 'j', pod: 'Hazira Port/Surat', fpod: '' })], new Set(['b']), today)
assert.deepEqual(r.rows.map((x) => x.id).sort(), ['a', 'h'])

// no ETA: counted, not listed; sent ones and ICD ones with no ETA are not counted
r = jobOrdersToSend([ship({ id: 'x', eta: null }), ship({ id: 'y', eta: null }), ship({ id: 'z', eta: null, fpod: 'ICD TUMB', fpodPortId: 'p2' })], new Set(['y']), today)
assert.equal(r.rows.length, 0); assert.equal(r.noEta, 1)
console.log('jobOrders: ok')
