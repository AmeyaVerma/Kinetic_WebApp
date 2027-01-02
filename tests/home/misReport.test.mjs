import assert from 'node:assert/strict'
import { buildReport } from '../../src/lib/companyReport'
import { stepsOf } from '../../src/components/reports/mis/MisCharts'
import { beforePay, closedWord, payNote, versus, ageing, change, headOf, ledger, lookAt, misOf, noBill } from '../../src/lib/misReport'
let n = 0; const ok = (t) => { n++; console.log('  ok', t) }
const T = '2026-12-24'
const bk = (o) => ({ id: 'a', ref: 'RKSF1', type: 'Import', customer: 'Acme', shipper: null, consignee: null, line: 'MSC', line_no: '1', pol: 'Shanghai', pod: 'Nhava Sheva', fpod: null, inland: false, cfs: 'X', cha: null, vessel: 'V 1', hbl: null, mbl: null, etd: '2026-11-20', eta: '2026-12-10', fpod_eta: null, n: 2, size: '40', hold: false, closed: false, closed_on: null, created: '2026-12-07', do_valid: null, actual: null, t: {}, boxes: [], ...o })
const inv = (o) => ({ id: 'i', ff: 'a', no: 'T-1', kind: 'Tax Invoice', party: 'Acme', date: '2026-12-05', due: '2026-12-12', cur: 'INR', total: 118, inr: 118, net: 100, got: 0, got_on: null, paid: false, status: 'Approved', zoho: true, zbal: null, zst: null, bank: false, buys: 0, ...o })
const doc = (o) => ({ id: 'z', k: 'invoice', no: 'T-1', party: 'Acme', date: '2026-12-05', due: null, ff: null, net: 100, inr: 118, bal: 0, ...o })
const rep = (o) => buildReport({ bookings: [bk({})], invoices: [], zinv: [], zbills: [], buys: [], bkbills: [], fx: 90, ...o }, T)
const mis = (o) => ({ booked: {}, zdocs: [], credits: [], receipts: [], ...o })

{ // the same invoice in the ERP and in Zoho counts once; one only in Zoho counts; sister companies and drafts do not; a credit note comes off
  const r = rep({ invoices: [inv({}), inv({ id: 'p', no: 'P-1', kind: 'Proforma' }), inv({ id: 'd', no: 'T-9', status: 'Draft' })] })
  const l = ledger(r, mis({ zdocs: [doc({}), doc({ id: 'z2', no: 'T-2', net: 50 }), doc({ id: 'z3', no: 'T-3', party: 'FEDREX TERMINALS', net: 900 })], credits: [{ id: 'c', no: 'CN', party: 'Acme', date: '2026-12-06', net: 20 }] }))
  assert.equal(l.sales.reduce((a, x) => a + x.net, 0), 130); ok('sales: once each, Zoho-only in, sister, proforma and draft out, credit note off')
}
{ // an invoice from the old ERP is a sale of its month, but never money to receive
  const r = rep({ invoices: [inv({ old: true, status: 'Draft' })] }), m = misOf(r, mis({})).month('2026-12')
  assert.equal(m.sales, 100); assert.equal(m.oldN, 1); assert.equal(r.receivable.length, 0); ok('old ERP invoice: billed, not owed')
}
{ // purchases: a bill in Zoho and the uploaded line invoice it belongs to count once; an upload with no bill counts itself
  const r = rep({ buys: [{ id: 'b1', ff: 'a', kind: 'local', vendor: 'MSC', no: 'B-1', file: null, at: '2026-12-03', sales: 1, bill: 'z', paid: false, zb: { id: 'z', no: 'B-1', status: 'open', inr: 10 }, rd: { id: 'b1', no: 'B-1', status: 'uploaded', inr: 10, net: 9 } },
    { id: 'b2', ff: 'a', kind: 'local', vendor: 'MSC', no: 'B-2', file: null, at: '2026-12-03', sales: 1, bill: null, paid: false, zb: null, rd: { id: 'b2', no: 'B-2', status: 'uploaded', inr: 24, net: 20, date: '2026-11-30' } }] })
  const x = misOf(r, mis({ zdocs: [doc({ k: 'bill', no: 'B-1', party: 'MSC', net: 9 })] }))
  assert.equal(x.month('2026-12').buys, 9); assert.equal(x.month('2026-11').buys, 20); ok('purchases: once each, by the date on the bill')
  assert.equal(x.month('2026-12').margin, null); ok('no booking closed in the month: no profit claimed')
}
{ // new bookings go by the request date, else the day added
  const x = misOf(rep({}), mis({ booked: { a: '2026-11-02' } }))
  assert.equal(x.month('2026-11').booked.length, 1); assert.equal(x.month('2026-12').booked.length, 0); assert.equal(x.month('2026-11').teu, 4); ok('booking month by request date, TEU')
}
{ const x = misOf(rep({ bookings: [bk({ t: { imp_discharged: '2026-12-10', imp_do_release_cha: '2026-12-14' }, boxes: [{ s: '40', dis: '2026-12-10', out: null, cin: null, fin: null, fout: null, drop: '2026-12-20', sail: '2026-11-20' }, { s: '40', dis: '2026-12-10', out: null, cin: null, fin: null, fout: null, drop: null, sail: null }] })] }), mis({ receipts: [{ on: '2026-12-02', inr: 70, tds: 5, party: 'Acme', no: 'x' }, { on: '2026-12-02', inr: 99, tds: 0, party: 'Kinetic Line', no: 'y' }] }))
  const m = x.month('2026-12'); assert.deepEqual([m.arrived.length, m.empties, m.doOut.length, m.received, m.tds], [1, 1, 1, 70, 5]); ok('arrived, empties, DO, received without sister companies')
  assert.deepEqual(x.pace('2026-12'), { transit: { days: 20, n: 1 }, toDo: { days: 4, n: 1 }, toEmpty: { days: 10, n: 1 } }); ok('average days') }
{ // kr/060: a booking closed with no arrival entered counts by its ETA, the same as in the Month tab
  const r = rep({ bookings: [bk({ nv: true, st: 4, closed: true, eta: '2026-12-27' })] }); assert.equal(r.ships[0].arrivedOn, null)
  assert.equal(misOf(r, mis({})).month('2026-12').arrived.length, 1); assert.equal(misOf(r, mis({})).month('2026-11').arrived.length, 0); ok('closed without an arrival: arrived by its ETA') }
{ const a = ageing([{ days: 0, inr: 1 }, { days: 30, inr: 2 }, { days: 31, inr: 3 }, { days: 60, inr: 4 }, { days: 61, inr: null }]); assert.deepEqual(a.map((x) => [x.n, x.inr]), [[1, 1], [1, 2], [2, 7], [1, 0]]); ok('ageing bands') }
assert.deepEqual([change(5, 8), change(150, 100, true), change(3, 0), change(4, 4), change(20, 40)], ['-3', '+50%', '', 'Same', '-50%']); ok('change in words')
{ // Kinetic NVOCC: its own booking in the Company report; an invoice of the old ERP is a sale and counts as paid (owner, 26 Dec)
  const box = (o) => ({ s: '20GP', dis: null, out: null, cin: null, fin: null, fout: null, drop: null, sail: null, ...o })
  const r = rep({ bookings: [bk({ nv: true, id: 'n1', ref: 'KLNVO1', type: 'Export', pod: 'SOHAR', eta: null, n: 1, boxes: [box({ back: true })] }), bk({ nv: true, id: 'n2', ref: 'KLNVO2', n: 1, vessel: null, line_no: 'X', cfs: null, boxes: [box({ dis: '2026-12-10' })] })], invoices: [inv({ ff: 'n1', old: true, status: 'Draft' })] })
  const [a, b] = r.ships; assert.equal(r.kl, true); assert.deepEqual([a.stage, a.toClose, a.invoiced, a.owed, a.pod_name, a.states[0]], ['arrived', true, true, 0, 'Sohar', 'back']); ok('every empty back: to be closed, old invoice paid')
  assert.deepEqual([b.firm, b.states[0], b.toClose], [false, 'pod', false]); ok('no vessel: not firm; discharged')
}
const Z = (id, k, date, net, o = {}) => doc({ id, no: id, k, date, net, party: k === 'bill' ? 'MSC' : 'Acme', ...o })
// profit comes only from closed bookings, in the month they were closed (owner, 2 Jan 2027): never the month's sales less the month's bills
const done = (...l) => ({ bookings: [bk({}), ...l.map(([id, on]) => bk({ id, ref: id, closed: true, closed_on: on, etd: '2026-09-01', eta: '2026-09-20' }))], profit: l.map(([id, , profit, missing = []]) => ({ ff: id, terms: 'Collect', sales: 0, cost: 0, margin: null, profit, missing, line_fr: 0, should: null })) })
{ const r = rep({ ...done(['c1', '2026-11-30', 500], ['c2', '2026-11-02', 70, ['Buy']], ['c3', '2026-12-01', -40]), profit_month: [{ what: 'E1', month: '2026-11-01', inr: -100, open: false }] }); r.data.profit.push({ ff: 'a', profit: 9000, missing: ['Booking not closed'] })
  const x = misOf(r, mis({})), nov = x.month('2026-11'); assert.deepEqual([nov.margin, nov.counted, nov.shut, x.month('2026-12').margin], [400, 1, 2, -40]); assert.equal(closedWord(nov, '2026-11'), 'On 1 of 2 bookings closed in November, the others have no sell or buy yet.'); ok('profit: closed only, by the month closed, rates missing left out') }
{ // office expenses, what is left, and the sentence, by fixed rules
  const r = rep({ ...done(['c1', '2026-10-20', 300000], ['c2', '2026-11-20', 391000], ['c3', '2026-12-02', 100000]), zbills: [{ id: 'q', no: 'q', ref: null, party: 'MSC', date: '2026-12-01', due: '2026-12-30', cur: 'INR', bal: 5, inr: 5 }], zinv: [{ id: 'o', no: 'o', ref: null, party: 'Late Co', date: '2026-09-01', due: '2026-09-10', cur: 'INR', bal: 700000, inr: 700000 }] })
  const d = mis({ zdocs: [Z('s1', 'invoice', '2026-10-03', 1000000), Z('b1', 'bill', '2026-10-04', 700000), Z('s2', 'invoice', '2026-11-03', 1140000), Z('b2', 'bill', '2026-11-04', 749000), Z('s3', 'invoice', '2026-12-03', 600000), Z('b3', 'bill', '2026-12-04', 500000)], office: [{ m: '2026-10', name: 'Rent', inr: 80250 }, { m: '2026-11', name: 'Rent', inr: 80250 }, { m: '2026-11', name: 'rent ', inr: 50 }], office_wait: { '2026-12': 2 }, renewals: [{ name: 'Z', by: '2027-01-04' }] })
  const x = misOf(r, d), n = x.month('2026-11'); assert.deepEqual([n.margin, n.office, n.left], [391000, 80300, 310700]); assert.equal(x.office('2026-11').rows.length, 1); ok('left = profit of closed bookings less office; one line per name')
  const h = headOf(r, x, '2026-11'); assert.equal(h.running, false); assert.equal(h.big, '₹3.1 L'); assert.equal(h.bold, '₹90,950 more'); assert.equal(h.rest, 'than October'); assert.equal(h.label, 'Profit less office costs, before salaries'); assert.equal(h.say, 'A better month. Sales rose 14% and line costs only 7%. On 1 booking closed in November. Salaries not entered for this month. The weak spot is collection: ₹7.0 L is more than 60 days late.'); ok('finished month: headline and sentence')
  const k = headOf(r, x, '2026-12'); assert.equal(k.running, true); assert.match(k.label, /so far/); assert.match(k.say, /^December is still running\. Sales are 47% below all of November and line costs 33% below\. On 1 booking closed in December\. No office expense is typed for December\./); ok('the month still running says so, and is not called weaker')
  assert.equal(x.month('2026-12').office, null); ok('no office expense typed: none, not zero')
  const none = headOf(rep({}), misOf(rep({}), mis({ zdocs: [Z('s', 'invoice', '2026-12-03', 100)] })), '2026-12'); assert.equal(none.label, 'Sales so far'); assert.match(none.say, /No booking is closed in December yet, so there is no profit to show/); ok('none closed: no profit is claimed')
  const l = lookAt(r, x, [{ profit: -38000 }, { profit: -5 }], '2026-12'); assert.deepEqual(l.map((q) => q.key), ['late', 'loss', 'nobill', 'office', 'renew']); assert.equal(`${l[0].bold} ${l[0].text}`, '1 customer is over 60 days late, together ₹7.0 L.'); assert.equal(`${l[1].bold} ${l[1].text}`, '2 bookings made a loss. The largest is ₹38,000.'); assert.equal(noBill(r).length, 1); ok('what to look at')
  assert.equal(x.lanes('2026-12')[0]?.name ?? '', 'Shanghai'); ok('lane by port')
}
{ // staff salaries: one total, their own bar; a month without them is never made to look better; one person's pay is never alone
  const d = (salaries, office = [{ m: '2026-10', name: 'Rent', inr: 100 }, { m: '2026-11', name: 'Rent', inr: 100 }]) => mis({ zdocs: [Z('s1', 'invoice', '2026-10-03', 1000), Z('b1', 'bill', '2026-10-04', 500), Z('s2', 'invoice', '2026-11-03', 1100), Z('b2', 'bill', '2026-11-04', 500)], salaries, office }), r = rep(done(['c1', '2026-10-20', 500], ['c2', '2026-11-20', 600])), T2 = { m: '2026-10', inr: 300 }, N = { m: '2026-11', inr: 200 }
  let x = misOf(r, d([T2, N])), h = headOf(r, x, '2026-11')
  assert.deepEqual([x.month('2026-11').left, h.label, h.bold, h.rest], [300, 'Profit less office and salary costs', '₹200 more', 'than October']); assert.doesNotMatch(h.say, /alaries/); assert.deepEqual(stepsOf(x.month('2026-11')).map((s) => [s.name, s.v]), [['Profit', 600], ['Office', -100], ['Staff salaries', -200], ['Left over', 300]]); ok('salaries counted, with their own bar')
  x = misOf(r, d([T2])); h = headOf(r, x, '2026-11')
  assert.deepEqual([x.month('2026-11').staff, x.month('2026-11').left, h.label, h.bold, h.rest], [null, 500, 'Profit less office costs, before salaries', '₹100 more', 'than October, both before salaries']); assert.match(h.say, /Salaries not entered for this month\./); assert.equal(stepsOf(x.month('2026-11')).at(-1).name, 'Before salaries'); assert.ok(lookAt(r, x, [], '2026-11').some((l) => l.key === 'pay')); ok('not entered: said so, not zero, and compared like with like')
  x = misOf(r, d([T2, { m: '2026-11', one: true, inr: 260 }], [{ m: '2026-10', name: 'Rent', inr: 100 }])); const m = x.month('2026-11'); h = headOf(r, x, '2026-11')
  assert.deepEqual([m.staff, m.office, m.both, m.left, beforePay(m), h.label, h.rest], [null, null, 260, 340, null, 'Profit less office and salary costs', 'than October']); assert.equal(payNote(m), 'Staff salaries are included in office and staff costs.'); assert.ok(!stepsOf(m).some((s) => s.name === 'Staff salaries')); ok('one person paid: only office and staff together')
  x = misOf(r, d([{ m: '2026-11', one: true, inr: null }], [])); assert.match(headOf(r, x, '2026-11').label, /before salaries/); assert.equal(x.month('2026-11').left, 600); ok('one person paid and no office expense: no figure, and said')
  assert.deepEqual([versus({ margin: 9, office: null, staff: 2, both: null, left: 7 }, { margin: 5, office: 1, staff: null, both: null, left: 4 })], [{ d: 4, base: 5, note: ', both before office and salary costs' }]); ok('nothing in common: before both')
}
{ // the owed total is the database's own (3360): nothing is added or left out here
  const r = rep({ owed: [{ id: '1', where: 'erp', part: 'tax', no: 'a', kind: 'Tax Invoice', party: 'A', date: '2026-12-01', due: '2026-12-20', inr: 300, ff: null }, { id: '2', where: 'zoho', part: 'zoho', no: 'b', kind: 'Tax Invoice', party: 'B', date: '2026-09-01', due: null, inr: 200, ff: null }, { id: '3', where: 'erp', part: 'group', no: 'c', kind: 'Tax Invoice', party: 'KINETIC LINE', date: '2026-12-01', due: null, inr: 900, ff: null }] })
  assert.equal(misOf(r, mis({})).owedAge.reduce((a, x) => a + x.inr, 0), 500); ok('customers owe = Finance figure, group companies apart')
}
console.log(`misReport: ${n} checks passed`)
