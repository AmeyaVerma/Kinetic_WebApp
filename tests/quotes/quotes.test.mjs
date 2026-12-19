// Quote requests (SQL 1800): the sell-line maths, the freight figure the enquiry keeps, reply times, buy-rate matching and the
// buy-rate Excel reader. Plain assertions on pure functions; bundled and run by tests/quotes/run.mjs. No database.
import assert from 'node:assert/strict'
import { unitsOf, totalsByCurrency, freightOf, quoteProblems, durationLabel, replyTimes, matchBuyRates, tidyLines, nvoccDraftFrom } from '../../src/lib/quoteRequests.ts'
import { readBuySheet, readDate } from '../../src/lib/buyRateSheet.ts'

let n = 0; const ok = (l) => { n++; console.log('ok ', l) }
const boxes = [{ type: '20GP', n: 2 }, { type: '40HC', n: 1 }]
const lines = [
  { charge: 'THC at origin', basis: 'box', box: null, amount: 150, currency: 'INR' },
  { charge: 'Ocean freight', basis: 'box', box: '20GP', amount: 950, currency: 'USD' },
  { charge: 'Ocean freight', basis: 'box', box: '40HC', amount: 1400.5, currency: 'USD' },
  { charge: 'BL fee', basis: 'bl', box: null, amount: 3500, currency: 'INR' },
]
assert.equal(unitsOf(lines[0], boxes), 3); assert.equal(unitsOf(lines[1], boxes), 2); assert.equal(unitsOf(lines[3], boxes), 1); ok('units: all boxes, one type, per BL')
assert.deepEqual(totalsByCurrency(lines, boxes), [{ currency: 'USD', amount: 3300.5 }, { currency: 'INR', amount: 3950 }]); ok('totals per currency')
assert.equal(freightOf(lines).amount, 950); ok('freight figure: first per-box freight line, not THC (same rule as quote_freight_of)')
assert.equal(freightOf([lines[0]]).charge, 'THC at origin'); assert.equal(freightOf([lines[3]]), null); ok('freight figure: falls back to the first per-box line, none when only per BL')
assert.deepEqual(quoteProblems([], '', '2026-12-19'), ['at least one charge', 'a valid until date']); ok('send needs a charge and a date')
assert.deepEqual(quoteProblems([{ ...lines[1], amount: 0 }], '2026-12-18', '2026-12-19'), ['an amount above 0 on every line', 'a valid until date from today on']); ok('send refuses 0 and a past date')
assert.deepEqual(quoteProblems(lines, '2026-12-19', '2026-12-19'), []); ok('today is a valid date')
assert.equal(durationLabel(35), '35 min'); assert.equal(durationLabel(250), '4 h 10 min'); assert.equal(durationLabel(60 * 51), '2 d 3 h'); ok('waiting time labels')
const rt = replyTimes([
  { received_at: '2026-12-19T04:00:00Z', quoted_at: '2026-12-19T05:00:00Z', quoted_by_name: 'Chitra' },
  { received_at: '2026-12-19T04:00:00Z', quoted_at: '2026-12-19T04:30:00Z', quoted_by_name: 'Chitra' },
  { received_at: '2026-12-19T04:00:00Z', quoted_at: '2026-12-19T04:20:00Z', quoted_by_name: 'Sudarshan' },
  { received_at: '2026-12-19T04:00:00Z', quoted_at: null, quoted_by_name: null },
])
assert.deepEqual(rt, [{ name: 'Sudarshan', quoted: 1, avgMin: 20, maxMin: 20 }, { name: 'Chitra', quoted: 2, avgMin: 45, maxMin: 60 }]); ok('reply time per salesperson, fastest first, unquoted left out')
const rates = [
  { id: 'a', vendor_name: 'MSC', origin: 'Nhava Sheva (JNPT)', destination: 'Jebel Ali', equipment: '20GP', charge_code: null, rate: 450, currency: 'USD', valid_from: '2026-12-01', valid_to: '2026-12-31' },
  { id: 'b', vendor_name: 'ONE', origin: 'NHAVA SHEVA', destination: 'JEBEL ALI', equipment: '20GP', charge_code: null, rate: 400, currency: 'USD', valid_from: null, valid_to: '2026-12-18' },
  { id: 'c', vendor_name: 'CMA', origin: 'Nhava Sheva', destination: 'Jebel Ali', equipment: '40HC', charge_code: null, rate: 700, currency: 'USD', valid_from: null, valid_to: null },
  { id: 'd', vendor_name: 'HPL', origin: 'Nhava Sheva', destination: 'Jebel Ali', equipment: null, charge_code: null, rate: 430, currency: 'USD', valid_from: null, valid_to: null },
]
assert.deepEqual(matchBuyRates(rates, 'Nhava Sheva', 'Jebel Ali', '20GP', '2026-12-19').map((r) => r.id), ['d', 'a']); ok('buy rates: lane loosely, box type or any, valid today, cheapest first')
assert.deepEqual(tidyLines([{ charge: ' X ', basis: 'zzz', amount: '12.5', currency: 'GBP' }, { charge: '' }]), [{ charge: 'X', basis: 'box', box: null, amount: 12.5, currency: 'USD' }]); ok('lines read back safely')
const d = nvoccDraftFrom({ id: 'q1', direction: 'Import', customer_party_id: 'p1', customer_name: 'Acme', pol: 'Mersin', pod: 'Nhava Sheva', fpod: 'Nhava Sheva', containers: boxes, commodity: 'Rice' })
assert.equal(d.kind, 'nvocc'); assert.equal(d.quoteRequestId, 'q1'); assert.deepEqual(d.form.boxes, [{ type: '20GP', count: '2' }, { type: '40HC', count: '1' }]); assert.equal(d.form.fpod.name, ''); ok('convert: NVOCC draft carries the request and its boxes; FPOD left empty when same as POD')

assert.equal(readDate('05/01/2027'), '2027-01-05'); assert.equal(readDate('2027-1-5'), '2027-01-05'); assert.equal(readDate(''), null); assert.equal(readDate('31/13/2027'), undefined); ok('sheet dates: dd/mm/yyyy, ISO, blank, wrong')
const sh = readBuySheet(['Line or agent', 'POL', 'POD', 'Box type', 'Charge', 'Rate', 'Currency', 'Valid from', 'Valid to'], [
  ['MSC', 'Nhava Sheva', 'Jebel Ali', '20 gp', '', '1,250', 'usd', '01/01/2027', '31/01/2027'],
  ['', '', '', '', '', '', '', '', ''],
  ['ONE', 'Mundra', '', '40HC', '', '0', 'GBP', 'x', ''],
])
assert.equal(sh.rows.length, 1); assert.deepEqual(sh.rows[0], { vendor: 'MSC', pol: 'Nhava Sheva', pod: 'Jebel Ali', box: '20GP', charge: 'Ocean freight', rate: 1250, currency: 'USD', validFrom: '2027-01-01', validTo: '2027-01-31' }); ok('sheet: a good row, a blank row skipped')
assert.equal(sh.problems.length, 1); assert.ok(sh.problems[0].startsWith('Row 4: needs POD, a rate above 0, a valid from date it can read, USD, INR, EUR or AED')); ok('sheet: a bad row says what it needs')
assert.ok(readBuySheet(['Carrier', 'Origin', 'Destination', 'Equipment', 'Buy'], [['X', 'A', 'B', '20GP', '5']]).rows.length === 1); ok('sheet: other common column names')
assert.ok(readBuySheet(['Line', 'POL'], []).problems[0].includes('POD, Box type, Rate')); ok('sheet: missing columns named')
console.log(`quotes: ${n} checks passed`)
