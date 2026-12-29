// Company report for the MD (Siddharth, 23 Dec): stages, routes, money and the 5-day urgent list.
import assert from 'node:assert/strict'
import { billsWord, boxesAt, boxesOf, buildReport, inrShort, monthOf, routesOf, sumInr, emptiesBack } from '../../src/lib/companyReport.ts'
import { chosenCustomer, customerKeyOf } from '../../src/lib/customerKey'
const box = (o = {}) => ({ s: '20GP', dis: null, out: null, cin: null, fin: null, fout: null, drop: null, sail: null, ...o })
const bk = (id, o = {}) => ({ id, ref: id, type: 'Import', customer: 'ACME LTD', shipper: null, consignee: null, line: 'MSC', line_no: 'L1', pol: 'Mersin', pod: 'Nhava Sheva', fpod: null, inland: false, cfs: null, cha: null, vessel: null, hbl: null, mbl: null,
  etd: null, eta: null, fpod_eta: null, n: 2, size: '20GP', hold: false, closed: false, closed_on: null, created: '2026-12-08', do_valid: null, actual: null, t: {}, boxes: [], ...o })
const inv = (id, ff, o = {}) => ({ id, ff, no: id, kind: 'Tax Invoice', party: 'ACME LTD', date: '2026-12-10', due: '2026-12-20', cur: 'INR', total: 1000, inr: 1000, got: 0, got_on: null, paid: false, status: 'Approved', zoho: true, zbal: 0, zst: null, bank: false, buys: 1, ...o })
const z = (id, no, inr, o = {}) => ({ id, no, ref: null, party: 'ACME LTD', date: '2026-07-01', due: '2026-07-01', cur: 'INR', bal: inr, inr, ff: null, ...o })
const back = box({ dis: '2026-12-01', out: '2026-12-02', drop: '2026-12-10' })
const data = {
  bookings: [
    bk('pre', { line_no: null, etd: '2026-12-27', eta: '2027-01-20' }), bk('firm', { etd: '2027-01-05' }), bk('sea', { etd: '2026-12-10', eta: '2027-01-08', t: { imp_on_board: '2026-12-10' }, inland: true, fpod: 'ICD TUMB', cfs: 'FEDREX-MSWC' }),
    bk('byEtd', { etd: '2026-12-20', eta: '2027-01-15' }), bk('byEta', { etd: '2026-11-01', eta: '2026-12-13', cfs: 'FEDREX-MSWC' }),
    bk('here', { eta: '2026-12-16', cfs: 'FEDREX-MSWC', t: { imp_discharged: '2026-12-16', imp_do_received: '2026-12-20' }, boxes: [box({ dis: '2026-12-16' }), box({ dis: '2026-12-16', out: '2026-12-18' })] }),
    bk('done', { eta: '2026-12-01', t: { imp_do_release_cha: '2026-12-05' }, boxes: [back, back] }), bk('unpaid', { eta: '2026-12-01', t: { imp_do_release_cha: '2026-12-05' }, boxes: [back, back] }),
    bk('oneOut', { eta: '2026-12-01', t: { imp_do_release_cha: '2026-12-05' }, boxes: [back, box({ dis: '2026-12-01' })] }), bk('mundra', { pod: 'Mundra', etd: '2027-01-09' }), bk('future', { etd: '2027-01-01', t: { imp_on_board: '2027-01-01' } }),
    bk('junk', { etd: '2027-01-01', inland: true, fpod: 'other than the Port of Discharge.', pod: 'Hazira' }),
  ],
  invoices: [inv('A1', 'done', { paid: true, zbal: 500 }), inv('A2', 'unpaid', { got: 400, buys: 0 }), inv('A3', 'oneOut', { paid: true }), inv('P1', 'here', { kind: 'Proforma', got: 1000 })],
  zinv: [z('z1', 'OLD-1', 700), z('z2', 'A-2', 600), z('z3', 'K-1', 900, { party: 'KINETIC INTERNATIONAL' })],
  zbills: [z('b1', 'INMUMPM260088680', 300, { due: '2026-12-25' }), z('b2', 'X-9', 200)],
  buys: [{ id: 'd1', ff: 'here', kind: 'local', vendor: 'MSC', no: null, file: '7_INMUMPM260088680_1.PDF', at: '2026-12-20', sales: 0, bill: null, paid: false, zb: { id: 'b1', no: 'INMUMPM260088680', status: 'open', inr: 300 } },
    { id: 'd2', ff: 'here', kind: 'local', vendor: 'MSC', no: 'Q1', file: 'q.pdf', at: '2026-12-20', sales: 1, bill: null, paid: false, zb: null }],
}
const r = buildReport(data, '2026-12-23'), s = Object.fromEntries(r.ships.map((x) => [x.id, x]))
assert.deepEqual(Object.fromEntries(r.ships.map((x) => [x.id, x.stage + (x.byDate ? '*' : '')])), { pre: 'pipeline', firm: 'pipeline', sea: 'ongoing', byEtd: 'ongoing*', byEta: 'arrived*', here: 'arrived', done: 'closed', unpaid: 'arrived', oneOut: 'arrived', mundra: 'pipeline', future: 'pipeline', junk: 'pipeline' })
assert.equal(s.sea.dest, 'ICD Tumb') // an ICD wins over the CFS name
assert.equal(s.byEta.dest, 'MSWC CFS'); assert.equal(s.firm.destKind, 'none'); assert.equal(s.junk.dest, 'Hazira')
assert.deepEqual(s.here.states, ['pod', 'out']); assert.deepEqual(s.byEta.states, ['noentry', 'noentry']); assert.equal(s.here.blOk, true)
const ns = routesOf(r.open)[0]; assert.equal(ns.pod, 'Nhava Sheva'); assert.equal(ns.routes[0].kind, 'mswc'); assert.equal(boxesOf(ns.routes[0].ships), 4)
// ERP balance 600 and the old Zoho invoices; A-2 is the ERP's own A2, so it is not counted twice
assert.equal(sumInr(r.receivable), 600 + 700); assert.ok(!r.receivable.some((x) => /kinetic/i.test(x.party))); assert.equal(s.unpaid.owed, 600); assert.equal(s.here.owed, 0)
assert.deepEqual(r.payable.map((p) => [p.no, p.ref, p.days]), [['X-9', '', 175], ['INMUMPM260088680', 'here', -2]]); assert.deepEqual(r.linePending.map((p) => p.id), ['d2'])
// F169: by booking. 'here' has a proforma, so its line invoices are billed; the three with a tax invoice and no line invoice are named once each
assert.deepEqual(r.gaps.buyNoSale, []); assert.deepEqual(r.gaps.saleNoBuy.map((g) => [g.id, g.no]), [['done', '1 tax invoice'], ['unpaid', '1 tax invoice'], ['oneOut', '1 tax invoice']])
{ const g = buildReport({ ...data, invoices: data.invoices.filter((i) => i.id !== 'P1'), buys: data.buys.map((b) => ({ ...b, sales: 0 })) }, '2026-12-23').gaps; assert.deepEqual(g.buyNoSale.map((x) => [x.id, x.no, x.inr]), [['here', '2 line invoices', null]]) }
 assert.deepEqual(r.gaps.noZoho.map((g) => g.id), ['A1p', 'd1', 'd2'])
const u = Object.fromEntries(r.urgent.map((x) => [x.key, x.rows.map((y) => y.id)])); assert.deepEqual(u.line, ['pre']); assert.deepEqual(u.pay, ['unpaid']); assert.deepEqual(u.bl, ['byEta']); assert.deepEqual(u.bills, ['b2', 'b1'])
const m = monthOf(r, '2026-12'); assert.equal(boxesOf(m.imps), 10); assert.equal(boxesOf(m.toCome), 0); assert.equal(m.weeks.reduce((a, w) => a + w.all, 0), 10); assert.equal(boxesOf(monthOf(r, '2027-01').toCome), 6)
assert.equal(inrShort(13084505), '₹1.31 Cr'); assert.equal(inrShort(7080), '₹7,080')
// 24 Dec: an uploaded invoice whose amount was read is to pay by that amount until its Zoho bill is in, then only the Zoho bill counts
{
  const base = { bookings: [], invoices: [], zinv: [], zbills: [], buys: [] }
  const doc = { id: 'u1', ff: null, kind: 'local', vendor: 'MSC', no: 'MSC-1', file: 'a.pdf', at: '2026-12-20', sales: 0, bill: null, paid: false, zb: null, rd: { id: 'u1', no: 'MSC-1', status: 'uploaded', inr: 11800, bal: 11800, net: 10000, txt: 'STORAGE', date: '2026-12-14', due: '2026-12-20' } }
  const a = buildReport({ ...base, buys: [doc] }, '2026-12-24')
  assert.deepEqual(a.payable.map((x) => [x.no, x.inr, x.days]), [['MSC-1', 11800, 4]]); assert.equal(a.linePending.length, 0)
  const zb = { id: 'z1', no: 'MSC-1', status: 'overdue', inr: 11800, bal: 11800 }
  const b = buildReport({ ...base, zbills: [{ id: 'z1', no: 'MSC-1', ref: null, party: 'MSC', date: '2026-12-14', due: '2026-12-20', cur: 'INR', bal: 11800, inr: 11800, ff: null }], buys: [{ ...doc, zb }] }, '2026-12-24')
  assert.deepEqual(b.payable.map((x) => [x.id, x.inr]), [['z1', 11800]])
  assert.equal(buildReport({ ...base, buys: [{ ...doc, rd: { ...doc.rd, bal: 0 } }] }, '2026-12-24').payable.length, 0)
}
// F62: the database's own list is used as it is, and the group companies stand apart
{
  const o = (id, part, inr, x = {}) => ({ id, where: part === 'zoho' ? 'zoho' : 'erp', part, no: id, kind: part === 'proforma' ? 'Proforma' : 'Tax Invoice', party: 'ACME', date: '2026-12-01', due: '2026-12-10', inr, ff: null, ...x })
  const a = buildReport({ ...data, owed: [o('t', 'tax', 100, { ff: 'unpaid' }), o('p', 'proforma', 200), o('z', 'zoho', 300), o('g', 'group', 900)] }, '2026-12-23')
  assert.equal(sumInr(a.receivable), 600); assert.equal(sumInr(a.group), 900); assert.equal(a.ships.find((x) => x.id === 'unpaid').owed, 100)
}
// 3739: an NVOCC booking stands where the one stage rule has it, never where a planned date alone would put it; freight keeps its dates
{
  const nv = (id, st, o = {}) => ({ ...data.bookings[0], nv: true, st, id, ref: id, closed: false, closed_on: null, actual: null, t: {}, boxes: [], n: 1, ...o }), D = { ...data, invoices: [], buys: [], owed: null }
  const at = (x) => { const s = buildReport({ ...D, bookings: [x] }, '2026-12-23').ships[0]; return [s.stage, s.ask, s.byDate, s.toClose] }
  assert.deepEqual(at(nv('n1', 0, { etd: '2026-12-01', eta: '2026-12-10' })), ['pipeline', 'sail', false, false])
  assert.deepEqual(at(nv('n2', 3, { etd: '2026-12-30', eta: '2027-01-10' })), ['ongoing', null, false, false])
  assert.deepEqual(at(nv('n3', 3, { etd: '2026-12-01', eta: '2026-12-10' })), ['ongoing', 'arrive', false, false])
  assert.deepEqual(at(nv('n4', 5, { etd: '2026-12-01', eta: '2026-12-30' })), ['arrived', null, false, false])
  assert.deepEqual(at(nv('n5', 7, { etd: '2026-12-01', eta: '2026-12-10' })), ['arrived', null, false, true])
  assert.deepEqual(at(nv('n6', 7, { etd: '2026-12-01', eta: '2026-12-10', closed: true })), ['closed', null, false, false])
  assert.deepEqual(at(nv('n7', undefined, { etd: '2026-12-01', eta: '2026-12-30' })), ['ongoing', null, true, false]) // an answer without the stage: as before
}
// kr/060: an NVOCC booking closed before anyone entered its arrival counts by its ETA, and one with neither date is in no month. Both used to stop the page
{
  const nv = (id, st, o) => bk(id, { nv: true, st, n: 1, closed: true, ...o })
  const a = buildReport({ ...data, invoices: [], buys: [], bookings: [nv('c1', 4, { eta: '2026-12-27' }), nv('c2', 4, { eta: null }), nv('c3', 5, { eta: '2026-12-30', t: { imp_discharged: '2026-12-02' } })] }, '2026-12-28')
  assert.equal(a.ships[0].arrivedOn, null); assert.equal(a.ships[0].stage, 'closed')
  const d = monthOf(a, '2026-12'); assert.deepEqual(d.imps.map((x) => x.id), ['c1', 'c3']); assert.deepEqual(d.here.map((x) => x.id), ['c1', 'c3']); assert.deepEqual(d.weeks.map((w) => w.all), [1, 0, 0, 1])
  assert.equal(monthOf(a, '2027-01').imps.length, 0)
}
// kr/060: the stage table adds up to its total (a closed booking has arrived), and bills not in Zoho are not called "open in Zoho"
{
  const all = r.ships.filter((x) => x.type === 'Import'); assert.ok(all.some((x) => x.stage === 'closed'))
  assert.equal(boxesAt(all, 'arrived') + boxesAt(all, 'ongoing') + boxesAt(all, 'pipeline'), boxesOf(all))
  const rd = { id: 'u1', no: 'U-1', status: 'uploaded', inr: 100, bal: 100, date: '2026-12-14', due: '2026-12-20' }
  const up = { id: 'u1', ff: null, kind: 'local', vendor: 'MSC', no: 'U-1', file: 'u.pdf', at: '2026-12-20', sales: 0, bill: null, paid: false, zb: null, rd }
  const p = buildReport({ ...data, buys: [...data.buys, up] }, '2026-12-23').payable
  assert.equal(billsWord(p), '3 bills open, 1 of them not in Zoho yet'); assert.equal(billsWord(p.filter((x) => x.notInZoho)), '1 bill open, not in Zoho yet'); assert.equal(billsWord(p, true), '3 bills open')
  assert.equal(billsWord(r.payable), '2 bills open in Zoho'); assert.equal(billsWord([]), '0 bills open')
}
// the Customer summary: no customer is one of the customers, an empty choice is all of them
{
  const l = ['', 'ACME'].map((k) => ({ key: customerKeyOf(k) }))
  assert.equal(chosenCustomer(l, ''), undefined); assert.equal(chosenCustomer(l, customerKeyOf('')), l[0]); assert.equal(chosenCustomer(l, 'ACME'), l[1])
}
// BL and DO pending leave out what has every container back
assert.deepEqual([{ toClose: true, states: [] }, { toClose: false, states: ['back', 'back'] }, { toClose: false, states: ['back', 'out'] }, { toClose: false, states: [] }].map(emptiesBack), [true, true, false, false])
console.log('companyReport: ok')
