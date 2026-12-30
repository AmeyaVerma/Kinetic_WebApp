// RKS audit F64, F66, F88, F166, F171: the pure rules behind the booking package
import assert from 'node:assert/strict'
import { groupActivity, readable } from '../../src/lib/activity.ts'
import { bookingsSheet } from '../../src/lib/bookingsSheet.ts'
import { pdfText } from '../../src/lib/dsrDownload.ts'
import { netOverGross } from '../../src/lib/weights.ts'
import { isMoneyColumn } from '../../src/lib/exportRules.ts'
import { otherCompanyOf } from '../../src/lib/otherCompanyRef.ts'
import { moveWords, sourceProblem } from '../../src/lib/sailingDates.ts'
import { findsBooking } from '../../src/lib/simpleBookings.ts'

// F64
assert.match(netOverGross(119600, '97,240'), /cannot be more/)
assert.equal(netOverGross(119600, '1,19,600 kg'), null)
assert.equal(netOverGross(500, ''), null)
assert.equal(netOverGross(null, 100), null)

// F171
assert.equal(moveWords(3), '3 days later'); assert.equal(moveWords(-1), '1 day earlier'); assert.equal(moveWords(0), '')
assert.match(sourceProblem('', ''), /Choose/); assert.match(sourceProblem('Other', ' '), /Say where/); assert.equal(sourceProblem('Other', 'phone call'), null); assert.equal(sourceProblem("Line's website", ''), null)

// F88: a Kinetic number inside RKS is explained; its own number, or a wrong one, is simply not found
const co = [{ id: 'k', name: 'Kinetic Line' }]
assert.deepEqual(otherCompanyOf('KLF2627000006', 'RKS Global Logistics', co), { word: 'Kinetic', path: '/freight', company: co[0] })
assert.equal(otherCompanyOf('KLNVO2627000001', 'RKS Global Logistics', []).company, null)
assert.equal(otherCompanyOf('RKSF2627000001', 'RKS Global Logistics', co), null)
assert.equal(otherCompanyOf('hello', 'RKS Global Logistics', co), null)
assert.equal(pdfText('₹1,200 and ₹ 5'), 'Rs 1,200 and Rs 5')
assert.equal(pdfText('Mersin → Nhava Sheva, −500'), 'Mersin to Nhava Sheva, -500')

// F66: fields saved together are one entry; the same change on many containers is one line
const r = (o) => ({ id: 'x', at: '2026-12-24T10:00:00Z', who_id: 'c', who: 'C', kind: 'Container', ref: 'RKSF1', link: '/freight/1', before: null, after: '2026-12-23', what: 'x', ...o })
const g = groupActivity([r({ what: 'SAMU1000007: port out' }), r({ what: 'SAMU1000014: port out' }), r({ what: 'SAMU1000014: seal no.', after: 'S1' }), r({ at: '2026-12-25T10:00:00Z', kind: 'Booking', what: 'POL' })])
assert.equal(g.length, 2); assert.equal(g[0].kind, 'Booking')
assert.deepEqual(g[1].lines.map((l) => l.what), ['2 containers: port out', 'SAMU1000014: seal no.'])
assert.equal(readable('2026-12-24'), '24/12/2026'); assert.equal(readable('2026-12-24T10:00:00Z'), '24/12/2026'); assert.equal(readable('true'), 'Yes'); assert.equal(readable(null), '')

// F166: the list is found by the customer's reference and vessel; its Excel holds no money column
const b = { ref: 'RKSF2627000001', type: 'Import', containerNos: ['SAMU1000007'], hbl: 'H1', mbl: 'M1', lineBookingNo: '', theirRef: '', customerRef: 'PO 7781', customer: 'A', partyName: 'A', shipper: 'S', consignee: 'Bright LLP', line: 'L', agent: '', pol: 'Mersin', pod: 'Nhava Sheva', fpod: 'Nhava Sheva', vessel: 'SAMPLE STAR', voyage: '12E', etd: '2026-12-04T00:00:00Z', eta: null, sizeType: '1 × 20GP', containers: 1 }
for (const q of ['po7781', 'star 12e', 'bright', '1000007', '']) assert.equal(findsBooking(b, q), true, q)
assert.equal(findsBooking(b, 'nothing'), false)
const s = bookingsSheet([b], { list: 'All', search: 'star', filters: ['Import'], status: () => 'Sailed', next: () => 'File on Odex', today: '2026-12-25' })
assert.equal(s.rows[0].length, s.cols.length)
assert.equal(s.rows[0][s.cols.findIndex((c) => c.label === 'ETD (POL)')], '04/12/2026')
assert.equal(s.rows[0][s.cols.findIndex((c) => c.label === 'Final port')], '')
assert.equal(s.cols.some((c) => isMoneyColumn(c.label)), false)
console.log('bookingWork ok')
