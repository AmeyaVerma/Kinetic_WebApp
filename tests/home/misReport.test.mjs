import assert from 'node:assert/strict'
import { buildReport } from '../../src/lib/companyReport'
import { ageing, change, ledger, misOf } from '../../src/lib/misReport'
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
  assert.equal(x.month('2026-12').margin, null); ok('no sales in the month: no margin claimed')
}
{ // new bookings go by the request date, else the day added
  const x = misOf(rep({}), mis({ booked: { a: '2026-11-02' } }))
  assert.equal(x.month('2026-11').booked.length, 1); assert.equal(x.month('2026-12').booked.length, 0); assert.equal(x.month('2026-11').teu, 4); ok('booking month by request date, TEU')
}
{ const x = misOf(rep({ bookings: [bk({ t: { imp_discharged: '2026-12-10', imp_do_release_cha: '2026-12-14' }, boxes: [{ s: '40', dis: '2026-12-10', out: null, cin: null, fin: null, fout: null, drop: '2026-12-20', sail: '2026-11-20' }, { s: '40', dis: '2026-12-10', out: null, cin: null, fin: null, fout: null, drop: null, sail: null }] })] }), mis({ receipts: [{ on: '2026-12-02', inr: 70, tds: 5, party: 'Acme', no: 'x' }, { on: '2026-12-02', inr: 99, tds: 0, party: 'Kinetic Line', no: 'y' }] }))
  const m = x.month('2026-12'); assert.deepEqual([m.arrived.length, m.empties, m.doOut.length, m.received, m.tds], [1, 1, 1, 70, 5]); ok('arrived, empties, DO, received without sister companies')
  assert.deepEqual(x.pace('2026-12'), { transit: { days: 20, n: 1 }, toDo: { days: 4, n: 1 }, toEmpty: { days: 10, n: 1 } }); ok('average days') }
{ const a = ageing([{ days: 0, inr: 1 }, { days: 30, inr: 2 }, { days: 31, inr: 3 }, { days: 60, inr: 4 }, { days: 61, inr: null }]); assert.deepEqual(a.map((x) => [x.n, x.inr]), [[1, 1], [1, 2], [2, 7], [1, 0]]); ok('ageing bands') }
assert.deepEqual([change(5, 8), change(150, 100, true), change(3, 0), change(4, 4), change(20, 40)], ['-3', '+50%', '', 'Same', '-50%']); ok('change in words')
{ // Kinetic NVOCC: its own booking in the Company report
  const box = (o) => ({ s: '20GP', dis: null, out: null, cin: null, fin: null, fout: null, drop: null, sail: null, ...o })
  const r = rep({ bookings: [bk({ nv: true, id: 'n1', ref: 'KLNVO1', type: 'Export', pod: 'SOHAR', eta: null, n: 1, boxes: [box({ back: true })] }), bk({ nv: true, id: 'n2', ref: 'KLNVO2', n: 1, vessel: null, line_no: 'X', cfs: null, boxes: [box({ dis: '2026-12-10' })] })], invoices: [inv({ ff: 'n1', old: true })] })
  const [a, b] = r.ships; assert.equal(r.kl, true); assert.deepEqual([a.stage, a.toClose, a.payUnknown, a.pod_name, a.states[0]], ['arrived', true, true, 'Sohar', 'back']); ok('every empty back: to be closed, payment not known')
  assert.deepEqual([b.firm, b.destKind, b.states[0], b.toClose], [false, 'pod', 'pod', false]); ok('no vessel: not firm; no CFS is no fault at NVOCC')
  assert.ok(!r.urgent.some((u) => u.rows.some((x) => x.ref === 'KLNVO1'))); ok('a finished booking is not urgent'); assert.equal(r.noBills, true); ok('no bill in the ERP is not zero')
  assert.equal(misOf(r, mis({})).month('2026-12').empties, 0); ok('a box brought over as returned is not counted as returned this month')
}
console.log(`misReport: ${n} passed`)
