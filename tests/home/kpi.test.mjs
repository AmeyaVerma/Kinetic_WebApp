// RKS Home definitions (Phase 8): pure counting over a fixed set of bookings. No database.
import assert from 'node:assert/strict'
import * as k from '../../src/lib/kpi.ts'

const today = '2026-11-29'
// R5f: the Home cards find these steps by step code, not by name
const CODES = { 'Export|Sailed (on board)': 'exp_sailed', 'Import|Vessel sailed from origin': 'imp_bl_confirm', 'Import|Arrived at POD': 'imp_discharged' }
const steps = [
  ...['Booking confirmed', 'Empty container picked up', 'Stuffing done', 'Shipping bill filed', 'VGM submitted', 'SI submitted', 'Gate-in at port', 'BL draft approved', 'Sailed (on board)', 'BL released', 'Arrived at destination', 'Delivered', 'Closed'].map((name, i) => ({ direction: 'Export', seq: i + 1, name })),
  ...['Pre-alert received', 'Vessel sailed from origin', 'IGM filed', 'Arrived at POD', 'CAN sent', 'DO issued', 'Bill of entry filed', 'Customs cleared', 'Delivered', 'Empty returned', 'Closed'].map((name, i) => ({ direction: 'Import', seq: i + 1, name })),
].map((s) => ({ ...s, code: CODES[`${s.direction}|${s.name}`] }))
const b = (o) => ({ id: o.id, ref: o.id, type: 'Import', pol: 'JEBEL ALI', pod: 'NHAVA SHEVA', line: 'ARKAS', stage: '', closed: false, created: '2026-11-10T06:00:00Z', podEta: null, lastAt: '2026-11-27T06:00:00Z', containers: 1, ...o })
const bookings = [
  b({ id: 'I1', stage: 'Vessel sailed from origin', podEta: '2026-12-02', containers: 2 }),            // in transit, arriving
  b({ id: 'I2', stage: 'Arrived at POD', created: '2026-10-20T06:00:00Z', lastAt: '2026-11-01T06:00:00Z' }), // last month, docs pending (no DO/CAN), stale
  b({ id: 'E1', type: 'Export', stage: 'Sailed (on board)', containers: 3, pol: 'NHAVA SHEVA', pod: 'JEBEL ALI', line: 'GNW' }), // in transit, docs pending
  b({ id: 'E2', type: 'Export', stage: 'Closed', closed: true, created: '2026-11-02T06:00:00Z' }),
  b({ id: 'I3', stage: 'Booking confirmed', podEta: '2026-12-20', lastAt: null, created: '2026-11-15T06:00:00Z' }),
]
const containers = [['I1', "20' GP"], ['I1', "40' HC"], ['E1', "40' GP"], ['E1', "40' HC"], ['E1', "20' GP"], ['I2', "20' GP"], ['E2', "20' GP"]].map(([shipmentId, size]) => ({ shipmentId, size }))
const slots = new Map([['I2', new Set(['DO'])], ['E1', new Set(['MBL', 'HBL'])]])
const freeEnds = new Map([['I1', '2026-12-01'], ['I3', '2026-12-30'], ['E2', '2026-12-01']])
const d = { bookings, containers, slots, freeEnds, steps }
const ids = (rows) => rows.map((r) => r.id).sort().join(',')

assert.equal(ids(k.homeBookingsIn(bookings, '2026-11')), 'E1,E2,I1,I3')
assert.equal(ids(k.homeBookingsIn(bookings, '2026-10')), 'I2')
assert.equal(k.homeContainersIn(d, '2026-11').length, 6)                      // I1 2 + E1 3 + E2 1
assert.equal(k.homeContainersIn(d, '2026-11').filter((c) => k.containerFeet(c.size) === '40').length, 3) // 40' includes HC
assert.equal(ids(k.homeInTransit(d)), 'E1,I1')
assert.equal(ids(k.homeArriving(bookings, today)), 'I1')
assert.equal(ids(k.homeDocsPending(d)), 'I2')                                 // E1 has MBL and HBL; I2 has DO but no CAN
assert.equal(ids(k.homeFreeTimeEnding(d, today)), 'I1')                       // E2 is closed, I3 is far off
assert.equal(ids(k.homeStale(bookings, today)), 'I2,I3')                      // I3 never ticked: counted from creation (15 Nov)
assert.equal(ids(k.homeOpen(bookings)), 'E1,I1,I2,I3')
assert.equal(ids(k.homeKpiRows('month_import', d, today)), 'I1,I3')
assert.equal(k.homeKpiRows('nonsense', d, today), null)
// the figures never carry money: a booking row has no amount, rate or currency field
for (const key of Object.keys(bookings[0])) assert.ok(!/amount|rate|price|sell|buy|gp|margin|currency|total/i.test(key.replace('podEta', '')), key)
console.log('home kpi: ok')
