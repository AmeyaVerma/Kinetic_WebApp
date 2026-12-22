// Simple view (SQL 2650): MNR TEU totals, the bookings search and the menu order.
import assert from 'node:assert/strict'
import { portTeu } from '../../src/lib/portTeu.ts'
import { NAV_ITEMS, simpleInvoicingPath, simpleNav } from '../../src/components/layout/nav.ts'
import { bookingDate, findsBooking } from '../../src/lib/simpleBookings.ts'

const today = '2026-12-22'
const box = (o) => ({ booking_type: 'Import', pod: 'Nhava Sheva', fpod: '', pod_port_id: null, fpod_port_id: null, booking_containers: null, booking_size: null, booking_ctype: null,
  container_id: null, size_type: null, port_in_on: null, port_out_on: null, cfs_out_on: null, empty_return_on: null, fpod_in_on: null, fpod_out_on: null, ref: o.ff_id, ...o })
const t = portTeu([
  // ends at the port: one 20 ft in port, one 40 ft yet to arrive, two more 40 ft booked and not added
  box({ ff_id: 'a', container_id: 'a1', size_type: "20'GP", port_in_on: '2026-12-20', booking_containers: '4', booking_size: '40', booking_ctype: 'HC' }),
  box({ ff_id: 'a', container_id: 'a2', size_type: "40'HC", booking_containers: '4', booking_size: '40', booking_ctype: 'HC' }),
  // the FPOD is the port under its other name: still Nhava Sheva
  box({ ff_id: 'b', fpod: 'Jawaharlal Nehru (Nhava Sheva)', container_id: 'b1', size_type: '45G1', empty_return_on: '2026-12-21' }),
  // on to an ICD: at port, at the ICD, and one with no size anywhere
  box({ ff_id: 'c', fpod: 'ICD Tumb', container_id: 'c1', size_type: "40'HC", port_in_on: '2026-12-18' }),
  box({ ff_id: 'c', fpod: 'ICD Tumb', container_id: 'c2', size_type: "20'GP", port_in_on: '2026-12-10', fpod_in_on: '2026-12-15' }),
  box({ ff_id: 'c', fpod: 'ICD Tumb', container_id: 'c3' }),
  box({ ff_id: 'd', pod: 'Mundra', container_id: 'd1', size_type: "20'GP" }),
  box({ ff_id: 'e', booking_type: 'Export', container_id: 'e1', size_type: "40'HC" }),
], today)
assert.equal(t.nhava.teu, 9); assert.equal(t.nhava.containers, 5); assert.deepEqual([t.nhava.n20, t.nhava.n40], [1, 4])
assert.deepEqual(t.nhava.by, { notadded: 4, arrive: 2, podonly: 0, atfinal: 1, out: 0, back: 2 })
assert.equal(t.icd.teu, 3); assert.equal(t.icd.unsized, 1, 'no size anywhere is reported, never guessed')
assert.deepEqual([t.icd.by.podonly, t.icd.by.atfinal], [2, 1]); assert.deepEqual(t.icd.places, [{ name: 'ICD Tumb', teu: 3 }])
assert.equal(t.other.teu, 1, 'exports are not counted')
for (const g of Object.values(t)) assert.equal(Object.values(g.by).reduce((a, b) => a + b, 0), g.teu, 'the stages add up to the total')
assert.equal(portTeu([], today).icd.teu, 0)

const b = { ref: 'RKS/IMP/0412', containerNos: ['TGHU1234567'], hbl: 'HBL9', mbl: 'MBL-77 1', lineBookingNo: '', theirRef: '', customer: 'Sample Foods', partyName: '', shipper: 'Anadolu Gida', consignee: '', line: 'Maersk', agent: 'Demo', pol: 'Istanbul', pod: 'Nhava Sheva', fpod: '', vessel: '', voyage: '' }
for (const q of ['', '  ', '0412', 'rks imp 0412', 'tghu 123456 7', 'mbl771', 'maersk istanbul', 'ISTANBUL sample', 'nhava-sheva']) assert.ok(findsBooking(b, q), q)
for (const q of ['0413', 'maersk izmir']) assert.ok(!findsBooking(b, q), q)
assert.equal(bookingDate('2026-12-01', '2026-12-03T00:00:00Z'), '2026-12-01'); assert.equal(bookingDate(null, '2026-12-03'), '2026-12-03')
// the menu: Inbox out, Invoicing in, Reports on the main row, nothing added that was not there
const plain = NAV_ITEMS.filter((i) => i.path !== '/invoice-approvals')
const row = (items) => simpleNav(items).filter((i) => i.rank !== undefined).sort((a, z) => a.rank - z.rank).map((i) => `${i.label} ${i.path}`)
assert.deepEqual(row(plain).map((x) => x.split(' ').pop()), ['/home', '/freight', '/mnr-tracking', '/accounts', '/reports'])
const withPage = [...plain, { ...plain.find((i) => i.path === '/accounts'), label: 'Invoice approvals', path: '/invoice-approvals' }]
assert.ok(row(withPage).includes('Invoicing /invoice-approvals')); assert.equal(simpleInvoicingPath(withPage), '/invoice-approvals'); assert.equal(simpleInvoicingPath(plain), '/accounts')
assert.equal(simpleNav(withPage).find((i) => i.path === '/accounts').label, 'All invoices')
for (const l of [plain, withPage]) { assert.ok(!simpleNav(l).some((i) => i.path === '/inbox')); assert.equal(simpleNav(l).length, l.length - 1) }
assert.deepEqual(row(plain.filter((i) => i.path !== '/reports')).length, 4, 'an item the person may not open is never added')
console.log('simple view: all tests passed')
