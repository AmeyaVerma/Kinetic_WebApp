// Mockup 7 (24 Dec): one date for many containers and the pasted gate list; F121, F183: free days not set, all empties back, no EIR on RKS.
import assert from 'node:assert/strict'
import { LAST_DAY, dateProblem, lineDate, readGateList } from '../../src/lib/containerDates.ts'
import { allBack, dailyList, daysNotSet, groupBookings, rksFilters } from '../../src/lib/rksMnr.ts'

const today = '2026-12-26'
const cols = [['port_in_on', 'discharged_on', 'Port in'], ['port_out_on', 'port_out_on', 'Port out'], ['cfs_out_on', 'cfs_out_on', 'CFS out'], ['empty_return_on', 'empty_dropoff_on', 'Empty return']].map(([key, field, label]) => ({ key, field, label }))
const back = cols[3], out = cols[1]
const box = (no, o = {}) => ({ ff_id: 'f', ref: 'R', booking_type: 'Import', container_id: `id-${no}`, container_no: no, port_in_on: '2026-12-21', port_out_on: '2026-12-22', cfs_out_on: '2026-12-23', empty_return_on: null, clock_from: '2026-12-21', free_ends_on: null, days_left: null, over_days: null, ...o })
const boxes = [box('SAMU1000017'), box('SAMU1000022'), box('SAMU1000038'), box('SAMU1000043', { empty_return_on: '2026-12-24' }), box('SAMU1000059')]

// dates: day first, never the US order
assert.equal(lineDate('  26-12-2026'), '2026-12-26'); assert.equal(lineDate('26/12/26'), '2026-12-26'); assert.equal(lineDate('26.12.2026 14:30'), '2026-12-26')
assert.equal(lineDate('26-Dec-2026'), '2026-12-26'); assert.equal(lineDate('2026-12-26'), '2026-12-26'); assert.equal(lineDate('26 December 2026'), '2026-12-26')
assert.equal(lineDate('12-26-2062'), '', 'month 26 is no date'); assert.equal(lineDate('31-11-2026'), ''); assert.equal(lineDate('no date'), null)

// out of order and years away are stopped; old dates are allowed
assert.match(dateProblem(boxes[0], cols, back, '2026-12-20', today), /before CFS out 23\/12\/2026/)
assert.match(dateProblem(boxes[0], cols, out, '2026-12-25', today), /after CFS out/)
assert.match(dateProblem(boxes[0], cols, back, '2062-12-26', today), /too far away/); assert.match(dateProblem(boxes[0], cols, back, '1026-12-26', today), /too far away/)
assert.equal(dateProblem(boxes[0], cols, back, '2026-12-23', today), null, 'the same day is fine')
assert.equal(dateProblem(box('X', { port_in_on: null, port_out_on: null, cfs_out_on: null }), cols, back, '2026-02-01', today), null, 'an old date is fine')
assert.equal(dateProblem(boxes[0], cols, LAST_DAY, '2027-03-30', today), null, 'the last day may lie further ahead'); assert.match(dateProblem(boxes[0], cols, LAST_DAY, '2062-01-03', today), /too far/)

// the mockup's own list
const mock = 'SAMU1000017  26-12-2026\nSAMU1000022\t26-12-2026\nSAMU1000083  26-12-2026\nSAMU1000059  12-26-2062'
const g = readGateList(mock, boxes, cols, back, today, null)
assert.deepEqual(g.map((l) => l.state), ['ready', 'ready', 'meant', 'fix'])
assert.equal(g[2].meant, 'SAMU1000038'); assert.match(g[2].why, /Did you mean SAMU1000038/); assert.equal(g[3].why, 'The date cannot be right'); assert.equal(g[3].date, null)
const g2 = readGateList(mock, boxes, cols, back, today, null, { SAMU1000083: 'SAMU1000038' })
assert.equal(g2[2].state, 'ready'); assert.equal(g2[2].id, 'id-SAMU1000038')
// a date already there is replaced only after a yes; the same date is no change; twice, unknown and undated lines are stopped
const g3 = readGateList('SAMU1000043 25-12-2026\nSAMU1000017 26-12-2026\nsamu 100001-7 26-12-2026\nMSCU7654321 26-12-2026\nSAMU1000022', boxes, cols, back, today, null)
assert.deepEqual(g3.map((l) => l.state), ['replace', 'ready', 'fix', 'fix', 'fix']); assert.equal(g3[0].why, 'Has 24/12/2026 now'); assert.equal(g3[2].why, 'Twice in the list'); assert.equal(g3[3].why, 'Not on this booking')
assert.equal(readGateList('SAMU1000043 25-12-2026', boxes, cols, back, today, null, { 'replace:SAMU1000043': '1' })[0].state, 'ready')
assert.equal(readGateList('SAMU1000043 24-12-2026', boxes, cols, back, today, null)[0].state, 'same')
// numbers alone take the date typed above; a wrong number is never guessed as one that is on the list itself
assert.deepEqual(readGateList('SAMU1000017\nSAMU1000022', boxes, cols, back, today, '2026-12-26').map((l) => [l.state, l.date]), [['ready', '2026-12-26'], ['ready', '2026-12-26']])
assert.equal(readGateList('SAMU1000038 26-12-2026\nSAMU1000083 26-12-2026', boxes, cols, back, today, null)[1].state, 'fix')
assert.deepEqual(readGateList('Gate list of 26-12-2026\n\nRegards', boxes, cols, back, today, null), [], 'headings are not lines')

// MNR list
const rows = [...boxes, { ...box('SAMU2', { empty_return_on: '2026-12-24' }), ff_id: 'g', ref: 'DONE' }, { ...box('SAMU3', { free_ends_on: '2026-12-25', days_left: -1, over_days: 1 }), ff_id: 'h', ref: 'LATE' }, { ...box('SAMU4', { free_ends_on: '2026-12-28', days_left: 2, over_days: 0 }), ff_id: 'k', ref: 'SOON' }]
const list = groupBookings(rows, today), by = Object.fromEntries(list.map((b) => [b.ref, b]))
assert.ok(daysNotSet(boxes[0])); assert.ok(!daysNotSet(boxes[3]), 'back: nothing to count'); assert.ok(!daysNotSet(box('Y', { clock_from: null })), 'not here yet')
assert.equal(by.R.nNotSet, 4); assert.deepEqual(list.map((b) => b.ref), ['LATE', 'R', 'SOON', 'DONE'], 'free days not set stands right after the late ones')
assert.ok(allBack(by.DONE)); assert.ok(!allBack(by.R))
const ids = rksFilters('Import').map((f) => f.id)
assert.ok(!ids.includes('eir')); assert.equal(ids[ids.indexOf('soon') + 1], 'notset'); assert.equal(list.filter(rksFilters('All').find((f) => f.id === 'notset').test).length, 1)
assert.ok(dailyList(list, today, false).some((d) => d.section === 'Free days not set')); assert.ok(!dailyList(list, today, false).some((d) => d.section === 'EIR missing')); assert.ok(dailyList(list, today).some((d) => d.section === 'EIR missing'))
console.log('mnr dates and gate list: all checks passed')
