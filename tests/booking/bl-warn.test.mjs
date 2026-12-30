// What a House BL is warned about before it goes out, and the IGM boxes. Run: node tests/booking/bl-warn.test.mjs
import { boxNames, numberApart, sharedBoxes, sharedText, sobNote, unusedHbl } from '../../src/lib/blWarn.ts'
import { igmDateNote, igmDateProblem, igmFiled, igmNoProblem } from '../../src/lib/igmDue.ts'
import { fleetType } from '../../src/lib/pdf/klBlCargo.ts'

let bad = 0, n = 0
const eq = (a, b, m) => { n++; if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }
const box = (no, gross) => ({ no, sizeType: '20GP', seal: 'S1', gross, pkgs: '1' })
const A = 'TEST1000001', B = 'TEST1000002', C = 'TEST1000003'
const booked = [box(A, '24000'), box(B, '24000'), box(C, '23720')]

// two BLs for the same boxes: nobody opened Container split, so each prints all of them
eq(sharedBoxes(booked, [{ no: 'BL1', status: 'Issued', boxes: booked }], booked), [{ no: 'BL1', status: 'Issued', out: true, boxes: [A, B, C] }], 'all three are on both')
eq(sharedBoxes([booked[0]], [{ no: 'BL1', status: 'Issued', boxes: booked.slice(1) }], booked), [], 'split: nothing is shared')
eq(sharedBoxes(booked, [{ no: 'BL1', status: 'Cancelled', boxes: booked }], booked), [], 'a cancelled BL carries nothing')
eq(sharedBoxes(booked, [{ no: 'D', status: 'Draft', boxes: booked }, { no: 'R', status: 'Released', boxes: booked }], booked).map((x) => [x.no, x.out]), [['R', true], ['D', false]], 'the BL that is out is named first')
eq(sharedBoxes([box(A, '10,000.000')], [{ no: 'BL1', status: 'Issued', boxes: [box(A, '14000')] }], booked), [], 'a part load: the two weights make up the container')
eq(sharedBoxes([box(A, '24000')], [{ no: 'BL1', status: 'Issued', boxes: [box('test 100000-1', '14000')] }], booked).length, 1, 'more than the container weighs, and the number typed another way')
eq(sharedBoxes([box(A, '')], [{ no: 'BL1', status: 'Issued', boxes: [box(A, '')] }], booked).length, 1, 'no weights: said')
eq(boxNames([A, B, C, 'TEST1000004']), `${A}, ${B} and 2 more`, 'a long list is cut')
eq(sharedText([{ no: 'BL1', status: 'Issued', out: true, boxes: [A] }]), `${A} is also on BL1 (Issued).`, 'the words')

// shipped on board date
const day = (no, d) => ({ no, d }), moved = [day(A, { gate_in: '2026-12-20', vessel_sailed: '2026-12-22' }), day(B, { gate_in: '2026-12-19', vessel_sailed: '2026-12-22' })]
eq(sobNote('2026-12-10', [A, B], moved, null), { text: 'Before the last container was gated in, 20/12/2026', use: '2026-12-22' }, 'before the gate-in')
eq(sobNote('2026-12-21', [A, B], moved, null), { text: 'The containers sailed on 22/12/2026', use: '2026-12-22' }, 'another day than the Sailed date')
eq(sobNote('2026-12-22', [A, B], moved, '2027-01-05'), null, 'the Sailed date itself, whatever the ETD')
eq(sobNote('', [A], moved, null), { text: 'The containers sailed on 22/12/2026', use: '2026-12-22' }, 'empty: the Sailed date is offered')
eq(sobNote('', [A], [], '2026-12-22'), null, 'empty and nothing known')
eq(sobNote('2026-12-10', [A], [], '2027-01-05'), { text: 'Before the sailing date on the booking, 05/01/2027', use: null }, 'not sailed: before the ETD')
eq(sobNote('2027-01-07', [A], [], '2027-01-05'), null, 'later than the ETD: the ship was late')
eq(sobNote('2026-12-10', [C], moved, null), null, 'containers of another BL do not count')

// the House BL number that is there already
eq(unusedHbl('KLBNDNSA000533', []), ['KLBNDNSA000533'], 'the number on the booking is offered')
eq(unusedHbl('KLBNDNSA000533, KLBNDNSA000534', ['KLBNDNSA000533']), ['KLBNDNSA000534'], 'one of two is used')
eq(unusedHbl('TO FOLLOW', []), [], 'not a number of ours'); eq(unusedHbl(null, []), [], 'none')
eq(numberApart('KLBNDNSA000533', ['KLBNDNSA000006']), 'KLBNDNSA000533', 'the booking prints another number than its BL')
eq(numberApart('KLSOHJEA000001', ['KLSOHJEA000000', 'KLSOHJEA000001']), null, 'one of the BLs carries it'); eq(numberApart('', ['X']), null, 'nothing on the booking')

// IGM
eq([igmNoProblem('1219365'), igmNoProblem(''), igmNoProblem(' 1219365 ')], [null, null, null], 'a number, and nothing yet')
eq(['abc', '12a4567', '01/01/2027', 'abc!!'].map((x) => !!igmNoProblem(x)), [true, true, true, true], 'words, a date')
eq([igmDateProblem('2026-12-28', '2026-12-28'), igmDateProblem('2026-12-29', '2026-12-28'), igmDateProblem('2020-01-01', '2026-12-28')].map(Boolean), [false, true, true], 'today is right, tomorrow and years ago are not')
eq(igmDateNote('2026-12-10', '2026-12-13'), 'Before the ship sailed (13/12/2026). Check the date.', 'before the sailing: said'); eq(igmDateNote('2026-12-14', '2026-12-13'), null, 'after it')
eq(igmFiled({ ticked: false, igmNo: '1219365' }), true, 'the number on the booking is the filing')

// size and type
eq([fleetType('40', '40RF'), fleetType('20', 'HD'), fleetType("40'", 'HC'), fleetType('20', null)], ['40RF', '20HD', '40HC', null], '40RF once, 20HD as it was')

if (bad) { console.error(`${bad} of ${n} failed`); process.exit(1) }
console.log(`BL warnings and IGM: ${n} passed`)
