// The top of a Kinetic NVOCC booking: the ship over the eight stages, the one next thing, what is left (src/lib/klGlance.ts), and which lifecycle step is "next" (C16)
import assert from 'node:assert/strict'
import { hblStep, klAlertLine, klKind, klMainAction, klWhatIsLeft, mblWords, shipAt, stageWords } from '../../src/lib/klGlance.ts'
import { klLifecycleSteps, klProgress, klStepStates, nextOpen, PAPERS } from '../../src/components/kinetic/klLifecycleSteps.ts'
const all = new Set(['shipment', 'container', 'documents', 'do_desk', 'lifecycle', 'invoicing', 'bill', 'hbl', 'dnd'])
const base = { import: false, today: '2026-12-26', stage_no: 0, stage: 'Booked', status: 'Open', steps: [], boxes: 5, ask: null, closed: false, held: false, cancelled: false, qty: 5, on_it: 5, etd: '2027-01-04', eta: '2027-01-20', arrival: null,
  cro: { no: 'CRO/1', till: '2026-12-30', used: false }, hbl: [], hbl_sent: null, hbl_ok: null, hbl_out: null, mbl_in: null, mbl: null, line: null, terms: 'Prepaid', agent_collects: false, waits: [], passes: [], line_do: null, do: null, do_marked: null,
  empties: { back: 0, last_day: null, late: 0 }, stops: ['money'], open: [], admin: false }
const main = (x, may = all) => klMainAction({ ...base, ...x }, may)?.label ?? null, left = (x) => klWhatIsLeft({ ...base, ...x }, all).map((t) => t.title)
const hbl = (x) => ({ no: 'TESTHBL1', type: 'Original', status: 'Draft', sign: true, waiting: false, approved: false, back: false, ...x })
const wait = (key, x) => ({ key, part: 'money', detail: '', bl: true, do: false, ...x })

// the ship: over the stage reached, at the far end when closed, never outside
assert.deepEqual([0, 3, 7].map((stage_no) => shipAt({ stage_no, closed: false })), [0.0625, 0.4375, 0.9375]); assert.equal(shipAt({ stage_no: 2, closed: true }), 1); assert.equal(shipAt({ stage_no: 99, closed: false }), 0.9375)
assert.equal(stageWords({ name: 'Gated in', done: false, on: null, n: 2, of: 5, blank: false }, base.today), '2 of 5'); assert.equal(stageWords({ name: 'Sailed', done: true, on: null, n: 0, of: 5, blank: true }, base.today), 'No date')

// export, stage by stage
assert.equal(main({ cro: null, boxes: 0, on_it: 0 }), 'Issue CRO'); assert.equal(main({ on_it: 3 }), 'Allocate containers'); assert.equal(main({}), 'Enter empty pickups')
assert.equal(main({ stage_no: 1 }), 'Make HBL draft')
assert.equal(main({ stage_no: 2, hbl: [hbl()], hbl_sent: '2026-12-24' }), 'Enter sailing date', 'the customer has the draft: we wait, so the next thing is ours')
assert.equal(main({ stage_no: 3, hbl: [hbl()], hbl_sent: '2026-12-20', hbl_ok: '2026-12-22' }), 'Get approval')
assert.equal(main({ stage_no: 3, hbl: [hbl({ approved: true })], hbl_sent: '2026-12-20', hbl_ok: '2026-12-22' }), 'Issue House BL')
assert.equal(main({ stage_no: 3, hbl: [hbl({ status: 'Issued' })] }), 'Release House BL')
assert.equal(main({ stage_no: 3, hbl: [hbl({ status: 'Issued' })], waits: [wait('freight')] }), 'Make freight invoice')
assert.equal(main({ stage_no: 3, hbl: [hbl({ status: 'Issued' })], waits: [wait('agent')], agent_collects: true }), 'Mark agent collected')
assert.equal(hblStep({ ...base, stage_no: 3, hbl: [hbl({ status: 'Issued' })], waits: [wait('inv:1')] }), null, 'issued and unpaid: the money is the next thing, not the BL')
assert.equal(hblStep({ ...base, stage_no: 4, hbl: [hbl({ status: 'Issued', type: 'Surrender' })] }), null, 'a surrendered House BL is out once issued')
assert.ok(!left({ stage_no: 4 }).some((x) => /receive.*House|House.*receiv/i.test(x)), 'we issue the House BL: it is never waited for from somebody else')

// import: the DO; a missing original House BL stays a paper to mark, never a thing to pass
const imp = { import: true, stage_no: 5, hbl_out: '2026-12-01' }, paper = (key) => wait(key, { part: 'paper', bl: false, do: true })
assert.equal(main({ ...imp, waits: [paper('line_do')] }), "Mark line's DO"); assert.equal(main({ ...imp, waits: [paper('hbl')] }), 'Mark House BL back'); assert.equal(main(imp), 'Issue DO')
assert.deepEqual(left({ ...imp, waits: [paper('hbl'), paper('line_do')] }).slice(0, 2), ["Line's DO not received", 'Original House BL not back'])
assert.equal(main({ ...imp, stage_no: 6, do: { no: 'DO/1', on: '2026-12-20', till: null }, empties: { back: 2, last_day: '2026-12-28', late: 0 } }), 'Enter empty returns')
assert.match(left({ ...imp, stage_no: 6, do: { no: 'DO/1', on: '2026-12-20', till: null }, empties: { back: 2, last_day: '2026-12-28', late: 0 } })[0], /^3 empties to return$/)
assert.equal(main({ ...imp, stage_no: 7, do_marked: '2026-12-01', stops: [], admin: true }), 'Close booking'); assert.notEqual(main({ ...imp, stage_no: 7, do_marked: '2026-12-01', stops: [] }), 'Close booking', 'only an Admin closes')

// test of the join, 26 Dec: containers allocated before the CRO went out: the CRO is still the next thing, and What is left names it
assert.equal(main({ cro: null }), 'Issue CRO'); assert.ok(left({ cro: null }).includes('Pickup order (CRO) not issued'))
// the containers person: no House BL step is his main button, also where only a tick is missing; the next date is
{ const box = new Set(['shipment', 'container', 'documents', 'do_desk', 'lifecycle', 'dnd']), got = { ...imp, stage_no: 5, hbl_out: null, do: { no: 'DO/1', on: '2026-12-20', till: null } }
  assert.equal(main(got), 'Tick House BL released'); assert.equal(main(got, box), 'Enter delivery dates') }
// Make freight invoice opens the new invoice itself; the Tax Invoice's two papers stay after the DO; detention goes where it is charged
assert.equal(klMainAction({ ...base, stage_no: 3, hbl: [hbl({ status: 'Issued' })], waits: [wait('freight')] }, all).make, 'freight'); assert.equal(klMainAction({ ...base, stage_no: 3, hbl: [hbl({ status: 'Issued' })], waits: [wait('local')] }, all).make, 'local'); assert.equal(klMainAction(base, all).make, undefined)
{ const out = { ...base, ...imp, do: { no: 'DO/1', on: '2026-12-20', till: null }, igm: false, can: false }, t = klWhatIsLeft(out, all)
  assert.ok(t.some((x) => x.key === 'can') && t.find((x) => x.key === 'igm').go.tab === 'shipment'); assert.ok(!klWhatIsLeft({ ...out, igm: true, can: true }, all).some((x) => ['can', 'igm'].includes(x.key))) }
{ const t = klWhatIsLeft({ ...base, ...imp, stage_no: 7, do_marked: '2026-12-01', stops: ['TESU1 has 3 days of detention not billed or waived', 'the Tax Invoice is still to be made, the proforma is paid: PF1'] }, all)
  assert.deepEqual(t.filter((x) => x.key.startsWith('stop')).map((x) => x.go.tab), ['dnd', 'invoicing']) }

// nothing on hold, closed or cancelled; a planned date that passed is asked for and never moves the ship
for (const x of [{ held: true }, { closed: true }, { cancelled: true }]) assert.equal(main({ ...x, on_it: 0 }), null)
// closed, and Accounts still has it to invoice (3751): said here too, and nothing else
assert.deepEqual(left({ closed: true, on_it: 0 }), []); assert.deepEqual(left({ closed: true, on_it: 0, to_invoice: { part: 'freight', proforma: false } }), ['Freight invoice not made'])
assert.deepEqual(left({ cancelled: true, to_invoice: { part: 'both', proforma: false } }), [])
assert.equal(main({ ask: 'The ship was to sail on 20 Dec. Enter the date.' }), 'Enter dates'); assert.match(klAlertLine({ ...base, ask: 'Enter the date.' }), /Enter the date/)
// a button only for what the person may do
assert.equal(main({ stage_no: 3, hbl: [hbl({ status: 'Issued' })] }, new Set(['container'])), null)

// last check: a BL that is with the Admin, approved or sent back is past "draft not sent", also when the customer's step was never ticked
{ const st = (h, x = {}) => hblStep({ ...base, stage_no: 3, hbl: h, ...x }), A = { no: 'A1' }, B = { no: 'B1' }
  assert.equal(st([hbl()]).title, 'House BL draft not sent'); assert.equal(st([hbl({ approved: true })]).title, 'House BL not issued')
  assert.equal(st([hbl({ waiting: true })]).title, "House BL waits for an Admin's approval"); assert.equal(st([hbl({ refused: true })]).title, 'House BL was sent back')
  // two House BLs: the one that needs a hand, by its number
  assert.equal(st([hbl({ ...A, status: 'Released' }), hbl({ ...B, approved: true })]).title, 'House BL B1 not issued'); assert.equal(st([hbl({ ...A, waiting: true }), hbl({ ...B, refused: true })]).key, 'hbl_back')
  assert.equal(st([hbl({ ...A, approved: true }), hbl({ ...B, approved: true })]).title, 'House BLs not issued'); assert.equal(st([hbl({ status: 'Released' })]), null) }
// the customer's real answer to the draft (SQL 3820) goes before the steps ticked by hand, both ways
{ const st = (is, x = {}, y = {}) => hblStep({ ...base, stage_no: 3, hbl: [hbl({ draft: { is, on: '2026-12-20' }, ...x })], ...y }), ticked = { hbl_sent: '2026-12-20', hbl_ok: '2026-12-22' }
  assert.equal(st('none', {}, ticked).key, 'hbl_send', 'ticked by hand, but no draft went out'); assert.ok(!/Lifecycle/.test(st('none').sub))
  assert.deepEqual([st('sent').key, st('sent').mine], ['hbl_ok', false]); assert.equal(st('ok').key, 'hbl_sign', 'approved on the portal, nothing ticked')
  assert.equal(st('correction').key, 'hbl_fix'); assert.equal(st('changed', { approved: true }).key, 'hbl_again', 'the database refuses the issue, so the page does not offer it')
  assert.deepEqual([{ approved: true }, { waiting: true }, { refused: true }].map((x) => st('ok', x).key), ['hbl_issue', 'hbl_wait', 'hbl_back'])
  assert.equal(main({ stage_no: 3, hbl: [hbl({ draft: { is: 'ok', on: '2026-12-20' } })] }), 'Get approval'); assert.equal(main({ stage_no: 1, hbl: [hbl({ draft: { is: 'none', on: null } })] }), 'Send BL draft') }
// what it is called, and the line's MBL that was ticked without a number
assert.deepEqual([{ import: false, cross: true }, { import: true }, { import: false }].map(klKind), ['cross trade', 'import', 'export'])
assert.deepEqual([{ mbl: 'M1', mbl_in: null }, { mbl: null, mbl_in: '2026-12-20' }, { mbl: null, mbl_in: null }].map((x) => mblWords({ ...x, today: base.today })), ['M1', 'Received 20 Dec, no number typed', null])
// a cross trade has no Indian shipping bill; the CRO that went out for every container is done, on whichever container it was typed
{ const sb = (cross) => klLifecycleSteps('Export', 1, false, cross).find((x) => x.key === 'lc_sb_leo'); assert.ok(sb(true).optional && /no Indian shipping bill/.test(sb(true).why)); assert.ok(!sb(false).optional)
  const cro = (auto) => klStepStates(klLifecycleSteps('Export'), new Map(), [], ['TESU1', 'TESU2'], auto).find((x) => x.step.key === 'cro_issued')
  assert.deepEqual([cro({}).done, cro({ cro_issued: '2026-12-20' }).done, cro({ cro_issued: '2026-12-20' }).date], [false, true, '2026-12-20']) }

// C16: the lifecycle's next step
{ const all = (cross) => klStepStates(klLifecycleSteps('Export', 1, false, cross), new Map(), [], []).map((s) => (s.step.key === 'lc_local_invoice' ? s : { ...s, done: true })) // everything but the local invoice is done
  assert.equal(nextOpen(all(false), 7)?.step.key, 'lc_local_invoice', 'an export still asks for it'); assert.equal(nextOpen(all(true), 7), null, 'a cross trade does not (3734)')
  assert.match(all(true).find((s) => s.step.key === 'lc_local_invoice').step.why, /cross trade/) }
{ const s = klStepStates(klLifecycleSteps('Export', 1), new Map(), [], [], { lc_agent_soa: '2026-12-20', lc_rates_set: null }).filter((x) => x.auto) // done on its own page: done here, with the day where one is known
  assert.deepEqual(s.map((x) => [x.step.key, x.done, x.date]).sort(), [['lc_agent_soa', true, '2026-12-20'], ['lc_rates_set', true, null]]) }
const steps = klLifecycleSteps('Export', 1), none = klStepStates(steps, new Map(), [], ['AAAU1111111'])
assert.equal(klProgress(none).nextName, 'Booking received', 'a new booking starts at the first step')
assert.ok(!/received/.test(klProgress(none, 3).nextName) && nextOpen(none, 3).step.stage === 3, 'a booking that has sailed never asks for "Booking received"')
assert.equal(nextOpen(none, -1), none[0], 'with the switch off the next step is the first open one, as before')
assert.ok(steps.every((s) => s.stage >= 0 && s.stage <= PAPERS) && klLifecycleSteps('Import', 2).every((s) => s.stage >= 0 && s.stage <= PAPERS), 'every step has its stage')
assert.ok([...new Set(steps.map((s) => s.stage))].length === 9, 'no stage without a step')
const doneAll = none.map((s) => ({ ...s, done: !s.step.closing })); assert.equal(nextOpen(doneAll, 7).step.closing, true, 'Close comes last')
const early = none.map((s) => ({ ...s, done: s.step.stage > 0 })); assert.equal(nextOpen(early, 7).step.stage, 0, 'what was left open earlier is still asked for in the end')
console.log('klGlance: all checks passed')
