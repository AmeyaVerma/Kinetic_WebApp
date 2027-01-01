import assert from 'node:assert/strict'
import { boxesOut, byPortFirst, croIssueProblem, croQtyNote, croValidNote, otherPort, sailedOffEtd } from '../../src/components/kinetic/klBookingRules.ts'
import { fleetByPort } from '../../src/pages/kinetic/klHome.ts'
import { positionReport } from '../../src/lib/klPositionReport.ts'
import { depotDisagrees } from '../../src/components/kinetic/fleet/fleetPlaces.ts'
import { MAP_GROUPS, MAP_GROUP_COLOR } from '../../src/components/kinetic/fleet/fleetMapData.ts'
import { boxesToAdd } from '../../src/components/kinetic/fleet/addBoxesList.ts'
import { containerNoProblem } from '../../src/lib/containerNo.ts'
import { highCost, readCost } from '../../src/lib/rksRepairs.ts'

// the CRO: plainly impossible values are refused, unusual ones are only said
const cro = { depotId: 'd', qty: 1, sizeGroup: '20GP', validUntil: '2026-12-31', freeDays: 7, releasedTo: 'TEST', surveyorId: 's', emptyYardId: 'y', today: '2026-12-20' }
assert.equal(croIssueProblem(cro), null)
assert.match(croIssueProblem({ ...cro, qty: 1.5 }), /whole number/)
assert.match(croIssueProblem({ ...cro, validUntil: '2030-12-31' }), /31\/12\/2030. Check the year/)
assert.equal(croQtyNote(5, 1), 'The booking is for 1 box. This CRO releases 5.'); assert.equal(croQtyNote(1, 1), null); assert.equal(croQtyNote(1, 2, 1), null); assert.equal(croQtyNote(1, 2, 2), 'The booking is for 2 boxes. With the CRO already out, this releases 3.'); assert.equal(croQtyNote(5, 0), null)
assert.match(croValidNote('2026-12-31', '2026-12-25'), /after the sailing date \(ETD 25\/12\/2026\)/); assert.equal(croValidNote('2026-12-25', '2026-12-25'), null); assert.equal(croValidNote('2026-12-31', null), null)
// boxes that left the depot took their seal with them; a swapped one did not stay on the booking
const box = (o) => ({ pickedAt: '2026-12-20', releaseReason: null, sizeGroup: '20GP', ...o })
assert.equal(boxesOut([box({}), box({ pickedAt: null }), box({ sizeGroup: '40RF' }), box({ releaseReason: 'swapped' })], '20GP'), 1)
assert.equal(boxesOut([box({ croId: 'here' }), box({ croId: 'there' })], '20GP', new Set(['there'])), 1)
{ const rows = fleetByPort([{ port: 'Nhava Sheva (INNSA)', group: 'Available' }, { port: 'JEBEL ALI', group: 'Available' }], [{ port: 'NHAVA SHEVA', need: 2 }, { port: 'Jebel Ali (AEJEA)', need: 1 }])
  assert.deepEqual(rows.map((r) => [r.port, r.available, r.need]), [['JEBEL ALI', 1, 1], ['NHAVA SHEVA', 1, 2]]) }

// ports, written in more than one way, are one place
assert.equal(otherPort('MUNDRA', 'Nhava Sheva (INNSA)'), true); assert.equal(otherPort('NHAVA SHEVA', 'Nhava Sheva (INNSA)'), false); assert.equal(otherPort(null, 'Mundra'), false)
assert.deepEqual(byPortFirst([{ containerNo: 'A', port: 'MUNDRA' }, { containerNo: 'C', port: 'NHAVA SHEVA' }, { containerNo: 'B', port: 'NHAVA SHEVA' }], 'Nhava Sheva').map((b) => b.containerNo), ['B', 'C', 'A'])
assert.equal(depotDisagrees('MUNDRA', 'TEST YARD', 'Uran'), true); assert.equal(depotDisagrees('BANDAR ABBAS', 'IRAN DEPOT - BND', 'Iran'), false); assert.equal(depotDisagrees('MUNDRA', 'TEST YARD', null), false)

// the sailed date against the ETD
assert.deepEqual(sailedOffEtd(['2026-12-10', null, '2026-12-08'], '2026-12-22'), { sailed: '2026-12-08', etd: '2026-12-22' })
assert.equal(sailedOffEtd(['2026-12-22'], '2026-12-22T00:00:00Z'), null); assert.equal(sailedOffEtd([undefined], '2026-12-22'), null)

// every state on the map has its own colour
{ const c = MAP_GROUPS.map((g) => MAP_GROUP_COLOR[g]); assert.equal(new Set(c).size, c.length) }

// the position report counts every box once, or says why not
{
  const b = (fleetStatus, port, sizeGroup = '20GP', depot = null) => ({ fleetStatus, port, sizeGroup, depot })
  const r = positionReport([b('available', 'NHAVA SHEVA'), b('damaged', 'MUNDRA'), b('on_vessel', 'BANDAR ABBAS', '40RF'), b('available', 'BANDAR ABBAS', '20GP', 'STAR MARINE - BND'), b('full_in', 'ICD TUMB'),
    b('available', null), b('off_hire', 'MUNDRA'), b('available', 'MUNDRA', '40HC'), b(null, 'MUNDRA')])
  const row = (l) => r.rows.find((x) => x.label === l)
  assert.equal(row('NSA').counts['MT:20HD'], 1); assert.equal(row('MUN').counts['MT:20HD'], 1); assert.equal(row('BND').counts['INTRANSIT:40RF'], 1); assert.equal(row('BND Star Marine').total, 1)
  assert.equal(row('ICD Tumb').counts['LOADED_IN_PORT:20HD'], 1); assert.equal(r.rows.at(-1).label, 'Place not known')
  assert.deepEqual([r.total.total, r.gone, r.otherSize, r.noState], [6, 1, 1, 1]); assert.equal(r.total.total, r.rows.reduce((s, x) => s + x.total, 0))
}

// Add boxes: a pasted list
{
  const got = boxesToAdd('CSQU3054383\ncsqu 305438-3, MSCU6639871 BAD1', new Set(['MSCU6639870']), containerNoProblem)
  assert.equal(got[0].problem, null); assert.equal(got[1].problem, 'Listed twice.'); assert.match(got[2].problem, /check digit/); assert.match(got[3].problem, /four letters/)
  assert.equal(boxesToAdd('CSQU3054383', new Set(['CSQU3054383']), containerNoProblem)[0].problem, 'Already in the fleet.')
}

// the repair cost: what is typed is never rewritten
assert.deepEqual(readCost('4500'), { cost: 4500, problem: null }); assert.equal(readCost('1,20,000.50').cost, 120000.5); assert.deepEqual(readCost(' '), { cost: null, problem: null })
for (const t of ['-500', '1.2.3', 'abc', '99999999999']) assert.ok(readCost(t).problem, t)
assert.equal(highCost(600000, 'INR'), true); assert.equal(highCost(600000, 'USD'), true); assert.equal(highCost(5000, 'USD'), false); assert.equal(highCost(null, 'INR'), false)
console.log('CRO, seals, fleet and repairs: all passed')
