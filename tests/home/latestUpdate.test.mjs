// The customer sheet's Status (Siddharth, 24 Dec): the latest thing that happened, checked on the shapes of the live bookings of that day.
import assert from 'node:assert/strict'
import { containerShort } from '../../src/lib/containerLabel.ts'
import { latestText as words, latestUpdate } from '../../src/lib/latestUpdate.ts'
const latestText = (u) => words(u).replace(/\u00a0/g, ' ')
const T = (o) => Object.entries(o).map(([code, on]) => ({ code: 'imp_' + code, on: on && `2026-${on}` }))
const B = (n, o) => Array.from({ length: n }, (_, i) => Object.fromEntries(Object.entries(o).filter(([, [k]]) => i < k).map(([f, [, d]]) => [f + '_on', `2026-${d}`])))
const say = (t, b = [], n = 0, type = 'Import') => { const u = latestUpdate(type, t, b, n); return u && latestText(u) }
// 08: 14 of 15 back, while the DO and the arrival notice were ticked days later
assert.equal(say(T({ do_received: '12-23', arrival_notice: '12-23', bl_draft: '12-23', payment: '12-19' }), B(15, { discharged: [15, '12-03'], port_out: [15, '12-04'], fpod_in: [15, '12-08'], fpod_out: [15, '12-12'], empty_dropoff: [14, '12-17'] })), '1 container left to offload · 17 Dec')
// 09: 3 of 13 back
assert.equal(say(T({ cfs_out: '12-20', odex_filing: '12-21' }), B(13, { cfs_in: [13, '12-12'], cfs_out: [13, '12-20'], empty_dropoff: [3, '12-22'] })), '10 containers left to offload · 22 Dec')
// 13 and 14: at the ICD or the CFS, and the DO came after
assert.equal(say(T({ do_received: '12-23', odex: '12-23', cha: '12-21' }), B(10, { port_out: [10, '12-17'], fpod_in: [10, '12-19'] })), 'DO received · 23 Dec')
assert.equal(say(T({ do_received: '12-23', do_release_cha: '12-23', freight_cert: '12-23' }), B(12, { cfs_in: [12, '12-18'] })), 'DO released to CHA · 23 Dec')
// 16: at the CFS; the Odex filing ticked later is older news. 17: one container out of the port
assert.equal(say(T({ odex_filing: '12-21', job_order: '12-21' }), B(8, { discharged: [8, '12-16'], port_out: [8, '12-18'], cfs_in: [8, '12-18'] })), 'Arrived at CFS · 18 Dec')
assert.equal(say([], B(8, { discharged: [8, '12-21'], port_out: [1, '12-22'] })), '1 of 8 out of port · 22 Dec')
// on the water: the HBL came after sailing; sailing came after the draft; stuffing hides an older draft
assert.equal(say(T({ on_board: '12-04', bl_draft: '12-13', bl_final: '12-21', freight_cert: '12-22' })), 'HBL finalised · 21 Dec')
assert.equal(say(T({ on_board: '12-14', bl_draft: '12-13' })), 'Sailed · 14 Dec')
// money, rates, holds and internal steps are never told to a customer
assert.equal(say(T({ payment: '12-19', cust_freight_inv: '12-19', rates_set: '12-12', agent_hold: '12-20', job_order: '12-20', zoho_draft: '12-20', doc_checklist: '12-20' })), null)
assert.equal(say(T({ request: '12-15' })), 'Booking request received · 15 Dec'); assert.equal(say([]), null)
// more booked than entered: not all of them are back; exports
assert.equal(say([], B(2, { empty_dropoff: [2, '12-20'] }), 3), '1 container left to offload · 20 Dec'); assert.equal(say([], B(2, { empty_dropoff: [2, '12-20'] })), 'All empties returned · 20 Dec')
assert.equal(say([{ code: 'exp_line_confirmed', on: '2026-12-10' }, { code: 'exp_payment', on: '2026-12-19' }], B(4, { gate_in: [3, '12-18'] }), 0, 'Export'), '3 of 4 gated in at POL · 18 Dec')
// an empty return typed for a later day is a plan, not something that happened (package 069)
assert.equal(latestText(latestUpdate('Import', [], [{ empty_dropoff_on: '2026-12-20' }, { empty_dropoff_on: '2027-02-20' }], 0, null, '2026-12-28')), '1 container left to offload · 20 Dec')
assert.equal(latestUpdate('Import', [], [{ empty_dropoff_on: '2027-02-20' }], 0, null, '2026-12-28'), null)
// the ETD has passed and the sailing is not ticked: Sailed, unless something newer is recorded
const P = (t) => latestText(latestUpdate('Import', T(t), [], 4, '2026-12-19'))
assert.equal(P({ stuffing: '12-11' }), 'Sailed · 19 Dec'); assert.equal(P({ odex_filing: '12-21' }), 'Filed on Odex · 21 Dec'); assert.equal(P({ on_board: '12-20' }), 'Sailed · 20 Dec')
// the invoices list's Containers column
assert.deepEqual([{ count: '15', types: [{ t: '20GP', n: 15 }] }, { count: 3, types: [{ t: "40'HC", n: 1 }, { t: '20GP', n: 2 }] }, { count: '16', size: '20GP' }, { count: 6, size: '40RF' }, { count: 4, types: [{ t: '20GP', n: 3 }], size: '20GP' }, { count: 2 }, { count: '', size: '20GP' }, {}].map(containerShort),
  ['15X20', '2X20 + 1X40', '16X20', '6X40', '4X20', '2', '', ''])
console.log('latest update: all checks passed')
