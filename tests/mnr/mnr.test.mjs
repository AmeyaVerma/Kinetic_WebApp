// MNR page (SQL 1241): bookings with no container rows still show, and the All tab keeps imports and exports together.
import assert from 'node:assert/strict'
import { ALL_FILTERS, EXPORT_FILTERS, IMPORT_FILTERS, dailyList, groupBookings, mnrMatches, notYetText, stillOnPage } from '../../src/lib/rksMnr.ts'
import { pendencyCounts, pendencyRows, samePlace } from '../../src/lib/rksPendency.ts'
import { groupRepairs, inRange, openDays, repairMatches, shownStatus, statusCounts, totalsText } from '../../src/lib/rksRepairs.ts'

const today = '2026-12-16'
const blank = { customer: 'C', shipper: 'S', line_name: 'MSC', pol: 'A', pod: 'B', cfs_name: null, etd: null, eta: null, sailed_on: null, arrived_fpod_on: null,
  cutoff_on: null, export_free_days_pol: null, container_id: null, container_no: null, size_type: null, port_in_on: null, port_out_on: null, cfs_in_on: null,
  cfs_out_on: null, empty_return_on: null, empty_pickup_on: null, stuffed_on: null, gate_in_on: null, loaded_on: null, has_eir: false, damage: null,
  clock_from: null, free_days: null, free_ends_on: null, days_left: null, over_days: null }
const row = (o) => ({ ...blank, ...o })
const rows = [
  row({ ff_id: 'i1', ref: 'IMP1', booking_type: 'Import', container_id: 'c1', container_no: 'MSCU1', size_type: '20GP', port_in_on: '2026-12-01', days_left: -2, over_days: 2, free_ends_on: '2026-12-14' }),
  row({ ff_id: 'i2', ref: 'IMP2', booking_type: 'Import', booking_containers: '3', booking_size: '20', booking_ctype: 'GP', etd: '2026-12-02', eta: '2026-12-18' }),
  row({ ff_id: 'e1', ref: 'EXP1', booking_type: 'Export', booking_containers: '2', booking_size: "40'", booking_ctype: 'HC', etd: '2026-12-17', cutoff_on: '2026-12-17' }),
  row({ ff_id: 'e2', ref: 'EXP2', booking_type: 'Export', container_id: 'c2', container_no: 'X1', empty_pickup_on: '2026-12-01', export_free_days_pol: 7 }),
  row({ ff_id: 'e3', ref: 'EXP3', booking_type: 'Export', container_id: 'c3', container_no: 'X2', loaded_on: '2026-11-01', gate_in_on: '2026-10-30' }),
  row({ ff_id: 'i3', ref: 'IMP3', booking_type: 'Import', etd: '2026-12-22', eta: '2027-01-10' }),
  row({ ff_id: 'i4', ref: 'IMP4', booking_type: 'Import', etd: '2026-12-21', eta: '2027-01-10' }),
]
const all = groupBookings(rows, today)
const by = Object.fromEntries(all.map((b) => [b.ref, b]))
assert.equal(all.length, 7, 'one row per booking, with or without containers')
assert.equal(by.IMP2.noBoxes, true); assert.equal(by.IMP2.boxes.length, 0); assert.equal(by.IMP2.sizes, "3 × 20'GP")
assert.equal(by.EXP1.sizes, "2 × 40'HC"); assert.equal(by.EXP1.stageText, 'No containers added')
assert.equal(by.IMP1.noBoxes, false); assert.equal(by.IMP1.tone, 'red')
assert.equal(by.EXP2.tone, 'red', 'export POL clock over (7 free days from 1 Dec)')
// order: reds first, bookings with no containers last
assert.deepEqual(all.slice(0, 2).map((b) => b.ref).sort(), ['EXP2', 'IMP1'])
assert.ok(all.findIndex((b) => b.noBoxes) > all.findIndex((b) => b.ref === 'EXP3'))
// Siddharth, 23 Dec: from 5 days before sailing (IMP4) until the booking is closed (EXP3 stays), not before (IMP3); moving boxes show without an ETD
const shown = all.filter((b) => stillOnPage(b, today)).map((b) => b.ref)
assert.deepEqual([...shown].sort(), ['EXP1', 'EXP2', 'EXP3', 'IMP1', 'IMP2', 'IMP4'])
assert.equal(notYetText(all, today), '1 sails in more than 5 days')
assert.equal(notYetText(groupBookings([row({ ff_id: 'n', ref: 'N', booking_type: 'Export' })], today), today), '1 has no sailing date yet')
const n = (list, id, type) => all.filter((b) => stillOnPage(b, today) && (!type || b.type === type) && list.find((f) => f.id === id).test(b, today)).length
assert.equal(n(ALL_FILTERS, 'all'), 6); assert.equal(n(ALL_FILTERS, 'over'), 2); assert.equal(n(ALL_FILTERS, 'nobox'), 3)
assert.equal(n(ALL_FILTERS, 'cutoff'), 1, 'export with no containers and cut-off tomorrow')
assert.equal(n(IMPORT_FILTERS, 'nobox', 'Import'), 2); assert.equal(n(EXPORT_FILTERS, 'nobox', 'Export'), 1)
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

// both port ids decide when both are there (live: Nhava Sheva and ICD TUMB have different ids)
assert.ok(!samePlace('Nhava Sheva', 'Nhava Sheva ICD', 'x', 'y'), 'different port ids are different places even when the names overlap')
assert.ok(samePlace('Nhava Sheva', 'Jawaharlal Nehru (Nhava Sheva)', 'x', 'x'))
console.log('mnr pendency ports: all checks passed')

// 19 Dec (SQL 1613): repairs. Status report counts, days open, per line / per customer with money kept per currency.
const rb = { repair_id: 'r', ff_id: 'f1', ref: 'RKSF1', booking_type: 'Import', closed: false, customer: 'Cust A', line_name: 'MSC', pod: 'Nhava Sheva', fpod: 'ICD TUMB',
  container_id: 'c1', container_no: 'MSCU1234565', size_type: '20GP', empty_return_on: '2026-12-01', damage: true, depot_remark: null, return_photos: 2,
  status: 'estimate', charge_to: 'customer', damage_cost: '12500.50', currency: 'INR', invoice_no: null, invoice_date: null, invoice_file: null,
  photos: [], repaired_on: null, note: null, created_at: '2026-12-02T10:00:00Z', updated_at: null }
const rr = (o) => ({ ...rb, ...o })
const reps = [
  rr({}),
  rr({ container_id: 'c2', container_no: 'MSCU7654321', status: 'settled', charge_to: 'company', damage_cost: 3000, invoice_no: 'INV-1', invoice_date: '2026-12-10' }),
  rr({ repair_id: null, container_id: 'c3', ff_id: 'f2', ref: 'RKSF2', customer: 'Cust B', line_name: 'ONE', status: null, charge_to: null, damage_cost: null, empty_return_on: null, created_at: null }),
  rr({ container_id: 'c4', ff_id: 'f3', ref: 'RKSF3', customer: 'Cust B', line_name: 'MSC', status: 'invoiced', charge_to: null, damage_cost: 200, currency: 'USD', closed: true }),
]
assert.equal(shownStatus(reps[2]), 'none')
const sc = statusCounts(reps)
assert.equal(sc.none, 1); assert.equal(sc.estimate, 1); assert.equal(sc.settled, 1); assert.equal(sc.invoiced, 1)
assert.equal(openDays(reps[0], '2026-12-19'), 18); assert.equal(openDays(reps[1], '2026-12-19'), null, 'settled: no days open'); assert.equal(openDays(reps[2], '2026-12-19'), null)
const byLine = groupRepairs(reps, 'line')
assert.equal(byLine.groups[0].name, 'MSC'); assert.equal(byLine.groups[0].containers, 3); assert.equal(byLine.groups[0].bookings, 2)
assert.deepEqual(byLine.groups[0].total, { INR: 15500.5, USD: 200 }, 'never added across currencies')
assert.deepEqual(byLine.groups[0].customerTotal, { INR: 12500.5 }); assert.deepEqual(byLine.groups[0].companyTotal, { INR: 3000 })
assert.deepEqual(byLine.groups[0].openTotal, { INR: 12500.5, USD: 200 })
assert.equal(byLine.groups[0].open, 2); assert.equal(byLine.groups[0].settled, 1); assert.equal(byLine.groups[0].invoiced, 1)
assert.equal(byLine.all.containers, 4); assert.equal(byLine.all.bookings, 3)
const byCust = groupRepairs(reps, 'customer')
assert.deepEqual(byCust.groups.map((g) => g.name), ['Cust A', 'Cust B'])
assert.equal(groupRepairs([rr({ line_name: '  ' })], 'line').groups[0].name, 'Not set')
assert.equal(totalsText({ USD: 200, INR: 100 }, (n, c) => `${c} ${n}`), 'INR 100 · USD 200'); assert.equal(totalsText({}, String), '–')
assert.ok(repairMatches(reps[1], 'inv-1')); assert.ok(repairMatches(reps[0], 'mscu 1234')); assert.ok(!repairMatches(reps[0], 'zzz'))
assert.ok(inRange('2026-12-05', '2026-12-01', '2026-12-10')); assert.ok(!inRange(null, '2026-12-01', '')); assert.ok(inRange(null, '', ''))
console.log('mnr repairs: all checks passed')
