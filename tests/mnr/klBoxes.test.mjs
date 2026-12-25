// Kinetic NVOCC containers (lib/klBoxes.ts) and what a final place is called (lib/finalPlace.ts). Run by tests/mnr/run.mjs.
import assert from 'node:assert/strict'
import { asGateBoxes, asGateCol, boxSteps, klBookings, klDateProblem, klLeftText, klMatches, KL_FILTERS, shownSteps } from '../../src/lib/klBoxes.ts'
import { readGateList } from '../../src/lib/containerDates.ts'
import { isIcd, placeWord } from '../../src/lib/finalPlace.ts'
import { portTeu } from '../../src/lib/portTeu.ts'
import { kineticFilters, rksFilters } from '../../src/lib/rksMnr.ts'

const T = '2026-12-26'
const imp = boxSteps('Import'), exp = boxSteps('Export', 2)
// order: the steps may be left out, equal ones come in either order, transhipment lies between
assert.equal(klDateProblem({ discharge: '2026-12-10' }, imp, 'empty_return', '2026-12-12', T), null, 'an empty comes back with no delivery date')
assert.match(klDateProblem({ discharge: '2026-12-10' }, imp, 'empty_return', '2026-12-09', T), /before Discharged 10\/12\/2026/)
assert.match(klDateProblem({ empty_return: '2026-12-09' }, imp, 'discharge', '2026-12-10', T), /after Empty back/)
assert.equal(klDateProblem({ cfs_out: '2026-12-12' }, imp, 'delivery', '2026-12-11', T), null, 'delivered before the CFS-out date is allowed')
assert.match(klDateProblem({}, imp, 'discharge', '2026-12-27', T), /not come yet/)
assert.match(klDateProblem({}, imp, 'discharge', '2016-12-20', T), /check the year/)
assert.equal(klDateProblem({ vessel_sailed: '2026-12-01', discharge: '2026-12-20' }, exp, 'tranship', '2026-12-10', T), null)
assert.match(klDateProblem({ vessel_sailed: '2026-12-01' }, exp, 'tranship', '2026-11-28', T), /before Sailed/)
assert.ok(!boxSteps('Export', 1).some((s) => s.key === 'tranship'))
assert.ok(shownSteps('Import', 1, [{ cfs_in: '2026-12-01' }]).some((s) => s.key === 'cfs_in') && !shownSteps('Import', 1, [{}]).some((s) => s.key === 'cfs_in'))

// the pasted gate list, with Kinetic's own check
const step = imp.find((s) => s.key === 'empty_return')
const boxes = [{ no: 'BEAU2108012', size: '20GP', d: { discharge: '2026-12-10' } }, { no: 'CMAU1239294', size: '20GP', d: { discharge: '2026-12-10', empty_return: '2026-12-20' } }]
const read = (t, yes = {}) => readGateList(t, asGateBoxes(boxes), imp.map(asGateCol), asGateCol(step), T, null, yes, (x, _c, c, d) => klDateProblem(x, imp, c.field, d, T))
assert.deepEqual(read('BEAU2108012 24-12-2026').map((l) => [l.state, l.id, l.date]), [['ready', 'BEAU2108012', '2026-12-24']])
assert.equal(read('BEAU2108012 27-12-2026')[0].state, 'fix', 'a future date')
assert.equal(read('BEAU2108012 01-12-2026')[0].state, 'fix', 'before the discharge')
assert.equal(read('CMAU1239294 21-12-2026')[0].state, 'replace')
assert.equal(read('BEAU2108021 24-12-2026')[0].meant, 'BEAU2108012', 'two figures swapped')

// one entry per booking, most urgent first
const row = (o) => ({ booking_id: o.ref, ref: 'A', closed: false, direction: 'Import', customer: 'C', vessel: null, line: null, pol: 'X', pod: 'Y', final: null, hbl_no: 'KLMTD1', mbl_no: null, etd: null, eta: null, legs: 1, cutoff: null, booked: 1, type: '20GP', stage_no: 5, stage: 'Arrived', held: false,
  ask: null, do_on: null, free_days: 14, free_checked: true, free_checked_by: null, line_free_days: null, container_id: 'x', no: 'N1', size: '20GP', seal: null, d: { discharge: '2026-12-10' }, back: false, back_on: null, old_erp: false, start: '2026-12-10', stop: null, used: 17, box_free: 14, waived: 0,
  last_day: '2026-12-23', left: 5, over: 0, line_last_day: null, line_left: null, customs: null, slip: true, ...o })
const list = klBookings([row({ ref: 'B1' }), row({ ref: 'B2', left: -3 }), row({ ref: 'B3', left: 2 }), row({ ref: 'B4', back: true, left: null }), row({ ref: 'B5', no: null, start: null, left: null, d: {} }), row({ ref: 'B6', free_checked: false, left: 9 })])
assert.deepEqual(list.map((b) => b.ref), ['B2', 'B3', 'B6', 'B1', 'B4', 'B5'])
const f = (id) => list.filter(KL_FILTERS.find((x) => x.id === id).test).map((b) => b.ref)
assert.deepEqual([f('over'), f('soon'), f('check'), f('nobox')], [['B2'], ['B3'], ['B6'], ['B5']])
assert.ok(list.find((b) => b.ref === 'B4').allBack && !list[0].allBack)
assert.deepEqual([klLeftText(-1), klLeftText(0), klLeftText(3), klLeftText(null)], ['1 day over', 'Last day today', '3 days left', ''])
assert.ok(klMatches(list[0], 'klmtd1') && !klMatches(list[0], 'zzz'))
// a gate slip is missed only once the empty is back, never on a container from the old ERP
assert.equal(klBookings([row({ ref: 'S', slip: false })])[0].noSlip.length, 0)
assert.equal(klBookings([row({ ref: 'S', slip: false, back: true, d: { discharge: '2026-12-10', empty_return: '2026-12-20' } })])[0].noSlip.length, 1)
assert.equal(klBookings([row({ ref: 'S', slip: false, back: true, old_erp: true, d: { empty_return: '2026-12-20' } })])[0].noSlip.length, 0)

// Hazira is a port, not an ICD
assert.ok(isIcd('ICD TUMB') && !isIcd('Hazira Port/Surat') && !isIcd(null))
assert.deepEqual([placeWord(['ICD TUMB', null]), placeWord(['ICD TUMB', 'Hazira Port/Surat']), placeWord([])], ['ICD', 'final place', 'ICD'])
const mb = (id, fpod) => ({ ff_id: id, booking_type: 'Import', container_id: id, container_no: id, size_type: '20GP', pod: 'Nhava Sheva', fpod, booking_containers: '1' })
const teu = portTeu([mb('1', 'ICD TUMB'), mb('2', 'Hazira Port/Surat'), mb('3', null)], T)
assert.deepEqual([teu.icd.teu, teu.onward.teu, teu.nhava.teu], [1, 1, 1])
// Kinetic freight keeps the gate slip filter, RKS does not
assert.ok(kineticFilters('Import').some((x) => x.id === 'eir') && !rksFilters('Import').some((x) => x.id === 'eir') && kineticFilters('Import').some((x) => x.id === 'notset'))
console.log('klBoxes: ok')
