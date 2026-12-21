// RKS Home "ICD pendency" card (Ameya, 21 Dec): pure numbers from icdPendencyOf. Run through tests/home/run.mjs (bundled first).
import assert from 'node:assert/strict'
import { icdPendencyOf } from '../../src/lib/icdPendency'

const box = (o = {}) => ({ ff_id: 'f1', ref: 'RKSF1', booking_type: 'Import', customer: 'C', line_name: 'L', container_id: Math.random().toString(36), container_no: 'ABCU1',
  size_type: '20GP', pod: 'Nhava Sheva', fpod: 'ICD Tughlakabad', pod_port_id: null, fpod_port_id: null, eta: '2026-12-10',
  port_in_on: null, port_out_on: null, fpod_in_on: null, fpod_out_on: null, cfs_out_on: null, empty_return_on: null, ...o })
const today = '2026-12-21'

let r = icdPendencyOf([], today)
assert.deepEqual([r.atPort, r.longest, r.routes.length], [0, null, 0])

r = icdPendencyOf([
  box({ port_in_on: '2026-12-11' }), // at the port 10 days, not at the ICD
  box({ port_in_on: '2026-12-19' }), // 2 days
  box({ port_in_on: '2026-12-15', fpod_in_on: '2026-12-18' }), // reached the ICD: not at the port any more
  box(), // yet to arrive
  box({ fpod: '' }), // no FPOD: port is the final place, left out
  box({ fpod: 'Nhava Sheva', port_in_on: '2026-12-01' }), // FPOD = POD, left out
  box({ booking_type: 'Export', port_in_on: '2026-12-01' }), // exports left out
  box({ port_in_on: '2026-12-25' }), // a date after today does not count yet: still to arrive
], today)
assert.equal(r.atPort, 2)
assert.equal(r.longest, 10)
assert.equal(r.routes.length, 1)
assert.equal(r.routes[0].route, 'Nhava Sheva → ICD Tughlakabad')
assert.deepEqual([r.routes[0].by.podonly, r.routes[0].by.atfinal, r.routes[0].by.arrive, r.routes[0].longest], [2, 1, 2, 10])

// a route with only returned or out boxes is not listed
r = icdPendencyOf([box({ port_in_on: '2026-12-01', fpod_in_on: '2026-12-03', fpod_out_on: '2026-12-05' })], today)
assert.deepEqual([r.atPort, r.routes.length], [0, 0])
console.log('icdPendency: ok')
