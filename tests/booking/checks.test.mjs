// Booking checks said on the form (kr/074): transit, packages, NVOCC edit, loss for admins, same job, ports, BL words, vessels.   node tests/booking/checks.run.mjs
import assert from 'node:assert/strict'
import * as c from '../../src/lib/bookingChecks'
import { nvNeed, emptyNvForm } from '../../src/components/nvocc/nvoccRules'
const T = '2026-12-28'
// ETA far after ETD: said from 91 days, refused above 180
assert.equal(c.transitNote('2026-12-01', '2027-03-01'), null, '90 days is normal')
assert.match(c.transitNote('2026-12-01', '2027-03-02'), /91 days/)
assert.equal(c.transitProblem('2026-12-01', '2027-05-30'), null, '180 days is only said')
assert.match(c.transitProblem('2026-12-01', '2027-12-20'), /Check the year/)
assert.equal(c.transitNote('2026-12-01', '2027-12-20'), null, 'a refused date is not said twice')
assert.equal(c.transitProblem('', '2027-12-20'), null)
// packages
for (const ok of ['', '1', '1800', null]) assert.equal(c.packagesProblem(ok), null)
for (const bad of ['0', '-5', '1.5', '1,200', '12 cartons', 'abc']) assert.ok(c.packagesProblem(bad), bad)
for (const ok of ['500 cartons', '20', '1,200', '12.500 kg bags']) assert.equal(c.packagesProblem(ok, true), null, ok)
for (const bad of ['-5', '0', 'cartons', '1.5']) assert.ok(c.packagesProblem(bad, true), bad)
// cut-offs
assert.equal(c.legNotes({ etdOrigin: '2026-12-10', plannedSiCutoff: '2026-12-09T10:00', plannedCyCutoff: '2026-12-10T23:00' }).length, 0)
assert.match(c.legNotes({ etdOrigin: '2026-12-10', plannedVgmCutoff: '2026-12-12T10:00' })[0], /VGM cut-off/)
// NVOCC edit: only what changes is judged
const was = { etd: '2026-12-01', eta: '2026-12-20', packages: '0', vesselLegs: null, igmDate: '' }
assert.equal(c.nvEditProblem(was, { ...was, commodity: 'TILES' }, T), null, 'old 0 packages never stops another change')
assert.match(c.nvEditProblem(was, { ...was, packages: '-5' }, T), /Packages/)
assert.match(c.nvEditProblem(was, { ...was, measurementM3: -4 }, T), /measurement/)
assert.match(c.nvEditProblem(was, { ...was, igmDate: '2024-12-15' }, T), /IGM date/)
assert.equal(c.nvEditProblem(was, { ...was, igmDate: '2026-11-20' }, T), null, 'an IGM some days before the sailing happens in real life')
assert.match(c.nvEditProblem(was, { ...was, arrivalDate: '2026-11-20' }, T), /before the vessel sailed/)
assert.match(c.nvEditProblem(was, { ...was, vesselLegs: [{ etdOrigin: '2026-12-01', etaDestination: '2027-12-20' }] }, T), /Check the year/)
const old = { ...was, vesselLegs: [{ etdOrigin: '2026-12-01', etaDestination: '2027-12-20', voyageNo: 'A' }] }
assert.equal(c.nvEditProblem(old, { ...old, vesselLegs: [{ ...old.vesselLegs[0], voyageNo: 'B' }] }, T), null, 'an old odd date stays until it is changed')
// loss on a container
assert.equal(c.lossPerBox(1000, 900, 50), null)
assert.equal(c.lossPerBox(900, 1000), 100)
assert.equal(c.lossPerBox(1000, 980, 40), 20)
assert.equal(c.lossPerBox(null, 1000), null, 'no sell typed yet is no loss')
// ports
assert.ok(c.freightLane('Export', 'Turkey', 'India').pol)
assert.ok(c.freightLane('Import', 'India', 'China').pod)
assert.deepEqual(c.freightLane('Import', 'China', 'INDIA'), {})
assert.deepEqual(c.freightLane('Export', null, 'China'), {}, 'a port with no country is not judged')
assert.equal(c.directionOf('India', 'Turkey'), 'Export')
assert.equal(c.directionOf('China', 'IN'), 'Import')
assert.equal(c.directionOf('China', 'Iran'), '')
assert.equal(c.directionOf('India', 'India'), '')
// same job
assert.equal(c.sameJobDates('2026-12-10', { etd: '2026-12-17', made: null }, T), true)
assert.equal(c.sameJobDates('2026-12-10', { etd: '2026-12-18', made: '2026-12-28' }, T), false)
assert.equal(c.sameJobDates('', { etd: '2026-12-18', made: '2026-12-22T05:00:00Z' }, T), true)
assert.equal(c.sameJobDates('', { etd: null, made: '2026-12-01T05:00:00Z' }, T), false)
// BL words
const r = (...s) => s.map((status) => ({ status }))
assert.deepEqual(c.agreeWords(r('could not read', 'could not read'), 'They agree'), { text: 'Could not be read, check by eye', tone: 'warn' })
assert.deepEqual(c.agreeWords(r('match', 'match', 'could not read'), 'They agree'), { text: '2 fields agree, 1 could not be read', tone: 'warn' })
assert.deepEqual(c.agreeWords(r('match'), 'They agree'), { text: 'They agree', tone: 'ok' })
assert.equal(c.agreeWords(r('differs', 'could not read'), 'x').tone, 'bad')
// vessels
const v = [{ id: 1, name: 'LIBRA', imo: '', used: 0 }, { id: 2, name: 'Libra ', imo: '9137571', used: 0 }, { id: 3, name: 'LIBRA', imo: '', used: 2 }, { id: 4, name: 'VEGA', imo: '', used: 0 }]
assert.deepEqual(c.oneVesselPerName(v, (x) => x).map((x) => x.id), [3, 4])
assert.deepEqual(c.oneVesselPerName(v.slice(0, 2), (x) => x).map((x) => x.id), [2])
assert.deepEqual(c.oneVesselPerName([{ id: 1, name: 'A', imo: '1', used: 0 }, { id: 2, name: 'A', imo: '2', used: 3 }], (x) => x).map((x) => x.id), [1, 2], 'two IMO numbers are two ships')
// New NVOCC booking
const f = { ...emptyNvForm(T), packages: '-5', etd: '2026-12-01', eta: '2027-12-20' }
assert.ok(nvNeed('Containers and cargo', f, T).some((x) => /packages/.test(x)))
assert.ok(nvNeed('Route and vessel', f, T).some((x) => /180 days/.test(x)))
console.log('booking checks ok')
