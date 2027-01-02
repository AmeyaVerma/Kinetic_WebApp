// The MD view of RKS (F19, F159 to F162): its pages, menu, bell, Home rows, booking at a glance and the facts beside a proforma. Made-up data.
import assert from 'node:assert/strict'
import { NAV_ITEMS, simpleNav } from '../../src/components/layout/nav.ts'
import { mdReportOf, simpleNote, simplePageOpen, simpleRedirect } from '../../src/lib/simplePages.ts'
import { buildReport } from '../../src/lib/companyReport.ts'
import { outstandingByCustomer } from '../../src/lib/outstandingByCustomer.ts'
import { glanceOf, hasGap, marginOf, mdName, mixOfShip, owedBesides, owedText, ratesGap, ratesMissing, soaByAgent, soaDo } from '../../src/lib/mdHome.ts'

// pages: the SOA and an agent's page open at RKS only; staff pages never
const inv = '/invoice-approvals'
for (const p of ['/soa', '/soa/a1/2026-12', '/agents/a1', '/customer-summary', '/reports', '/finance', '/freight/x']) assert.equal(simpleRedirect(p, inv, true), null, p)
for (const p of ['/soa', '/soa/a1/2026-12', '/agents/a1']) assert.equal(simpleRedirect(p, inv), '/home', `${p} stays off at Kinetic`)
// the shorter menu of 26 Dec opens Customers, and the Company report opens the rest; /everything only leads on to it (28 Dec)
for (const p of ['/customers', '/customers/c1', '/everything', '/fleet', '/fleet/balance', '/documents', '/delivery-orders', '/approvals']) assert.ok(simplePageOpen(p, inv, true) && !simplePageOpen(p, inv), p)
for (const p of ['/admin/users', '/hr', '/settings', '/master', '/enquiries', '/soap']) assert.ok(!simplePageOpen(p, inv, true), p)
assert.ok(simplePageOpen('/me', inv, true) && simplePageOpen('/me', inv, false), 'My page: the Sales and Tracker lists (30 Dec)')
assert.deepEqual(simpleNav(NAV_ITEMS).sort((a, b) => a.rank - b.rank).map((i) => i.labelFor?.rks ?? i.label), ['Home', 'Bookings', 'Profit', 'Rates', 'Customers', 'Agents', 'Money', 'Invoicing', 'MNR', 'Local charges', 'SOA', 'Company report'])
assert.deepEqual(['/reports', '/finance/bank', '/customer-summary', '/company', '/soa', '/home'].map(mdReportOf), ['/reports', '/finance', '/customer-summary', '/company', null, null])
// the bell: a container past its last day and a KYC request reach the MD at RKS; Kinetic's simple bell and the live alerts stay out
const n = (type, o = {}) => ({ type, body: null, ...o })
assert.ok(simpleNote(n('detention_started'), true) && !simpleNote(n('detention_started')) && !simpleNote(n('detention_started', { live: true }), true) && !simpleNote(n('free_days_ending'), true))
assert.ok(simpleNote(n('approval_waiting', { title: 'KYC approval for Sample' }), true) && !simpleNote(n('approval_waiting', { title: 'KYC approval for Sample' })) && !simpleNote(n('approval_waiting', { title: 'Approval waiting' }), true))
assert.deepEqual(['Capt. Rohit Khurana', 'Seema Khurana', 'Someone Else', null].map(mdName), ['Capt. sir', "Seema ma'am", 'Someone', ''])

// buy, sell, terms
const R = (t, buy, sell, cur = 'USD') => ({ t, cur, buy, sell, line: null })
assert.deepEqual(ratesGap({ rates: [], mbl_t: null }), { buy: true, sell: true, terms: true })
assert.deepEqual(ratesGap({ rates: [R('20GP', 800, 900), R('40HC', 1200, null)], mbl_t: 'Collect' }), { buy: false, sell: true, terms: false }, 'every container type needs its own')
assert.ok(!hasGap(ratesGap({ rates: [R('20GP', 800, 900)], mbl_t: 'PREPAID' })) && ratesGap({ rates: [R('20GP', 0, 900)], mbl_t: 'Collect' }).buy && ratesGap({ rates: [], mbl_t: 'as agreed' }).terms)

const today = '2026-12-25'
const box = (o = {}) => ({ s: '20GP', dis: null, out: null, cin: null, fin: null, fout: null, drop: null, sail: null, ...o })
const bk = (id, o) => ({ id, ref: `S-${id}`, type: 'Import', customer: 'Sample Tiles', shipper: null, consignee: null, line: 'Sample Line', line_no: 'L1', pol: 'Mersin', pod: 'Nhava Sheva', fpod: null, inland: false, cfs: 'Sample CFS', cha: null, vessel: null, hbl: null, mbl: null,
  etd: null, eta: null, fpod_eta: null, n: 2, size: '20', hold: false, closed: false, closed_on: null, created: '2026-11-01', do_valid: null, actual: null, t: {}, boxes: [], mbl_t: null, rates: [], ...o })
const data = {
  bookings: [
    bk('a', { etd: '2026-12-01', eta: '2026-12-20', mbl_t: 'Collect', rates: [R('20GP', 800, 900)], boxes: [box({ dis: '2026-12-20' }), box({ dis: '2026-12-20', drop: '2026-12-24' })], t: { imp_do_release_cha: '2026-12-22' } }),
    bk('b', { etd: '2026-12-28', eta: '2027-01-20' }), bk('c', { etd: '2026-12-26', eta: '2027-01-15', mbl_t: 'Collect' }), bk('d', { etd: '2026-12-10', eta: '2026-12-30' }), bk('e', { etd: '2026-11-01', eta: '2026-12-10' }), bk('f', { etd: '2026-11-01', eta: '2026-12-19' }),
    bk('g', { etd: '2026-12-26', hold: true }), bk('h', { etd: '2026-10-01', eta: '2026-11-01', closed: true })],
  invoices: [{ id: 'i1', ff: 'a', no: 'PF1', kind: 'Proforma', party: 'Sample Tiles', date: '2026-12-10', due: '2026-12-20', cur: 'INR', total: 1000, inr: 1000, got: 0, got_on: null, paid: false, status: 'Draft', zoho: false, zbal: null, zst: null, bank: false, buys: 0 },
    { id: 'i2', ff: 'a', no: 'T1', kind: 'Tax Invoice', party: 'Sample Tiles', date: '2026-12-10', due: '2026-12-20', cur: 'INR', total: 500, inr: 500, got: 500, got_on: '2026-12-11', paid: true, status: 'Paid', zoho: true, zbal: 0, zst: 'paid', bank: true, buys: 1 }],
  zinv: [], zbills: [], bkbills: [], fx: 90, buys: [{ id: 'd1', ff: 'a', kind: 'freight', vendor: 'Sample Line', no: 'B1', file: 'b.pdf', at: '2026-12-10', sales: 1, bill: null, paid: false, zb: null, rd: null }],
}
const r = buildReport(data, today), ship = (id) => r.ships.find((s) => s.id === id)
assert.deepEqual(ratesMissing(r).map((x) => x.ship.id), ['c', 'b', 'd', 'f', 'e'], 'next to sail, next to arrive, then the latest arrived; none complete, on hold or closed')
assert.equal(mixOfShip(ship('a')), '2X20'); assert.equal(mixOfShip(ship('b')), '2X20', 'no container row yet: the booked count and size')

// at a glance: what is still to pay per invoice, the empties, and the first last day among those still out
const free = [{ ffId: 'a', returned: null, discharged: '2026-12-20', ends: '2026-12-29' }, { ffId: 'a', returned: '2026-12-24', discharged: '2026-12-20', ends: '2026-12-26' }, { ffId: 'b', returned: null, discharged: '2026-12-01', ends: '2026-12-02' }]
const g = glanceOf(r, ship('a'), free)
assert.deepEqual(g.sales.map((i) => [i.no, i.owed, i.late]), [['PF1', 1000, 5], ['T1', 0, 0]]); assert.deepEqual(g.buys.map((b) => [b.id, b.inr]), [['d1', null]])
assert.deepEqual([g.back, g.out, g.lastDay], [1, 1, '2026-12-29']); assert.deepEqual(g.margin, [{ currency: 'USD', amount: 200 }])

// margin: sell less buy per type; unknown rather than wrong
assert.equal(marginOf({ rates: [R('20GP', 800, null)], n: 1, boxes: [box()] }), null); assert.equal(marginOf({ rates: [], n: 1, boxes: [box()] }), null)
assert.deepEqual(marginOf({ rates: [R('20GP', 800, 900), R('40HC', 1000, 1300)], n: 3, boxes: [box(), box(), box({ s: '40HC' })] }), [{ currency: 'USD', amount: 500 }])
assert.equal(marginOf({ rates: [R('20GP', 800, 900), R('40HC', 1000, 1300)], n: 3, boxes: [box()] }), null, 'containers not entered yet: which type they are is not known')
assert.deepEqual(marginOf({ rates: [R("20GP'", 800, 900)], n: 4, boxes: [] }), [{ currency: 'USD', amount: 400 }], 'one type: the booked count')
assert.deepEqual(marginOf({ rates: [R('20GP', 900, 800)], n: 1, boxes: [box()] }), [{ currency: 'USD', amount: -100 }], 'a loss shows as a loss')

// what else the customer owes: never the proforma itself, currencies apart
const o = (id, party, bal, currency = 'INR') => ({ invoice_id: id, invoice_ref: id, doc: 'Proforma', invoice_date: today, due_date: null, party_id: party, party_name: party, currency, total: bal, balance: bal, days_past_due: 0, booking_ref: null })
const out = outstandingByCustomer([o('p1', 'A', 245131), o('p2', 'A', 410000), o('p3', 'A', 50, 'USD'), o('p4', 'B', 7538)])
assert.deepEqual(owedBesides(out, 'p1'), [{ currency: 'INR', amount: 410000 }, { currency: 'USD', amount: 50 }]); assert.equal(owedText(owedBesides(out, 'p1')), '₹4,10,000 and USD 50')
assert.deepEqual(owedBesides(out, 'p4'), []); assert.equal(owedBesides(out, 'none'), null, 'not in the report: not known, never "nothing owed"')

// a proforma that waits for approval is not owed itself (kr/066): its customer's other invoices still show, and "nothing else" only when that is known
const ask = (id, party) => ({ ...o(id, party, 9000), pay_status: 'Pending approval' }), wait = outstandingByCustomer([o('p5', 'A', 410000), ask('w1', 'A'), ask('w2', 'C')])
assert.deepEqual(owedBesides(wait, 'w1'), [{ currency: 'INR', amount: 410000 }]); assert.deepEqual(owedBesides(wait, 'w2'), []); assert.equal(owedBesides(wait, 'none'), null)
assert.deepEqual([wait.count, wait.totals[0].due], [1, 410000], 'and it is not in the totals')

// SOA to settle: one row per agent, the oldest month first, and one next thing
const L = (agent, month, step, x = {}) => ({ agent_id: agent, agent, month, step, bookings: 2, rebate: 100, credits: 0, to_invoice: 100, net: 100, no_terms: 0, no_buy: 0, to_fix: 0, invoiced: false, ...x })
assert.deepEqual([L('a', 'm', 'Draft', { to_fix: 1 }), L('a', 'm', 'Not started'), L('a', 'm', 'Approved'), L('a', 'm', 'Approved', { to_invoice: 0 }), L('a', 'm', 'Approved', { invoiced: true }), L('a', 'm', 'Sent'), L('a', 'm', 'Sent', { invoiced: true })].map(soaDo), ['fix', 'approve', 'debit', 'send', 'send', 'debit', 'settle'])
const ag = soaByAgent([L('B', '2026-12-01', 'Draft'), L('A', '2026-12-01', 'Draft'), L('B', '2026-10-01', 'Sent')])
assert.deepEqual(ag.map((x) => [x.name, x.first.month, x.months.length, x.bookings]), [['B', '2026-10-01', 2, 4], ['A', '2026-12-01', 1, 2]])
console.log('MD view: all tests passed')
