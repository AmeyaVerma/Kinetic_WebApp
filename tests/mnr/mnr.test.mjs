// MNR page (SQL 1241): bookings with no container rows still show, and the All tab keeps imports and exports together.
import assert from 'node:assert/strict'
import { ALL_FILTERS, EXPORT_FILTERS, IMPORT_FILTERS, dailyList, groupBookings, mnrMatches, stillOnPage } from '../../src/lib/rksMnr.ts'
import { pendencyCounts, pendencyRows, samePlace } from '../../src/lib/rksPendency.ts'
import { costText, repairMatches, repairsBy } from '../../src/lib/rksRepairs.ts'

const today = '2026-12-16'
const blank = { customer: 'C', shipper: 'S', line_name: 'MSC', pol: 'A', pod: 'B', cfs_name: null, etd: null, eta: null, sailed_on: null, arrived_fpod_on: null,
  cutoff_on: null, export_free_days_pol: null, container_id: null, container_no: null, size_type: null, port_in_on: null, port_out_on: null, cfs_in_on: null,
  cfs_out_on: null, empty_return_on: null, empty_pickup_on: null, stuffed_on: null, gate_in_on: null, loaded_on: null, has_eir: false, damage: null,
  clock_from: null, free_days: null, free_ends_on: null, days_left: null, over_days: null }
const row = (o) => ({ ...blank, ...o })
const rows = [
  row({ ff_id: 'i1', ref: 'IMP1', booking_type: 'Import', container_id: 'c1', container_no: 'MSCU1', size_type: '20GP', port_in_on: '2026-12-01', days_left: -2, over_days: 2, free_ends_on: '2026-12-14' }),
  row({ ff_id: 'i2', ref: 'IMP2', booking_type: 'Import', booking_containers: '3', booking_size: '20', booking_ctype: 'GP', eta: '2026-12-18' }),
  row({ ff_id: 'e1', ref: 'EXP1', booking_type: 'Export', booking_containers: '2', booking_size: "40'", booking_ctype: 'HC', etd: '2026-12-17', cutoff_on: '2026-12-17' }),
  row({ ff_id: 'e2', ref: 'EXP2', booking_type: 'Export', container_id: 'c2', container_no: 'X1', empty_pickup_on: '2026-12-01', export_free_days_pol: 7 }),
  row({ ff_id: 'e3', ref: 'EXP3', booking_type: 'Export', container_id: 'c3', container_no: 'X2', loaded_on: '2026-11-01', gate_in_on: '2026-10-30' }),
]
const all = groupBookings(rows, today)
const by = Object.fromEntries(all.map((b) => [b.ref, b]))
assert.equal(all.length, 5, 'one row per booking, with or without containers')
assert.equal(by.IMP2.noBoxes, true); assert.equal(by.IMP2.boxes.length, 0); assert.equal(by.IMP2.sizes, "3 × 20'GP")
assert.equal(by.EXP1.sizes, "2 × 40'HC"); assert.equal(by.EXP1.stageText, 'No containers added')
assert.equal(by.IMP1.noBoxes, false); assert.equal(by.IMP1.tone, 'red')
assert.equal(by.EXP2.tone, 'red', 'export POL clock over (7 free days from 1 Dec)')
// order: reds first, bookings with no containers last
assert.deepEqual(all.slice(0, 2).map((b) => b.ref).sort(), ['EXP2', 'IMP1'])
assert.ok(all.findIndex((b) => b.noBoxes) > all.findIndex((b) => b.ref === 'EXP3'))
// an export fully loaded more than a week ago leaves the page; one with no containers stays
const shown = all.filter((b) => stillOnPage(b, today)).map((b) => b.ref)
assert.ok(!shown.includes('EXP3')); assert.ok(shown.includes('EXP1')); assert.equal(shown.length, 4)
const n = (list, id, type) => all.filter((b) => stillOnPage(b, today) && (!type || b.type === type) && list.find((f) => f.id === id).test(b, today)).length
assert.equal(n(ALL_FILTERS, 'all'), 4); assert.equal(n(ALL_FILTERS, 'over'), 2); assert.equal(n(ALL_FILTERS, 'nobox'), 2)
assert.equal(n(ALL_FILTERS, 'cutoff'), 1, 'export with no containers and cut-off tomorrow')
assert.equal(n(IMPORT_FILTERS, 'nobox', 'Import'), 1); assert.equal(n(EXPORT_FILTERS, 'nobox', 'Export'), 1)
assert.equal(n(EXPORT_FILTERS, 'sailed', 'Export'), 0, 'no containers is not sailed')
const daily = dailyList(all, today)
assert.ok(daily.some((d) => d.ref === 'IMP2' && d.section === 'No containers added'))
assert.ok(daily.some((d) => d.ref === 'EXP1' && d.section === 'Export cut-off'))
// before SQL 1241 (no booking_* columns) nothing breaks
assert.equal(groupBookings([row({ ff_id: 'x', ref: 'X', booking_type: 'Import' })], today)[0].sizes, '')
console.log('mnr: all checks passed')

// 18 Dec (SQL 1292): search by booking, container, HBL or MBL number; spaces and case ignored
const hb = groupBookings([row({ ff_id: 'h', ref: 'RKSF0042', booking_type: 'Import', hbl_no: 'RKS/HBL/0042', mbl_no: 'MEDU 1234567', container_id: 'c9', container_no: 'TGHU1234567' })], today)[0]
assert.ok(mnrMatches(hb, 'rksf0042')); assert.ok(mnrMatches(hb, 'tghu123')); assert.ok(mnrMatches(hb, 'hbl/0042')); assert.ok(mnrMatches(hb, 'medu1234567'))
assert.ok(!mnrMatches(hb, 'MSCU999')); assert.ok(mnrMatches(hb, ''))
assert.ok(!mnrMatches(by.IMP2, 'medu'), 'before SQL 1292 (no HBL/MBL columns) search still works')

// 19 Dec (SQL 1612): pendency report. Port names from the booking; same POD and FPOD -> CFS columns, different -> "<FPOD> in/out"; as-on date.
const pr = [
  row({ ff_id: 'p1', ref: 'P1', booking_type: 'Import', container_id: 'pa', pod: 'Nhava Sheva', fpod: 'ICD TUMB', port_in_on: '2026-12-10' }),
  row({ ff_id: 'p1', ref: 'P1', booking_type: 'Import', container_id: 'pb', pod: 'Nhava Sheva', fpod: 'ICD TUMB', port_in_on: '2026-12-10', fpod_in_on: '2026-12-15' }),
  row({ ff_id: 'p2', ref: 'P2', booking_type: 'Import', container_id: 'pc', pod: 'Nhava Sheva', fpod: 'Jawaharlal Nehru (Nhava Sheva)' }),
  row({ ff_id: 'p3', ref: 'P3', booking_type: 'Import', container_id: 'pd', pod: 'Nhava Sheva', fpod: '', port_in_on: '2026-12-01', port_out_on: '2026-12-03' }),
  row({ ff_id: 'p4', ref: 'P4', booking_type: 'Import', pod: 'Mundra', fpod: 'ICD X' }),
  row({ ff_id: 'p5', ref: 'P5', booking_type: 'Export', container_id: 'pe', pod: 'Jebel Ali', fpod: 'Dubai' }),
]
const pend = pendencyRows(pr, '2026-12-19')
const st = Object.fromEntries(pend.map((r) => [r.containerId, r]))
assert.equal(pend.length, 4, 'imports with containers only')
assert.equal(st.pa.status, 'podonly'); assert.equal(st.pa.statusText, 'At Nhava Sheva, not yet at ICD TUMB'); assert.equal(st.pa.days, 9)
assert.equal(st.pb.status, 'atfinal')
assert.deepEqual(st.pa.dates.map((d) => d.label), ['Port in', 'Port out', 'ICD TUMB in', 'ICD TUMB out', 'Empty return'])
assert.deepEqual(st.pd.dates.map((d) => d.label), ['Port in', 'Port out', 'CFS in', 'CFS out', 'Empty return'])
assert.equal(st.pc.same, true, 'Jawaharlal Nehru (Nhava Sheva) is the same place as Nhava Sheva'); assert.equal(st.pc.status, 'arrive')
assert.equal(st.pd.status, 'out')
assert.equal(pendencyRows(pr, '2026-12-12').find((r) => r.containerId === 'pb').status, 'podonly', 'a date after the as-on date does not count')
const pc = pendencyCounts(pend)
assert.equal(pc.routes[0].route, 'Nhava Sheva → ICD TUMB'); assert.equal(pc.total.total, 4); assert.equal(pc.total.by.podonly, 1)
assert.ok(!samePlace('Nhava Sheva', 'ICD TUMB')); assert.ok(samePlace('Nhava Sheva', null)); assert.ok(samePlace('A', 'B', 'x', 'x'))
console.log('mnr pendency: all checks passed')

// 19 Dec (SQL 1613): repairs. Cost hidden for non-Admin staff; containers counted once per line/customer.
const rep = (o) => ({ id: 'r', ff_id: 'f', ref: 'R', booking_type: 'Import', customer: 'Nitco', line_name: 'MSC', pod: 'Nhava Sheva', closed: false, container_id: 'c1', container_no: 'MSCU1',
  size_type: '20GP', status: 'Repair pending', invoice_no: null, invoice_date: null, invoice_files: [], photos: [], repair_cost: null, currency: 'INR', cost_entered: false, remark: null,
  created_at: '', updated_at: '', mine: true, ...o })
assert.equal(costText(rep({ cost_entered: true, repair_cost: null })), 'Entered (Admin only)')
assert.equal(costText(rep({ cost_entered: true, repair_cost: '4500.00' })), '₹4,500')
assert.equal(costText(rep({})), 'Not entered')
const rr = [rep({ id: 'a', repair_cost: 100, cost_entered: true }), rep({ id: 'b', repair_cost: 50, cost_entered: true, status: 'Repaired' }),
  rep({ id: 'c', container_id: 'c2', line_name: 'ONE', status: 'Repaired', repair_cost: 20, currency: 'USD', cost_entered: true }), rep({ id: 'd', container_id: 'c3', customer: 'Royale' })]
const byLine = Object.fromEntries(repairsBy(rr, 'line').map((g) => [g.name, g]))
assert.equal(byLine.MSC.containers, 2); assert.equal(byLine.MSC.repairs, 3); assert.equal(byLine.MSC.pending, 2); assert.equal(byLine.MSC.total, '₹150')
assert.equal(byLine.ONE.repaired, 1); assert.equal(byLine.ONE.total, 'USD 20')
assert.equal(repairsBy(rr, 'customer').find((g) => g.name === 'Nitco').containers, 2)
assert.ok(repairMatches(rr[0], 'mscu1')); assert.ok(!repairMatches(rr[0], 'zz'))
console.log('mnr repairs: all checks passed')
