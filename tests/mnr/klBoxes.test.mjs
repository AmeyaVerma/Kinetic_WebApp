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
const boxes = [{ no: 'TSTU1000019', size: '20GP', d: { discharge: '2026-12-10' } }, { no: 'TSTU2239292', size: '20GP', d: { discharge: '2026-12-10', empty_return: '2026-12-20' } }]
const read = (t, yes = {}) => readGateList(t, asGateBoxes(boxes), imp.map(asGateCol), asGateCol(step), T, null, yes, (x, _c, c, d) => klDateProblem(x, imp, c.field, d, T))
assert.deepEqual(read('TSTU1000019 24-12-2026').map((l) => [l.state, l.id, l.date]), [['ready', 'TSTU1000019', '2026-12-24']])
assert.equal(read('TSTU1000019 27-12-2026')[0].state, 'fix', 'a future date')
assert.equal(read('TSTU1000019 01-12-2026')[0].state, 'fix', 'before the discharge')
assert.equal(read('TSTU2239292 21-12-2026')[0].state, 'replace')
assert.equal(read('TSTU1000091 24-12-2026')[0].meant, 'TSTU1000019', 'two figures swapped')

// one entry per booking, most urgent first
const row = (o) => ({ booking_id: o.ref, ref: 'A', closed: false, direction: 'Import', customer: 'C', vessel: null, line: null, pol: 'X', pod: 'Y', final: null, hbl_no: 'KLMTD1', mbl_no: null, etd: null, eta: null, legs: 1, cutoff: null, booked: 1, type: '20GP', stage_no: 5, stage: 'Arrived', held: false,
  ask: null, do_on: null, free_days: 14, free_checked: true, clock: 't', free_src: 'standard', owed: null, line_free_days: null, container_id: 'x', no: 'N1', size: '20GP', seal: null, d: { discharge: '2026-12-10' }, back: false, back_on: null, old_erp: false, start: '2026-12-10', stop: null, used: 17, box_free: 14, waived: 0,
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

// the three free days, by container type (SQL 3571)
import { freeForCustomer, freeRows, freeSrcText, groupOfType, mixedDays } from '../../src/lib/klFreeDays.ts'
import { klCargo } from '../../src/lib/pdf/klBlCargo.ts'
const st = (d) => ({ d, s: d === null ? 'none' : 'standard' })
const fd = { '40 reefer': { label: "40' reefer", o_: 2, p: st(5), o: st(2), t: st(5) }, '20 dry': { label: "20' dry", o_: 1, p: st(5), o: st(5), t: st(14) } }
assert.deepEqual(freeRows(fd).map((r) => r.key), ['20 dry', '40 reefer'], 'in the order of the booking')
assert.deepEqual(['20GP', '20HD', '40RF', '40REF', '40RH', '40HC', '20RF', '40HC OT'].map(groupOfType), ['20 dry', '20 dry', '40 reefer', '40 reefer', '40 reefer', '40 dry', '20 reefer', '40 open top'])
assert.equal(freeForCustomer({ freeDays: fd }, 't'), "20' dry 14, 40' reefer 5")
assert.equal(freeForCustomer({ freeDays: fd }, 'p'), '5', 'one number when they are the same')
assert.equal(freeForCustomer({ freeDays: fd }, 'o', '40RF'), '2', 'a CRO says its own type')
assert.equal(freeForCustomer({ freeDays: { '40 dry': { label: "40' dry", t: st(null) } } }, 't'), 'To be confirmed')
assert.equal(freeForCustomer({ freeDaysDest: 14 }, 't'), 'To be confirmed', 'an old booking nobody has checked')
assert.equal(freeForCustomer({ freeDaysDest: 14, freeDaysCheckedAt: 'x' }, 't'), '14')
assert.equal(freeSrcText(st(null), "40' dry", 'SOHAR'), "Not set for 40' dry at SOHAR")
// the BL clause: word for word as before for one number, each type with its own when they differ
const bl = (x) => klCargo({ containers: [], pod: 'NHAVA SHEVA', freeDaysDest: 14, ...x }).clauses.join(' ')
assert.equal(bl({ freeDaysMixed: mixedDays({ freeDays: { '20 dry': fd['20 dry'] } }, 't') }), bl({}))
assert.match(bl({}), /^14 FREE DAYS TO DISCHARGE AT NHAVA SHEVA & THEREAFTER/)
assert.match(bl({ freeDaysMixed: mixedDays({ freeDays: fd }, 't') }), /^14 FREE DAYS FOR 20' DRY AND 5 FREE DAYS FOR 40' REEFER TO DISCHARGE AT NHAVA SHEVA/)
// the running clock of an export: a typed number that is checked, or a port clock, is not "to check"; a number not set on the clock we bill is
const ex = (o) => klBookings([row({ ref: 'E', direction: 'Export', d: { gate_out: '2026-12-10' }, ...o })])[0]
assert.ok(ex({ clock: 'p', free_checked: false, box_free: null, last_day: null, left: null }).notChecked && !ex({ clock: 'o', free_src: 'form', free_checked: true }).notChecked)
console.log('klFreeDays: ok')
