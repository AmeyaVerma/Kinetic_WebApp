// Simple view (SQL 2650): MNR TEU totals, the bookings search and the menu order.
import assert from 'node:assert/strict'
import { portTeu } from '../../src/lib/portTeu.ts'
import { NAV_ITEMS, rowActive, simpleInvoicingPath, simpleNav } from '../../src/components/layout/nav.ts'
import { simpleTodo } from '../../src/lib/simpleTodo.ts'
import { simpleNote, simplePageOpen, simpleRedirect } from '../../src/lib/simplePages.ts'
import { NO_FILTERS, bookingDate, countFilters, filterBookings, filterOptions, findsBooking, monthName, monthsOf, sortBookings, teuByCustomer } from '../../src/lib/simpleBookings.ts'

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
// the menu: Inbox out, Invoicing in, SOA on the main row, nothing added that was not there
const plain = NAV_ITEMS.filter((i) => i.path !== '/invoice-approvals')
const row = (items) => simpleNav(items).filter((i) => i.rank !== undefined).sort((a, z) => a.rank - z.rank).map((i) => `${i.label} ${i.path}`)
// (26 Dec, "What each person opens": Customers joins, Company report closes the row; 31 Dec: no Rates beside Bookings; January change 6: Profit)
assert.deepEqual(row(plain).map((x) => x.split(' ').pop()), ['/home', '/freight', '/profit', '/rates', '/customers', '/agents', '/money', '/accounts', '/mnr-tracking', '/local-charges', '/soa', '/company'])
assert.ok(!row(plain).some((x) => x.includes('view=rates')), 'Rates is its own page (January change 7), not a view of Bookings')
for (const [p, q, on] of [['/freight', '?view=rates', '/freight'], ['/freight', '', '/freight'], ['/freight/x', '?tab=a', '/freight'], ['/soa/a/2026-12', '', '/soa'], ['/hr', '', null]]) assert.equal(rowActive(row(plain).map((x) => x.split(' ').pop()), p, q), on, p + q)
assert.ok(!simpleNav(plain.filter((i) => i.path !== '/freight')).some((i) => i.path.startsWith('/freight')), 'no bookings item for whoever may not open them')
const withPage = [...plain, { ...plain.find((i) => i.path === '/accounts'), label: 'Invoice approvals', path: '/invoice-approvals' }]
assert.ok(row(withPage).includes('Invoicing /invoice-approvals')); assert.equal(simpleInvoicingPath(withPage), '/invoice-approvals'); assert.equal(simpleInvoicingPath(plain), '/accounts')
// mockup 1 (25 Dec): Finance, Reports and Customer summary sit inside Company report, so nothing stands beside the main row
assert.deepEqual(simpleNav(withPage).filter((i) => i.rank === undefined).map((i) => i.path).sort(), [])
assert.ok(!simpleNav(withPage).some((i) => i.path === '/accounts'))
for (const [from, to] of [['/enquiries', '/home'], ['/soa/x/2026-11', '/home'], ['/master/parties', '/home'], ['/hr', '/home'], ['/admin/users', '/home'], ['/some-new-page', '/home'],
  ['/accounts', '/invoice-approvals'], ['/finance/no-dues', '/finance'], ['/finance/zoho-bookings', '/finance'], ['/freight/quotations', '/freight']]) assert.equal(simpleRedirect(from, '/invoice-approvals'), to, from)
for (const p of ['/home', '/freight', '/freight/RKS-1', '/mnr-tracking', '/detention', '/reports', '/finance', '/finance/receivables', '/finance/reports/creditors', '/my-settings', '/invoice-approvals', '/help/x']) assert.equal(simpleRedirect(p, '/invoice-approvals'), null, p)
assert.equal(simpleRedirect('/accounts', '/accounts'), null); assert.ok(!simplePageOpen('/homework', '/accounts'))
assert.ok(simpleNote({ type: 'invoice_approval', body: null }) && simpleNote({ type: 'mention', body: null }) && simpleNote({ type: 'approval_waiting', body: 'Credit Note CN-1' }))
// a proforma he had approved was rejected by somebody else (SQL 4042); his other decisions stay out
assert.ok(simpleNote({ type: 'request_decided', title: 'Proforma TEST-1 you approved was rejected by Asha Rao', body: null }) && !simpleNote({ type: 'request_decided', title: 'Proforma TEST-1 was rejected by Checker 1', body: null }))
for (const t of ['cutoff_near', 'zoho_failed', 'document_missing', 'approval_waiting', 'page_error']) assert.ok(!simpleNote({ type: t, body: 'x' }), t)
// TEUs per customer: overall or one month, open and closed alike, cancelled left out, same customer under one key, months add up to overall
const tr = (o) => ({ customer: 'A', customerKey: 'a', teu: 2, unsized: 0, cancelled: false, month: '2026-11', ...o })
const tl = [tr(), tr({ customer: 'A ', teu: 1, month: '2026-12' }), tr({ customer: 'B', customerKey: 'b', teu: 5, month: '2026-12' }), tr({ teu: 9, cancelled: true }), tr({ customer: 'C', customerKey: 'c', teu: 0, unsized: 1 })]
const teuList = (m) => teuByCustomer(tl, m).customers.map((c) => [c.name, c.teu, c.bookings])
assert.deepEqual(teuList(''), [['B', 5, 1], ['A', 3, 2], ['C', 0, 1]]); assert.deepEqual(teuList('2026-12'), [['B', 5, 1], ['A ', 1, 1]]); assert.deepEqual(teuList('2026-11'), [['A', 2, 1], ['C', 0, 1]])
assert.deepEqual(monthsOf(tl), ['2026-12', '2026-11']); assert.equal(monthsOf(tl).reduce((n, m) => n + teuByCustomer(tl, m).teu, 0), teuByCustomer(tl).teu)
assert.equal(teuByCustomer(tl).unsized, 1); assert.equal(teuByCustomer(tl, '2026-12').unsized, 0); assert.equal(monthName('2026-12'), 'Dec 2026'); assert.equal(monthName('x'), 'x')
assert.deepEqual(row(plain.filter((i) => i.path !== '/soa')).length, 11, 'an item the person may not open is never added')
// Home: only invoices, and the freight row says how many are overdue
assert.deepEqual(simpleTodo(0, []), [])
assert.deepEqual(simpleTodo(2, []).map((r) => [r.key, r.count, r.to]), [['invapproval', 2, '/invoice-approvals']])
const fr = simpleTodo(1, [{ late: 4 }, { late: 0 }, { late: 1 }])
assert.deepEqual(fr.map((r) => [r.key, r.count, r.tone]), [['invapproval', 1, 'accent'], ['freightdue', 3, 'danger']])
assert.equal(fr[1].sub, 'Due 15 days before ETA at POD · 2 overdue · 1 due today'); assert.equal(simpleTodo(0, [{ late: 0 }])[0].tone, 'warn')
// filters: together, several choices each, counts follow the other filters, a ticked choice stays listed
const fb = (o) => ({ type: 'Import', partyId: null, partyName: '', customer: 'A Co', customerKey: 'a co', shipper: 'S One', pol: 'Izmir', pod: 'Nhava Sheva', eta: null, ...o })
const fl = [fb({ eta: '2026-12-30' }), fb({ shipper: 's  one', pol: 'Mersin', eta: '2026-12-20' }), fb({ type: 'Export', customer: 'B Co', customerKey: 'b co', partyId: 'p1', partyName: 'B Company', shipper: 'S Two' })]
const F = (o) => ({ ...NO_FILTERS, ...o })
assert.equal(filterBookings(fl, NO_FILTERS).length, 3); assert.equal(filterBookings(fl, F({ type: 'Import', shipper: ['s one'] })).length, 2)
assert.equal(filterBookings(fl, F({ shipper: ['s one'], pol: ['mersin', 'izmir'] })).length, 2); assert.equal(filterBookings(fl, F({ party: ['id:p1'], type: 'Import' })).length, 0)
assert.deepEqual(filterOptions(fl, NO_FILTERS).party.map((o) => [o.value, o.label, o.n]), [['a co', 'A Co', 2], ['id:p1', 'B Company', 1]])
assert.deepEqual(filterOptions(fl, F({ type: 'Import', shipper: ['s two'] })).shipper.map((o) => [o.label, o.n]), [['S One', 2], ['S Two', 0]])
assert.equal(countFilters(F({ type: 'Export', pol: ['x', 'y'] })), 3)
assert.deepEqual(sortBookings(fl, 'eta', '2026-12-19').map((b) => b.eta), ['2026-12-20', '2026-12-30', null]); assert.equal(sortBookings(fl, 'oldest')[0], fl[2]); assert.equal(sortBookings(fl, 'newest'), fl)
console.log('simple view: all tests passed')
