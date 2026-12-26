// The top of a Kinetic NVOCC booking: the ship over the eight stages, the one next thing, what is left (src/lib/klGlance.ts), and which lifecycle step is "next" (C16)
import assert from 'node:assert/strict'
import { hblStep, klAlertLine, klMainAction, klWhatIsLeft, shipAt, stageWords } from '../../src/lib/klGlance.ts'
import { klLifecycleSteps, klProgress, klStepStates, nextOpen, PAPERS } from '../../src/components/kinetic/klLifecycleSteps.ts'
const all = new Set(['shipment', 'container', 'documents', 'do_desk', 'lifecycle', 'invoicing'])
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

// nothing on hold, closed or cancelled; a planned date that passed is asked for and never moves the ship
for (const x of [{ held: true }, { closed: true }, { cancelled: true }]) assert.equal(main({ ...x, on_it: 0 }), null)
assert.equal(main({ ask: 'The ship was to sail on 20 Dec. Enter the date.' }), 'Enter dates'); assert.match(klAlertLine({ ...base, ask: 'Enter the date.' }), /Enter the date/)
// a button only for what the person may do
assert.equal(main({ stage_no: 3, hbl: [hbl({ status: 'Issued' })] }, new Set(['container'])), null)

// C16: the lifecycle's next step
{ const all = (cross) => klStepStates(klLifecycleSteps('Export', 1, false, cross), new Map(), [], []).map((s) => (s.step.key === 'lc_local_invoice' ? s : { ...s, done: true })) // everything but the local invoice is done
  assert.equal(nextOpen(all(false), 7)?.step.key, 'lc_local_invoice', 'an export still asks for it'); assert.equal(nextOpen(all(true), 7), null, 'a cross trade does not (3734)')
  assert.match(all(true).find((s) => s.step.key === 'lc_local_invoice').step.why, /cross trade/) }
const steps = klLifecycleSteps('Export', 1), none = klStepStates(steps, new Map(), [], ['AAAU1111111'])
assert.equal(klProgress(none).nextName, 'Booking received', 'a new booking starts at the first step')
assert.ok(!/received/.test(klProgress(none, 3).nextName) && nextOpen(none, 3).step.stage === 3, 'a booking that has sailed never asks for "Booking received"')
assert.equal(nextOpen(none, -1), none[0], 'with the switch off the next step is the first open one, as before')
assert.ok(steps.every((s) => s.stage >= 0 && s.stage <= PAPERS) && klLifecycleSteps('Import', 2).every((s) => s.stage >= 0 && s.stage <= PAPERS), 'every step has its stage')
assert.ok([...new Set(steps.map((s) => s.stage))].length === 9, 'no stage without a step')
const doneAll = none.map((s) => ({ ...s, done: !s.step.closing })); assert.equal(nextOpen(doneAll, 7).step.closing, true, 'Close comes last')
const early = none.map((s) => ({ ...s, done: s.step.stage > 0 })); assert.equal(nextOpen(early, 7).step.stage, 0, 'what was left open earlier is still asked for in the end')
console.log('klGlance: all checks passed')
