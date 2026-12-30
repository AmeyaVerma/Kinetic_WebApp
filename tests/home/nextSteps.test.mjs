// kr/071: every Home line is true and opens the place where the work can be done. Made-up bookings.
import assert from 'node:assert/strict'
import { myWork, salesNeed, toConnect, toMakeNow, toType, typeGuess } from '../../src/lib/myWork.ts'
import { klWaiting, klWork, nvDoTurn, proformaNext, stillMissing } from '../../src/lib/klWork.ts'
import { klMainAction, klWhatIsLeft } from '../../src/lib/klGlance.ts'
import { leftAfterClosing, mainAction } from '../../src/lib/bookingGlance.ts'
import { OUT_UNTICKED, emptyOffload } from '../../src/lib/emptyOffload.ts'
import { doText } from '../../src/lib/rksMnr.ts'
import { releaseBlock, releaseNeeds } from '../../src/lib/doRelease.ts'
import { latestUpdate } from '../../src/lib/latestUpdate.ts'
import { hblToOpen } from '../../src/lib/klHblOpen.ts'

// a booking billed already is not billed a second time: its line invoices are connected to the sales invoice that is there
const row = { ff_id: 'a', ref: 'SAMPLE1', customer: 'Sample', line: null, since: '2026-12-20', days: 5, freight: 0, local: 3, other: 0 }, bill = (kinds, id = 'i1', ref = 'INV1') => ({ id, ref, kinds })
assert.deepEqual(salesNeed(row).make, { freight: 0, local: 3, other: 0 }, 'nothing is billed: make it'); assert.deepEqual(salesNeed({ ...row, billed: [bill(['freight'])] }).make, { freight: 0, local: 3, other: 0 }, 'the freight invoice does not cover the local ones')
{ const n = salesNeed({ ...row, billed: [bill(['local'])] }); assert.equal(n.make, null); assert.deepEqual([n.connect, n.on[0].ref], [3, 'INV1']) }
assert.deepEqual(salesNeed({ ...row, freight: 1, billed: [bill(['local'])] }), { make: { freight: 1, local: 0, other: 0 }, connect: 3, on: [{ id: 'i1', ref: 'INV1' }] }, 'the freight is still to be billed')
// a proforma that is there is the same bill on its way: no second one, nothing to do while the approvers have it, and an invoice goes before an older proforma
{ const pf = (o = {}) => ({ ...bill(['local'], 'p1', 'PF1'), proforma: true, waiting: false, ...o }), w = { ...row, billed: [pf({ waiting: true })] }
  assert.deepEqual([salesNeed({ ...row, billed: [pf()] }).make, salesNeed({ ...row, billed: [pf()] }).on[0].ref], [null, 'PF1']); assert.deepEqual([salesNeed(w).make, salesNeed(w).connect, toMakeNow([w, row]).length], [null, 0, 1]); assert.equal(toMakeNow([{ ...w, other: 1 }]).length, 1)
  assert.deepEqual(salesNeed({ ...row, billed: [pf(), bill(['local'])] }).on.map((x) => x.ref), ['INV1']) }
const facts = { today: '2026-12-25', me: { documents: false, accounts: true, containers: false, admin: false }, people: {}, dos: [], odex: [], jobs: [], releaseBl: [], freight: [], toMake: [], sentBack: [], boxes: [], usual: new Map(), passes: [], counts: [] }
const make = (r) => myWork({ ...facts, toMake: [r] })
{ const one = make({ ...row, billed: [bill(['local'])] }); assert.equal(one[0].title, 'Connect 3 line invoices to INV1'); assert.match(one[0].act.to, /tab=invoicing&connect=1$/); assert.doesNotMatch(one[0].act.to, /new=sales/) }
const doc = (id, kind, o = {}) => ({ id, kind, confirmed: true, sales: [], ...o })
assert.deepEqual(toConnect({ ...row, billed: [bill(['local'])] }, [doc('1', 'local'), doc('2', 'local', { sales: [{}] }), doc('3', 'local', { confirmed: false }), doc('4', 'freight'), doc('5', 'local', { same_as: 'X' }), doc('6', 'local')]), [{ kind: 'local', docs: ['1', '6'], on: [{ id: 'i1', ref: 'INV1' }] }])
assert.deepEqual(toConnect(row, [doc('1', 'local')]), [], 'nothing to connect to')
// a purchase kept without its type goes on a sales invoice that is there too: freight or local is said on the booking, no second sales invoice is asked for
{ const loose = { ...row, local: 0, other: 1, billed: [bill(['freight']), bill(['local'], 'i2', 'INV2')] }, n = salesNeed(loose)
  assert.deepEqual([n.make, n.connect, n.on.map((x) => x.ref)], [null, 1, ['INV1', 'INV2']]); assert.equal(make(loose)[0].title, 'Connect 1 purchase invoice to a sales invoice')
  assert.equal(salesNeed({ ...loose, billed: [] }).make.other, 1, 'nothing billed yet: make it'); assert.equal(salesNeed({ ...loose, ff_id: null }).make.other, 1, 'a vendor invoice of an NVOCC booking has its own types')
  const t = toType(loose, [doc('1', 'other'), doc('2', 'local'), doc('3', 'other', { sales: [{}] })]); assert.deepEqual([t.docs.map((d) => d.id), t.on.freight[0].ref, t.on.local[0].ref, t.on.other.length], [['1'], 'INV1', 'INV2', 2]); assert.equal(toType({ ...loose, billed: [] }, [doc('1', 'other')]), null)
  const read = (...names) => ({ file_name: 'x.pdf', inv: { charges: names.map((name) => ({ name })) } })
  assert.deepEqual([typeGuess(read('SEAFREIGHT', 'FUEL SURCHARGE')), typeGuess(read('TERMINAL HANDLING CHARGE')), typeGuess({ file_name: 'Carrier INV-1_local_x.pdf' }), typeGuess({ file_name: 'INV-1.pdf' })], ['freight', 'local', 'local', '']) }

// an unbilled booking names what its own proforma waits for, and opens that proforma
const pf = (state, parts = ['freight'], id = state) => ({ booking_id: 'b', invoice_id: id, ref: `PF-${id}`, parts, state }), unb = { booking_id: 'b', proforma: true, missing_part: 'freight' }
assert.equal(proformaNext(unb, undefined), undefined); assert.equal(proformaNext(unb, [pf('draft', ['local'])]), null, 'the proforma is for the other part: this one is still to be made')
for (const [state, title] of [['draft', /Send the proforma for approval/], ['waiting', /waiting for approval/], ['rejected', /sent back/], ['approved', /Waiting for payment/], ['old', /make its Tax Invoice/]]) assert.match(proformaNext(unb, [pf(state)]).title, title)
{ const two = { booking_id: 'b', kind: 'nvocc', missing_part: 'both' }
  assert.deepEqual([stillMissing(two, [pf('approved', ['local'])]), stillMissing(two, [pf('draft', ['local'])]), stillMissing(two, [pf('approved', ['local']), pf('waiting')]), stillMissing(two, undefined), stillMissing({ ...two, kind: 'freight' }, [pf('approved', ['local'])])], ['freight', 'both', 'both', 'both', 'both'], 'the freight is not forgotten while the local proforma waits for its money') }
assert.equal(proformaNext(unb, [pf('approved'), pf('draft')]).id, 'draft', 'the least advanced one is the work')
{ const f = { today: '2026-12-26', me: facts.me, people: {}, jobs: [], repairs: [], boxes: [], cuts: [], surrenders: [], detention: [], unbilled: [{ booking_id: 'b', ref: 'KLSAMPLE1', kind: 'nvocc', customer: 'S', sailed: '2026-12-20', days: 3, proforma: true, missing_part: 'freight' }] }
  assert.match(klWork({ ...f, proformas: [pf('draft')] })[0].to, /invoice=draft/); assert.equal(klWork(f)[0].title, 'Make the tax invoice once it is paid', 'without 4037 as before') }

// the DO desk never says "issue the DO" for a booking that has not arrived
assert.match(nvDoTurn([], { issued: false, arriving: true }).text, /arrived first/); assert.match(nvDoTurn([], { issued: false }).text, /DO/)

// Home uses the same word as the DO desk: on the ETA day or later the DO can be issued, before it the ship is still on its way
{ const job = (eta) => ({ id: eta, ref: 'KLSAMPLE2', dir: 'Import', customer: 'C', arrived: null, eta, do_no: null, held: false, needs: [], bls: [] }), w = (eta) => klWaiting({ today: '2026-12-26', customerAnswers: false, me: { ...facts.me, documents: false, accounts: true }, people: {}, jobs: [job(eta)], surrenders: [] })[0].sub
  assert.match(w('2026-12-27'), /arrived first/); assert.equal(w('2026-12-26'), 'Issue the DO') }

// Kinetic NVOCC: no Make button for somebody who cannot make the invoice; the House BL opens itself; the arrival notice names its step
const kl = { import: false, today: '2026-12-26', stage_no: 3, stage: 'Sailed', status: 'Open', steps: [], boxes: 5, ask: null, closed: false, held: false, cancelled: false, qty: 5, on_it: 5, etd: null, eta: null, arrival: null, cro: null, hbl: [], hbl_sent: null, hbl_ok: null, hbl_out: null, mbl_in: '2026-12-20', mbl: 'M', line: null,
  terms: 'Prepaid', agent_collects: false, waits: [{ key: 'local', part: 'money', detail: '', bl: true, do: true }], passes: [], line_do: null, do: null, do_marked: null, empties: { back: 0, last_day: null, late: 0 }, stops: [], open: [], admin: false }
const docs = new Set(['shipment', 'container', 'documents', 'do_desk', 'lifecycle', 'invoicing', 'hbl']), acc = new Set([...docs, 'bill'])
assert.equal(klMainAction(kl, acc).label, 'Make local invoice'); assert.notEqual(klMainAction(kl, docs)?.label, 'Make local invoice')
{ const x = klWhatIsLeft(kl, docs).find((r) => r.key === 'local'); assert.ok(!x.go); assert.match(x.sub, /Waiting for Accounts/) } assert.equal(klWhatIsLeft(kl, acc).find((r) => r.key === 'local').go.make, 'local')
assert.deepEqual([klMainAction({ ...kl, waits: [] }, docs).label, klMainAction({ ...kl, waits: [] }, docs).step], ['Make HBL draft', 'hbl_make'])
assert.equal(klWhatIsLeft({ ...kl, import: true, stage_no: 5, can: false }, docs).find((r) => r.key === 'can').step, 'lc_can_sent')
assert.match(klWhatIsLeft({ ...kl, stage_no: 7, waits: [], stops: ['the CRO is open'], open: ['the freight invoice was never made'] }, acc).find((r) => r.key === 'open').sub, /freight invoice was never made/, 'an invoice nobody made stays named after a release before payment')
const h = (id, status, role = 'House') => ({ id, role, status })
assert.deepEqual([hblToOpen([], 'hbl_make'), hblToOpen([], 'hbl_mark'), hblToOpen([h('1', 'Draft')], 'hbl_send'), hblToOpen([h('1', 'Draft'), h('2', 'Issued')], 'hbl_release'), hblToOpen([h('1', 'Draft'), h('2', 'Draft')], 'hbl_send'), hblToOpen([h('1', 'Cancelled'), h('m', 'Draft', 'Master')], 'hbl_make')], ['make', 'list', '1', '2', 'list', 'make'])
assert.equal(hblToOpen([], 'hbl_make', true), 'list', 'the booking has a House BL number already: the row asks which number to take')

// closed with an approved proforma: the Tax Invoice is what is left, not a second invoice
assert.equal(leftAfterClosing({ part: 'local', proforma: true, proforma_parts: ['local'] })[0].title, 'Tax Invoice not made'); assert.equal(leftAfterClosing({ part: 'local', proforma: false, proforma_parts: [] })[0].title, 'Local invoice not made')
// an ICD booking: the button carries the place's own name
{ const g = { import: true, sailed: true, arrived: true, pay: 'Pending', freight_missing: false, local_missing: false, do_on: null, do_skipped: false, do_in: false, boxes: 2, back: 0, last_day: null, closed_on: null, today: '2026-12-25' }
  assert.deepEqual(mainAction(g, { code: 'imp_cfs_out', name: 'ICD SAMPLE out', planned: null }, new Set(['container']), { hold: false, cancelled: false, locked: false }), { label: 'Enter ICD SAMPLE out dates', tab: 'container' }) }
assert.equal(latestUpdate('Import', [{ code: 'imp_cfs_in', on: '2026-12-22' }], [{ fpod_in_on: '2026-12-22' }], 1).text, 'Arrived at FPOD', 'an ICD booking never says CFS'); assert.equal(latestUpdate('Import', [{ code: 'imp_cfs_in', on: '2026-12-22' }], [], 1).text, 'Arrived at CFS')

// one word on Home and on MNR when a container is out and the release was never ticked
const box = (id, o) => ({ ff_id: id, ref: id, booking_type: 'Import', customer: '', line_name: '', pod: 'P', fpod: 'P', container_id: id, size_type: '20GP', port_in_on: '2026-12-12', free_ends_on: '2026-12-29', eta: '2026-12-12', ...o })
{ const r = emptyOffload([box('out', { cfs_out_on: '2026-12-20' }), box('tick', { cfs_out_on: '2026-12-20' }), box('in', {})], '2026-12-23', new Set(['tick'])).rows
  assert.deepEqual(r.map((x) => [x.ref, x.unticked]).sort(), [['in', false], ['out', true], ['tick', false]]) }
assert.equal(doText({ ff_id: 'x', do_received_on: null, do_released_on: null }, true), OUT_UNTICKED); assert.equal(doText({ ff_id: 'x', do_received_on: null, do_released_on: '2026-12-20' }, true), 'Released'); assert.equal(doText({ ff_id: 'x', do_received_on: null, do_released_on: null }), 'Not released')

// the MD's Release DO: a DO the line has not given asks for a reason too, paid or not
assert.match(releaseBlock('', null), /not received from the line yet/); assert.equal(releaseBlock('', '2026-12-20'), ''); assert.match(releaseBlock('The freight invoice is unpaid.', null), /line yet\. The freight/)
assert.match(releaseNeeds({ block: releaseBlock('', null), date: '2026-12-25', reason: '', today: '2026-12-25', doIn: null, needNote: false }), /10 letters/)
console.log('next steps: ok')
