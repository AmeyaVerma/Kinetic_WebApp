// SQL 2215 (Ameya 20 Dec, 8 phases): the next step by phase, the same rule as ff_lc_next_step in the database.
import assert from 'node:assert/strict'
import { closeAsTick, stepProgress, stepPhases } from '../../src/lib/stepProgress.ts'

// RKS import list after 2215 (codes as ids, required unless marked)
const imp = [
  ['imp_request', 1], ['imp_booking_confirmed', 1, true], ['imp_stuffing', 1],
  ['imp_bl_draft', 2], ['imp_bl_confirm', 2], ['imp_bl_final', 2], ['imp_freight_cert', 2],
  ['imp_pol_eta', 3], ['imp_on_board', 3, true],
  ['imp_job_order', 4], ['imp_arrival_notice', 4], ['imp_discharged', 4],
  ['imp_obl_received', 5, true], ['imp_agent_hold', 5, true], ['imp_odex', 5], ['imp_do_received', 5], ['imp_cha', 5], ['imp_do_release_cha', 5],
  ['imp_port_out', 6], ['imp_cfs_in', 6], ['imp_cfs_out', 6], ['imp_empty_drop', 6],
  ['imp_line_freight_inv', 7], ['imp_cust_freight_inv', 7], ['imp_payment', 7],
  ['imp_close', 8],
].map(([id, phase, optional], i) => ({ id, name: id, seq: phase * 100 + i, phase, optional: !!optional, is_closing: id === 'imp_close' }))
const ticks = (...ids) => new Map(ids.map((id) => [id, { skipped: false }]))
const next = (steps, ...ids) => stepProgress(steps, ticks(...ids)).next?.id ?? null

// nothing ticked: the first step
assert.equal(next(imp), 'imp_request')
// arrived and containers out, booking request never ticked (the review's 10 "stuck" bookings): next is in Containers out, not Booking
assert.equal(next(imp, 'imp_discharged', 'imp_port_out', 'imp_cfs_in'), 'imp_cfs_out')
// invoices and payment ticked early (prepaid) do not move the booking to Billing
assert.equal(next(imp, 'imp_request', 'imp_stuffing', 'imp_payment', 'imp_cust_freight_inv'), 'imp_bl_draft')
// every operational phase from the furthest one done: Billing, then Close, then steps left open behind
assert.equal(next(imp, 'imp_port_out', 'imp_cfs_in', 'imp_cfs_out', 'imp_empty_drop'), 'imp_line_freight_inv')
assert.equal(next(imp, 'imp_port_out', 'imp_cfs_in', 'imp_cfs_out', 'imp_empty_drop', 'imp_line_freight_inv', 'imp_cust_freight_inv', 'imp_payment'), 'imp_close')
assert.equal(next(imp, 'imp_port_out', 'imp_cfs_in', 'imp_cfs_out', 'imp_empty_drop', 'imp_line_freight_inv', 'imp_cust_freight_inv', 'imp_payment', 'imp_close'), 'imp_request')
// counts are unchanged: required steps only
const p = stepProgress(imp, ticks('imp_request', 'imp_on_board'))
assert.equal(p.done, 1); assert.equal(p.total, imp.filter((s) => !s.optional).length); assert.equal(p.optional, 4)
// a list with no phases (Kinetic) keeps the first open required step
const flat = imp.map(({ phase: _p, ...s }) => s)
assert.equal(next(flat, 'imp_discharged', 'imp_port_out'), 'imp_request')
// a step added later with no phase takes the phase of the step before it
const added = [...imp, { id: 'new', name: 'new', seq: 450, phase: null }].sort((a, b) => a.seq - b.seq)
assert.equal(stepPhases(added).get('new'), 4)
// a booking closed from its page has no tick on Close shipment: the closing stands for it, on the day in India
const shut = [{ id: 'a' }, { id: 'z', is_closing: true }], has = new Map([['a', 'x']])
closeAsTick(shut, has, null, (s, on) => on); assert.equal(has.size, 1)
closeAsTick(shut, has, '2026-12-26T19:30:00Z', (s, on) => on); assert.equal(has.get('z'), '2026-12-27')
console.log('lifecycle phases: ok')
