// Package 069 (28 Dec): weights, seals and packages that cannot be right; a container list pasted from Excel; an empty return typed for a later day.
import assert from 'node:assert/strict'
import { averageDoubt, packagesProblem, sealElsewhere, typedNumber, vgmProblem, weightDoubts, weightProblem } from '../../src/lib/boxChecks.ts'
import { knownType, numbersOnly, pasteIntoDetails, planPaste, readBoxList } from '../../src/lib/containerPaste.ts'
import { askedStep, klDateDoubts, boxSteps } from '../../src/lib/klBoxes.ts'
import { allBack, boxStage, groupBookings, isBack, leftTone, plannedBack } from '../../src/lib/rksMnr.ts'
import { readClock } from '../../src/lib/clock.ts'
import { emptyOffload } from '../../src/lib/emptyOffload.ts'

// numbers as typed
assert.deepEqual(['1,515', ' 20 000 kg', '', 'abc', '-5', '12.5'].map(typedNumber), [1515, 20000, null, NaN, -5, 12.5])
// refused: no container can weigh this
for (const v of ['-20', '0', 'abc', '250000', '99999']) assert.ok(weightProblem(v), v)
for (const v of ['', '18000', '30,480', '48000']) assert.equal(weightProblem(v), null, v)
assert.match(vgmProblem('100'), /less than an empty container/)
assert.match(vgmProblem('99999'), /more than any container/)
assert.equal(vgmProblem('24330'), null)
for (const v of ['-20', 'abc', '1.5', '9999999']) assert.ok(packagesProblem(v), v)
for (const v of ['', '0', '1,515', '400']) assert.equal(packagesProblem(v), null, v)
// amber: possible, and usually a slip
assert.deepEqual(weightDoubts({ type: '20GP', gross: '18000', vgm: '20400' }), [])
assert.match(weightDoubts({ type: '20GP', gross: '31000' })[0], /30,480 kg, the usual most for a 20 ft/)
assert.deepEqual(weightDoubts({ type: '40FR', gross: '31000', plate: 45000 }), [])
assert.match(weightDoubts({ type: '20GP', gross: '16825', vgm: '2000' })[0], /below the gross/)
assert.match(weightDoubts({ type: '40HC', gross: '8000', vgm: '26000' })[0], /18,000 kg above the gross/)
assert.match(averageDoubt('250000', '5', '20GP'), /50,000 kg in each of 5/)
assert.equal(averageDoubt('100000', '5', '20GP'), null)
assert.equal(averageDoubt('', '5'), null)
// one seal, one container
const S = [{ id: 'a', name: 'AAAU1', seal: 'SL 001', custom: 'C1' }, { id: 'b', name: 'BBBU2', seal: '', custom: '' }]
assert.match(sealElsewhere(S, 'b', 'seal', 'sl001'), /already on AAAU1/)
assert.equal(sealElsewhere(S, 'a', 'seal', 'SL001'), null)
assert.equal(sealElsewhere(S, 'b', 'custom', 'SL001'), null)

// Excel with headings, in the sender's own order; the total line and the heading are not containers
const N = ['CSQU3054383', 'MSCU1234566', 'TEMU0200196']
const xl = `Sr\tSeal no\tContainer No.\tSize\tNet Wt\tGross Wt\tPkgs\n1\tsl1\tCSQU 305438 3\t20 GP\t17,000\t17,500.5\t1,515\n2\tsl2\tMSCU-1234566\t40HC\t\t20000\t400\nTOTAL\t\t\t\t\t37500\t1915`
const a = readBoxList(xl)
assert.deepEqual(a.map((b) => [b.no, b.type, b.seal, b.packages, b.net, b.gross, b.problem]), [[N[0], '20 GP', 'SL1', '1515', '17000', '17500.5', null], [N[1], '40HC', 'SL2', '400', '', '20000', null]])
// no headings: number, type, seal, packages, net, gross, with tabs or spaces
assert.deepEqual(readBoxList(`${N[0]}\t20GP\tSL9\t100\t18000\t18400`).map((b) => [b.type, b.seal, b.packages, b.net, b.gross])[0], ['20GP', 'SL9', '100', '18000', '18400'])
assert.deepEqual(readBoxList(`${N[0]} SL9 100 18400`).map((b) => [b.type, b.seal, b.packages, b.net, b.gross])[0], ['', 'SL9', '100', '', '18400'])
// a Customer column is not a custom seal, and a seal that looks like a container number stays a seal
assert.deepEqual(readBoxList(`Container No\tCustomer\tCustoms Seal\tSeal No\tGross Wt\n${N[0]}\tTEST CO\tC77\tMAEU1234567\t18000`).map((b) => [b.no, b.custom, b.seal, b.gross, b.problem]), [[N[0], 'C77', 'MAEU1234567', '18000', null]])
// numbers alone, however they are parted
for (const t of [N.join('\n'), N.join(' '), N.join(', '), N.join('\t')]) { const l = readBoxList(t); assert.deepEqual(l.map((b) => b.no), N, t); assert.ok(numbersOnly(l)) }
// a wrong line is told, not dropped and not guessed
const w = readBoxList(`CSQU3054384\n${N[1]}\n${N[1]}\n${N[2]}\tSL1\t-4\t\t18000`)
assert.equal(w.length, 4); assert.ok(w[0].problem && w[2].problem && w[3].problem); assert.equal(w[1].problem, null)
assert.match(readBoxList(`${N[0]}\tSL\t10\t20000\t18000`)[0].problem, /above gross/)
assert.equal(knownType("20' GP", ['20GP', '40HC']), '20GP'); assert.equal(knownType('XX', ['20GP']), '')

// where they go: blanks first; a number that is there is only replaced when asked
const rows = [{ id: '1', no: 'OLDU0000001', type: '20GP' }, { id: '2', no: null, type: '20GP' }, { id: '3', no: null, type: '40HC' }]
const L = readBoxList(`${N[0]}\t40HC\tS1\n${N[1]}\t20GP\tS2\n${N[2]}\t20GP\tS3`)
assert.deepEqual(planPaste(L, rows).map((p) => [p.id, p.was]), [['3', null], ['2', null], [null, null]])
assert.deepEqual(planPaste(L, rows, 0, true).map((p) => [p.id, p.was]), [['1', 'OLDU0000001'], ['2', null], ['3', null]])
assert.deepEqual(planPaste(readBoxList(`${N[0]}\n${N[1]}`), [{ id: '1', no: N[1], type: null }, { id: '2', no: null, type: null }]).map((p) => p.id), ['2', '1'])
const E = { containerNo: '', sealNo: '', noOfPkgs: '', netWeight: '', grossWeight: '' }
assert.deepEqual(pasteIntoDetails([{ ...E, containerNo: 'X' }, E], readBoxList(`${N[0]}\tSL1\t10\t\t18000\n${N[1]}`), E).map((d) => [d.containerNo, d.sealNo, d.noOfPkgs, d.grossWeight]), [['X', '', '', ''], [N[0], 'SL1', '10', '18000.00'], [N[1], '', '', '']])

// an empty return typed for a later day is a plan: the container is still out and its days run on
const today = '2026-12-28'
const box = (id, back, o = {}) => ({ ff_id: 'f', ref: 'R', booking_type: 'Import', container_id: id, container_no: id, port_in_on: '2026-12-10', port_out_on: '2026-12-11', cfs_out_on: null, empty_return_on: back, free_ends_on: '2026-12-24', days_left: -4, over_days: 4, eta: '2026-12-09', ...o })
assert.equal(isBack(box('a', '2026-12-28'), today), true); assert.equal(isBack(box('a', '2026-12-29'), today), false)
assert.equal(plannedBack(box('a', '2027-01-03'), today), '2027-01-03'); assert.equal(plannedBack(box('a', '2026-12-20'), today), null)
assert.equal(boxStage(box('a', '2027-01-03'), today), 'Out of port'); assert.equal(boxStage(box('a', '2026-12-20'), today), 'Empty back')
assert.equal(leftTone(box('a', '2027-01-03'), today), 'red')
const g = groupBookings([box('a', '2027-01-03'), box('b', '2026-12-20')], today)[0]
assert.equal(allBack(g, today), false); assert.equal(g.tone, 'red'); assert.equal(g.worst.container_id, 'a')
assert.deepEqual(emptyOffload([box('a', '2027-01-03'), box('b', '2026-12-20')], today).rows.map((r) => [r.nBooked, r.nOffloaded, r.nBalance]), [[2, 1, 1]])

// Kinetic NVOCC: a line of words, never a stop
const steps = boxSteps('Import')
assert.deepEqual(klDateDoubts([{ no: 'K1', d: { discharge: '2026-12-15', delivery: '2026-12-16' } }], steps, '2026-12-13'), [])
assert.match(klDateDoubts([{ no: 'K1', d: { discharge: '2026-12-01' } }, { no: 'K2', d: { discharge: '2026-12-01' } }], steps, '2026-12-13T00:00:00')[0], /Discharged 01\/12\/2026 is before the ETD 13\/12\/2026 on K1, K2/)
assert.match(klDateDoubts([{ no: 'K1', d: { delivery: '2026-12-16' } }], steps, null)[0], /does not show it as landed or back/)
assert.deepEqual(klDateDoubts([{ no: 'K1', d: { delivery: '2026-12-16', port_in: '2026-12-15' } }, { no: 'K2', d: { empty_return: '2026-12-16' }, old: true }], steps, null), [])
// a time as people type it
assert.deepEqual(['14:30', '1430', '14.30', '9', '930', '2:30 pm', '12 am', '', '25:00', '12:61', 'noon', '13 pm'].map(readClock), ['14:30', '14:30', '14:30', '09:00', '09:30', '14:30', '00:00', '', null, null, null, null])
// "Enter date" opens the bar on the date it asks for
assert.deepEqual(['Did it sail? Enter the Sailed date.', 'Has it arrived? Enter the Discharged date.', 'Enter gate-in dates', 'Enter dates', null].map(askedStep), ['vessel_sailed', 'discharge', 'gate_in', null, null])
for (const k of ['vessel_sailed', 'discharge']) for (const d of ['Import', 'Export']) assert.ok(boxSteps(d).some((s) => s.key === k), `${d} has ${k}`)
console.log('boxList: ok')
