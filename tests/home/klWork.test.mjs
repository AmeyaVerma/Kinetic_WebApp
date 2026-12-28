// E1: "My work today" at Kinetic, the NVOCC lines (src/lib/klWork.ts). Made-up bookings.
import assert from 'node:assert/strict'
import { klWaiting, klWork, nvBlStep, nvDoTurn, oneList, openNeeds } from '../../src/lib/klWork.ts'
import { myWork, passTo } from '../../src/lib/myWork.ts'

const T = '2026-12-26', none = { documents: false, accounts: false, containers: false, admin: false }
const DOC = { ...none, documents: true }, ACC = { ...none, accounts: true }, BOX = { ...none, containers: true }
const job = (o) => ({ id: o.ref ?? 'j', ref: 'KLSAMPLE1', dir: 'Import', customer: 'Sample Imports', pol: 'SOHAR', pod: 'NHAVA SHEVA', etd: null, eta: null, gate_open: null, stage: 3, held: false, ask: null, boxes: 1, qty: 1, old_hbl: true, cro: true, ticks: ['lc_can_sent', 'lc_igm_filed'], arrived: null, igm: true, do_no: null, bls: [], needs: [], ...o })
const need = (key, o = {}) => ({ key, part: ['hbl', 'line_do'].includes(key) ? 'paper' : 'money', bl: true, do: true, pass_bl: false, pass_do: false, label: key, ...o })
const f = (me, o = {}) => ({ today: T, me, people: {}, jobs: [], repairs: [], boxes: [], cuts: [], surrenders: [], unbilled: [], detention: [], ...o })
const titles = (me, o) => klWork(f(me, o)).map((r) => r.title)

// each person only their own job
const all = { jobs: [job({ eta: '2026-12-27', needs: [need('local'), need('hbl'), need('line_do')] }), job({ ref: 'E1', dir: 'Export', stage: 0, cro: false, boxes: 1, qty: 3, etd: '2026-12-30' })] }
assert.deepEqual(titles(DOC, all), ['Get the original House BL back', "Get the line's DO", 'Issue the CRO'])
assert.deepEqual(titles(ACC, all), ['Make the local invoice'])
assert.deepEqual(titles(BOX, all), ['Allocate 2 containers'])
assert.deepEqual(titles(none, all), [])
// a line leaves by itself: the paper is marked, the invoice made; what an Admin passed is not asked for again
assert.deepEqual(titles(DOC, { jobs: [job({ eta: '2026-12-27', needs: [] })] }), [])
assert.deepEqual(titles(ACC, { jobs: [job({ eta: '2026-12-27', needs: [need('local', { pass_do: true })] })] }), [])
assert.equal(openNeeds([need('hbl', { bl: false })], 'BL').length, 0)
// arrived and nothing holds it: the DO can go, today; before arrival it does not ask
assert.deepEqual(klWork(f(DOC, { jobs: [job({ arrived: '2026-12-24', stage: 5 })] })).map((r) => [r.title, r.days, r.button]), [['DO can be issued now', 0, 'Issue DO']])
assert.deepEqual(titles(DOC, { jobs: [job({ arrived: '2026-12-24', stage: 5, do_no: 'D01' })] }), [])
// far away: no paper is chased; on hold: nothing at all
assert.deepEqual(titles(DOC, { jobs: [job({ eta: '2027-01-20', needs: [need('hbl')], ticks: [] })] }), [])
assert.deepEqual(titles({ documents: true, accounts: true, containers: true }, { jobs: [job({ held: true, arrived: T, needs: [need('hbl'), need('local')], ask: 'Did it sail?' })] }), [])
// the agent's collection is asked only when the database names it (never at Nhava Sheva or Mundra, where the row does not exist)
assert.deepEqual(titles(DOC, { jobs: [job({ eta: T, needs: [need('agent')] })] }), ["Mark the agent's collection"])
// a date the database asks for goes to containers and is late
const ask = klWork(f(BOX, { jobs: [job({ stage: 0, etd: '2026-12-20', ask: 'x' })] }))
assert.deepEqual([ask[0].title, ask[0].days], ['Did it sail? Enter the date', -6])

// test of the join, 26 Dec
assert.deepEqual(titles(DOC, { jobs: [job({ ref: 'E2', dir: 'Export', stage: 0, cro: false, boxes: 0, qty: 3, etd: '2026-12-30' })] }), ['Issue the CRO'], 'no container on it yet: the CRO is still asked for')
{ const out = { arrived: '2026-12-24', stage: 5, do_no: 'D01', ticks: [], igm: false, can: false } // the DO is out, the Tax Invoice still waits for both papers
  assert.deepEqual(titles(DOC, { jobs: [job(out)] }).sort(), ['IGM not filed', 'Send the arrival notice'])
  assert.deepEqual(klWork(f(DOC, { jobs: [job({ ...out, can: true, ticks: ['lc_igm_filed'] })] })).map((r) => [r.title, /tab=shipment/.test(r.to)]), [['IGM filed: enter its number', true]]) }
assert.deepEqual(klWork(f(DOC, { jobs: [job({ arrived: '2026-12-24', stage: 5, do_no: 'D01', old_hbl: false, can: true })] })).map((r) => [r.title, /tab=lifecycle/.test(r.to)]), [['House BL not marked released', true]], 'as the booking page says')
assert.deepEqual(titles(DOC, { jobs: [job({ eta: '2027-01-20', stage: 3, old_hbl: false })] }), ['Make the House BL'])
{ const paid = { toTax: [{ id: 'i1', ref: 'KLSAMPLE1', customer: 'Sample Imports', no: 'PF1' }], unbilled: [{ booking_id: 'b1', ref: 'KLSAMPLE1', customer: 'Sample Imports', sailed: '2026-12-20', days: 6, proforma: true, kind: 'nvocc' }] }
  assert.deepEqual(klWork(f(ACC, paid)).map((r) => [r.title, r.to]), [['Proforma is paid: make the Tax Invoice', '/nvocc/KLSAMPLE1?tab=invoicing&invoice=i1']]); assert.deepEqual(titles(DOC, paid), [])
  assert.deepEqual(klWork(f(ACC, { ...paid, toTax: [{ ...paid.toTax[0], missing: ['HBL', 'Arrival notice'] }] })).map((r) => [r.title, r.to]), [['Proforma is paid. The Tax Invoice waits for: HBL, Arrival notice', '/nvocc/KLSAMPLE1?tab=documents']], 'kr/062: not "make it" while papers are missing')
  assert.match(klWork(f(ACC, { unbilled: [{ ...paid.unbilled[0], proforma: false }] }))[0].sub, /since 20 Dec/, 'an import did not sail that day') }
assert.deepEqual(klWork(f(ACC, { detention: [{ ref: 'A', customer: null, n: 1, raised: false }, { ref: 'B', customer: null, n: 2, raised: true }] })).map((r) => r.act.to), ['/free-days?tab=dnd', '/nvocc/B?tab=invoicing&put=detention'], 'charged on the detention page first, then the invoice')

// House BL, step by step
const bl = (o) => ({ id: 'b', no: 'KLSAMPLE', type: 'Original', status: 'Draft', life: 'Draft', sign: 'none', ...o }), j0 = { ticks: [], needs: [], stage: 3 }
assert.match(nvBlStep(bl({}), j0).title, /draft to the customer/)
assert.match(nvBlStep(bl({ life: 'Awaiting approval' }), j0).title, /approved by the customer/)
assert.match(nvBlStep(bl({ life: 'Approved' }), j0).title, /to an Admin/)
assert.equal(nvBlStep(bl({ sign: 'waiting' }), j0).who, 'approval')
assert.match(nvBlStep(bl({ sign: 'approved' }), j0).title, /^Issue/)
assert.match(nvBlStep(bl({ sign: 'rejected' }), j0).title, /sent back/)
assert.match(nvBlStep(bl({ status: 'Issued' }), j0).title, /^Release/)
assert.equal(nvBlStep(bl({ status: 'Issued' }), { ...j0, needs: [need('inv:1')] }).who, 'accounts')
assert.equal(nvBlStep(bl({ status: 'Issued', type: 'Surrender' }), j0), null)
assert.equal(nvBlStep(bl({ status: 'Released' }), j0), null)

// whose turn a DO is, in the order the release needs things
const who = (...k) => nvDoTurn(k.map((x) => need(x)), { issued: false }).who
assert.equal(who(), 'documents'); assert.equal(nvDoTurn([], { issued: false }).act, 'release')
assert.equal(who('freight', 'inv:1', 'hbl'), 'accounts'); assert.equal(who('inv:1', 'hbl'), 'customer'); assert.equal(who('note:1'), 'admin')
assert.equal(who('agent', 'line_do'), 'agent'); assert.equal(who('hbl'), 'documents'); assert.equal(who('terms', 'local'), 'documents')
assert.equal(nvDoTurn([need('hbl')], { issued: true }).who, 'containers'); assert.equal(nvDoTurn([], { issued: false, held: true }).who, 'hold')

// accounts: the one unbilled list, freight and NVOCC, never the same booking twice
const unb = [{ booking_id: 'n', ref: 'KLSAMPLE1', customer: 'A', sailed: '2026-12-20', days: 6, proforma: false, kind: 'nvocc', missing_part: 'local' }, { booking_id: 'x', ref: 'F1', customer: 'B', sailed: '2026-12-20', days: 6, proforma: true, kind: 'freight' }]
const acc = klWork(f(ACC, { jobs: [job({ eta: T, needs: [need('local')] })], unbilled: unb, detention: [{ ref: 'KLSAMPLE1', customer: 'A', n: 2 }], repairs: [{ id: 'r', job: 'J1', no: 'SAMU1000007', stage: 'to_recover', ref: null, since: T }] }))
assert.deepEqual(acc.map((r) => r.title), ['Make the local invoice', 'Make the tax invoice once it is paid', 'Detention to charge: 2 containers', 'Repair to invoice'])
assert.equal(acc[0].act.to, '/nvocc/KLSAMPLE1?tab=invoicing&new=sales&bill=local'); assert.equal(acc[1].act.to, '/freight/x?tab=invoicing')
assert.equal(klWork(f(ACC, { unbilled: unb, billed: new Set(['F1', 'KLSAMPLE1']) })).length, 0)
// money words never stand in a line: no amount, buy, cost or profit
for (const me of [DOC, ACC, BOX]) for (const r of klWork(f(me, { ...all, unbilled: unb }))) assert.doesNotMatch(`${r.title} ${r.sub}`, /₹|USD|INR|\bbuy\b|slot|profit|margin/i)

// containers: MNR's own days
const bx = { ref: 'KLSAMPLE1', customer: 'A', n: 3, left: -2, due: 2, notChecked: 1, missing: ['Sailed on SAMU1000007'] }
assert.deepEqual(titles(BOX, { boxes: [bx] }), ['Past the last free day: 2 containers still out', 'Free days to check', 'Container dates missing'])
assert.deepEqual(titles(DOC, { boxes: [bx] }), ['Past the last free day: 2 containers still out', 'Free days to check'])
assert.deepEqual(titles(BOX, { boxes: [{ ...bx, left: 9, notChecked: 0, missing: [] }] }), [])
assert.deepEqual(titles(BOX, { cuts: [{ ref: 'E1', party: 'A', kind: 'gate', due: '2026-12-27T10:00:00Z', missing: '2 boxes' }] }), ['Gate cut-off'])
assert.deepEqual(titles(DOC, { cuts: [{ ref: 'E1', party: 'A', kind: 'vgm', due: '2026-12-27T10:00:00Z', missing: '' }] }), ['VGM due'])

// one order for freight and NVOCC: a container past its days first, today before next week
const l = oneList([{ key: 'a', days: 3 }, { key: 'free:f', days: -20 }], [{ key: 'nv:x', days: 0 }, { key: 'nv:free:y', days: -30 }, { key: 'nv:old', days: -90 }])
assert.deepEqual(l.map((r) => r.key), ['nv:free:y', 'free:f', 'nv:x', 'nv:old', 'a'])
// a passed job and a purchase of an NVOCC booking open that booking
assert.equal(passTo({ ff_id: null, booking_id: 'b', ref: 'KLSAMPLE1' }), '/nvocc/KLSAMPLE1'); assert.equal(passTo({ ff_id: 'q', ref: 'R1' }), '/freight/q')
const base = { today: T, me: ACC, people: {}, dos: [], odex: [], jobs: [], releaseBl: [], freight: [], sentBack: [], boxes: [], usual: new Map(), passes: [], counts: [] }
assert.equal(myWork({ ...base, toMake: [{ ff_id: null, booking_ref: 'KLSAMPLE1', ref: 'KLSAMPLE1', customer: 'A', days: 1, freight: 1, local: 0, other: 0 }] })[0].act.to, '/nvocc/KLSAMPLE1?tab=invoicing&new=sales')
assert.equal(myWork({ ...base, toMake: [{ ff_id: null, ref: 'none', customer: 'A', days: 1, freight: 1, local: 0, other: 0 }] }).length, 0)

// what waits on somebody else
const w = klWaiting(f(DOC, { people: { accounts: { id: 'a', name: 'Sample Person' } }, jobs: [job({ ref: 'K1', eta: T, needs: [need('local')] }), job({ ref: 'K2', arrived: T, needs: [need('inv:1')] }), job({ ref: 'K3', bls: [bl({ sign: 'waiting' })] }), job({ ref: 'K4' })], surrenders: [{ ref: 'K4', bl: 'B4', state: 'Waiting for agent', eta: null }] }))
assert.deepEqual(w.map((x) => x.who), ['Sample', 'Customer', 'Approval', 'Agent'])
assert.deepEqual(klWaiting(f(BOX, { jobs: [job({ eta: T, needs: [need('local')] })] })), [])
// last check: no container on the booking, so there is no date to ask for: the containers come first
assert.deepEqual(titles(BOX, { jobs: [job({ dir: 'Export', stage: 0, boxes: 0, qty: 2, ask: 'Did it sail?', etd: '2026-12-20' })] }), ['Allocate the containers, then enter the dates'])
assert.deepEqual(titles(BOX, { jobs: [job({ dir: 'Export', stage: 0, boxes: 2, qty: 2, ask: 'Did it sail?', etd: '2026-12-20' })] }), ['Did it sail? Enter the date'])
// it sailed: said so, with its own day; an arrival that is past is not "arrives"; a surrender of a closed booking is nobody's work
{ const sub = (o, x = {}) => klWork(f(DOC, { jobs: [job(o)], ...x })).map((r) => r.sub).join(), ex = { dir: 'Export', old_hbl: false, etd: '2026-12-20' }
  assert.match(sub({ ...ex, stage: 3, sailed: '2026-12-22' }), /sailed 22 Dec/); assert.match(sub({ ...ex, stage: 2 }), /was due to sail 20 Dec/)
  const s = [{ ref: 'KLSAMPLE1', bl: 'B1', state: 'Send to agent', eta: '2026-12-09T06:00:00Z' }], end = { ticks: ['lc_can_sent', 'lc_igm_filed'], stage: 4, eta: null }
  assert.match(sub(end, { surrenders: s }), /arrival was due 9 Dec|arrival was due 09 Dec/); assert.deepEqual(titles(DOC, { jobs: [], surrenders: s }), [])
  assert.deepEqual(klWaiting(f(DOC, { surrenders: [{ ...s[0], state: 'Waiting for agent' }] })), []) }

console.log('klWork ok')
