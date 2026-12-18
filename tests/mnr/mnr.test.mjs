// MNR page (SQL 1241): bookings with no container rows still show, and the All tab keeps imports and exports together.
import assert from 'node:assert/strict'
import { ALL_FILTERS, EXPORT_FILTERS, IMPORT_FILTERS, dailyList, groupBookings, mnrMatches, stillOnPage } from '../../src/lib/rksMnr.ts'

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
