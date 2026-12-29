// The lines beside the fields of an invoice: date, exchange rate, GST, quantity, no rate, and what is still needed (package 063)
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const js = ts.transpileModule(readFileSync(new URL('../../src/lib/invoiceHints.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { dateHint, rateHint, gstHint, zeroRate, boxesHint, startQty, stillNeeded } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))
const today = '2026-12-29'
// date: today, yesterday and 30 days ago are quiet; tomorrow, next year and 31 days ago are not
for (const d of [today, '2026-12-28', '2026-11-29', '']) assert.equal(dateHint(d, today), '', d)
assert.match(dateHint('2026-12-30', today), /in the future. Today is 29 Dec 2026/); assert.match(dateHint('2062-12-29', today), /future/); assert.equal(dateHint('2026-11-28', today), 'This date is 31 days ago.')
// a note against an invoice: not before it, the same day is right
const inv = { date: '2026-12-20', no: 'TEST-1' }
assert.equal(dateHint('2026-12-19', today, inv), 'This is before TEST-1, dated 20 Dec 2026.'); assert.equal(dateHint('2026-12-20', today, inv), '')
// exchange rate: at the bank rate and up to 5% over it is usual; below it, or far over it, is marked
const bank = { rate: 90, on: '2026-12-24' }
for (const [ex, warn] of [[0, false], [90, false], [92.5, false], [94.5, false], [95, true], [89.9, true], [8.5, true], [1.05, true], [850, true]]) assert.equal(rateHint(ex, bank, today).warn, warn, String(ex))
assert.equal(rateHint(0, bank, today).text, 'Bank rate 90 of 24 Dec'); assert.equal(rateHint(8.5, bank, today).text, 'Below the bank rate 90 of 24 Dec'); assert.equal(rateHint(99, bank, today).text, '10% above the bank rate 90 of 24 Dec'); assert.equal(rateHint(850, bank, today).text, 'Far above the bank rate 90 of 24 Dec')
assert.equal(rateHint(88, bank, '2027-01-20').warn, false, 'an old bank rate has moved'); assert.equal(rateHint(8.8, bank, '2027-01-20').warn, true); assert.equal(rateHint(90, null, today), null)
// GST: freight 5, the rest 18; nothing said on an export or an SEZ customer
const g = (name, gstRate, t = 'IGST', sez = false) => gstHint({ name, gstRate }, t, sez)
assert.equal(g('OCEAN FREIGHT (GST)', 5), ''); assert.match(g('OCEAN FREIGHT (GST)', 18), /Freight is 5%/); assert.equal(g('BL FEES', 18, 'CGST_SGST'), ''); assert.match(g('BL FEES', 100), /GST 100%. Usually 18%/); assert.match(g('BL FEES', 0), /No GST/)
assert.equal(g('BL FEES', 0, 'ZERO_RATED_LUT'), ''); assert.equal(g('BL FEES', 0, 'IGST', true), ''); assert.equal(g('REIMBURSEMENT OF DUTY', 0), ''); assert.equal(g('', 0), '')
// no rate
assert.equal(zeroRate({ name: 'BL FEES', rate: 0 }), true); assert.equal(zeroRate({ name: 'BL FEES', rate: 1 }), false); assert.equal(zeroRate({ name: '', rate: 0 }), false)
// containers: several freight lines are added up; by weight or day is not compared
const f = (qty, uom = 'NOS', name = 'OCEAN FREIGHT') => ({ name, qty, uom })
assert.equal(boxesHint([f(1)], 13), 'Booking has 13 containers'); assert.equal(boxesHint([f(3, '20GP'), f(10, '40HC')], 13), ''); assert.equal(boxesHint([f(1500, 'KGS')], 2), ''); assert.equal(boxesHint([f(1)], null), ''); assert.equal(boxesHint([f(1, 'NOS', 'BL FEES')], 2), ''); assert.equal(boxesHint([f(2)], 1), 'Booking has 1 container')
assert.equal(startQty(f(1), [], 2), 2); assert.equal(startQty(f(1), [f(1)], 2), 1, 'only the first freight line'); assert.equal(startQty(f(1, 'NOS', 'BL FEES'), [], 2), 1); assert.equal(startQty(f(1), [], null), 1)
// still needed
const ok = { party: true, lines: 1, tax: true, exMissing: false, usdLine: false, reason: false }
assert.deepEqual(stillNeeded(ok), []); assert.deepEqual(stillNeeded({ ...ok, party: false, tax: false, lines: 0, exMissing: true }), ['customer', 'at least one item']); assert.deepEqual(stillNeeded({ ...ok, tax: false, exMissing: true, reason: true }), ['state or GSTIN of the customer', 'exchange rate', 'reason for the note'])
console.log('invoice hints: all passed')
