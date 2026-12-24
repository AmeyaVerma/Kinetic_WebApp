// Empty offloading status (Siddharth, 23 Dec): the three rows of his sheet, from container dates.
import assert from 'node:assert/strict'
import { allEmptiesBack, emptyOffload, leftWords } from '../../src/lib/emptyOffload.ts'
const today = '2026-12-23'
// the customer sheet drops a shipment only when every booked container is back
assert.deepEqual([[17, 17, 17], [14, 15, 15], [2, 2, 3], [0, 0, 1]].map((a) => allEmptiesBack(...a)), [true, false, false, false])
const mk = (id, n, back, o = {}) => Array.from({ length: n }, (_, i) => ({ ff_id: id, ref: id, booking_type: 'Import', customer: 'C', line_name: 'MSC', pod: 'Nhava Sheva', fpod: 'Nhava Sheva', container_id: `${id}${i}`, size_type: '20GP',
  port_in_on: '2026-12-12', empty_return_on: i < back ? '2026-12-20' : null, free_ends_on: '2026-12-29', eta: '2026-12-12', ...o }))
const r = emptyOffload([...mk('c', 12, 0), ...mk('a', 15, 14, { fpod: 'ICD TUMB', free_ends_on: '2026-12-23' }), ...mk('b', 13, 3, { line_name: 'TNS', fpod: null, free_ends_on: '2026-12-25' }),
  ...mk('done', 4, 4), ...mk('x', 5, 0, { port_in_on: null }), ...mk('sea', 5, 0, { port_in_on: null, eta: '2027-01-05' }), ...mk('exp', 2, 0, { booking_type: 'Export' }), ...mk('nofree', 1, 0, { free_ends_on: null, size_type: '40HC' }),
  ...mk('none', 1, 0, { container_id: null })], today)
assert.deepEqual(r.rows.map((x) => [x.ref, x.booked, x.offloaded, x.balance, x.line, x.loc, x.lastDay, x.left]), [
  ['a', '15X20', '14X20', '1X20', 'MSC', 'ICD Tumb', '2026-12-23', 0], ['b', '13X20', '3X20', '10X20', 'TNS', 'NSA', '2026-12-25', 2],
  ['c', '12X20', '0', '12X20', 'MSC', 'NSA', '2026-12-29', 6], ['nofree', '1X40', '0', '1X40', 'MSC', 'NSA', null, null]])
assert.deepEqual(r.noDates.map((x) => x.ref), ['x'])
// containers still out with different last days: the earliest; a returned container's day does not count
const m = emptyOffload([...mk('m', 1, 1, { free_ends_on: '2026-12-01' }), ...mk('m', 1, 0, { free_ends_on: '2026-12-28', container_id: 'm9' }), ...mk('m', 1, 0, { free_ends_on: '2026-12-22', container_id: 'm8', size_type: '40HC' })], today).rows[0]
assert.deepEqual(m.due.map((d) => [d.day, d.left, d.nos.length, d.size]), [['2026-12-22', -1, 1, '1X40'], ['2026-12-28', 5, 1, '1X20']])
assert.deepEqual([m.booked, m.balance, m.lastDay], ['2X20 + 1X40', '1X20 + 1X40', '2026-12-22'])
assert.deepEqual([-1, -3, 0, 1, 6, null].map(leftWords), ['1 day over', '3 days over', 'Today', '1 day left', '6 days left', 'Free days not set'])
// only bookings whose DO is released (24 Dec): ticked, or a container already out of the CFS / ICD or back empty; the rest are counted, not listed
const d = emptyOffload([...mk('tick', 2, 0), ...mk('wait', 2, 0), ...mk('back', 3, 1), ...mk('cfs', 1, 0, { cfs_out_on: '2026-12-20' }), ...mk('icd', 1, 0, { fpod_out_on: '2026-12-20' }), ...mk('sea', 1, 0, { port_in_on: null })], today, new Set(['tick']))
assert.deepEqual([d.rows.map((x) => x.ref).sort(), d.noDo, d.noDates.length], [['back', 'cfs', 'icd', 'tick'], 1, 0])
console.log('emptyOffload: ok')
{ // Kinetic NVOCC (24 Dec): its own empties, exports too once discharged; the link opens the booking
  const b = (o) => ({ nv: true, ff_id: 'n', ref: 'KLNVO1', booking_type: 'Export', customer: 'Acme', line_name: 'V 1', pol: 'NHAVA SHEVA', pod: 'SOHAR', fpod: 'SOHAR', container_id: o.container_no, size_type: '20GP', eta: '2026-12-01', port_in_on: '2026-12-02', empty_return_on: null, free_ends_on: '2026-12-15', ...o })
  const r = emptyOffload([b({ container_no: 'A' }), b({ container_no: 'B', empty_return_on: '2026-12-10' })], '2026-12-24')
  if (r.rows.length !== 1 || !r.rows[0].nv || r.rows[0].loc !== 'Sohar' || r.rows[0].balance !== '1X20' || r.rows[0].left !== -9) throw new Error('nv offload ' + JSON.stringify(r))
  if (emptyOffload([b({ container_no: 'A', nv: undefined })], '2026-12-24').rows.length) throw new Error('a freight export has no empty to offload')
  console.log('ok  NVOCC exports are in Empty offloading once discharged; freight exports are not')
}
