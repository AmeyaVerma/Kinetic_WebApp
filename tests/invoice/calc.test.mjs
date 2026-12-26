// Invoicing spec section 11: the five tax cases, plus amount in words and round-off. Pure maths, no database.
import assert from 'node:assert/strict'
import { taxContextFor, calcLine, calcTotals, inrStatement, amountInWords, summaryByRate, money, noteNeedsReason, r2 } from '../../src/lib/invoiceCalc.ts'

const line = (o = {}) => ({ key: 'a', itemId: null, name: 'x', sac: null, narration: '', qty: 1, uom: 'NOS', currency: 'INR', exRate: 1, rate: 1000, discount: 0, gstRate: 18, source: 'typed', validTo: null, ...o })

// 1. Maharashtra customer -> CGST + SGST, 9% each
let ctx = taxContextFor({ gstin: '27AAOCR7670N1ZE' })
assert.equal(ctx.type, 'CGST_SGST'); assert.equal(ctx.placeOfSupply, 'Maharashtra')
let t = calcTotals([line()], 'INR', ctx.type)
assert.deepEqual([t.taxable, t.cgst, t.sgst, t.igst, t.grand], [1000, 90, 90, 0, 1180])

// 2. Other state -> IGST (the mockup's Gujarat sample: 131,350 taxable, 23,643 IGST, 154,993 total)
ctx = taxContextFor({ gstin: '24AAAAA0000A1Z5' })
assert.equal(ctx.type, 'IGST'); assert.equal(ctx.placeOfSupply, 'Gujarat'); assert.equal(ctx.chip, 'IGST · outside Maharashtra')
const mock = [line({ rate: 7500 }), line({ qty: 5, rate: 22000 }), line({ qty: 5, rate: 2000 }), line({ qty: 5, rate: 600 }), line({ qty: 5, rate: 170 })]
t = calcTotals(mock, 'INR', 'IGST')
assert.deepEqual([t.taxable, t.igst, t.grand], [131350, 23643, 154993])
assert.equal(amountInWords(t.grand), 'One Lakh Fifty-Four Thousand Nine Hundred Ninety-Three Rupees Only')

// 3. Overseas customer -> zero-rated export, no tax
ctx = taxContextFor({ country: 'United Arab Emirates' })
assert.equal(ctx.type, 'ZERO_RATED_LUT'); assert.equal(ctx.placeOfSupply, 'Outside India')
t = calcTotals([line()], 'INR', ctx.type)
assert.deepEqual([t.tax, t.grand], [0, 1000])

// 4. A USD line on an INR invoice converts at the TYPED rate; original rate is kept
const usd = line({ currency: 'USD', exRate: 83.5, rate: 100 })
const c = calcLine(usd, 'INR', 'IGST')
assert.equal(c.amount, 8350); assert.equal(c.igst, 1503)
assert.equal(calcLine(line({ currency: 'INR', exRate: 99 }), 'INR', 'IGST').amount, 1000) // same currency: rate ignored

// 5. 5% and 18% items on one invoice -> two rows in the tax summary (the sample: 85,000 at 5%, 117,500 at 18%)
const sample = [line({ rate: 85000, gstRate: 5 }), line({ qty: 5, rate: 22000, gstRate: 18 }), line({ rate: 7500, gstRate: 18 })]
t = calcTotals(sample, 'INR', 'IGST')
assert.deepEqual([t.taxable, t.igst, t.roundOff, t.grand], [202500, 25400, 0, 227900])
assert.deepEqual(summaryByRate(sample, 'INR', 'IGST').map((s) => [s.rate, s.taxable, s.igst]), [[5, 85000, 4250], [18, 117500, 21150]])
assert.equal(amountInWords(227900), 'Two Lakh Twenty-Seven Thousand Nine Hundred Rupees Only')

// Round-off to the nearest rupee, and discount
t = calcTotals([line({ rate: 100.4, gstRate: 0 })], 'INR', 'IGST')
assert.deepEqual([t.roundOff, t.grand], [-0.4, 100])
t = calcTotals([line({ rate: 1000, discount: 100 })], 'INR', 'IGST')
assert.deepEqual([t.taxable, t.igst], [900, 162])
// No GSTIN: the party's state decides; neither: refused
assert.equal(taxContextFor({ state: 'Gujarat' }).type, 'IGST')
assert.equal(taxContextFor({ state: 'Maharashtra' }).type, 'CGST_SGST')
assert.equal(taxContextFor({}).ok, false)
assert.equal(money(227900), '227,900.00')
assert.equal(amountInWords(12.5, 'INR'), 'Twelve Rupees and Fifty Paise Only')
// RKS: discount is a percentage (0 to 100, two decimals) and the amount is worked out from it
const pct = calcLine(line({ rate: 1000, discountPct: 10 }), 'INR', 'CGST_SGST')
assert.equal(pct.amount, 1000); assert.equal(pct.taxable, 900); assert.equal(pct.cgst, 81)
assert.equal(calcLine(line({ rate: 1000, discountPct: 12.345 }), 'INR', 'IGST').taxable, 876.5)
assert.equal(calcLine(line({ rate: 1000, discountPct: 250 }), 'INR', 'IGST').taxable, 0)
assert.equal(calcLine(line({ rate: 1000, discountPct: -5 }), 'INR', 'IGST').taxable, 1000)
// 6. RKS USD invoice (A14): amounts stay in USD, GST is stated in INR at the ONE typed rate (INR per USD)
const u = [line({ currency: 'USD', rate: 1000, qty: 2 }), line({ currency: 'USD', rate: 100, discountPct: 10 })]
let s6 = inrStatement(u, 'USD', 'IGST', 83.5)
// taxable USD 2000 + 90 = 2090 -> INR: 167,000.00 + 7,515.00 ; IGST 18% on each line's rupee value: 30,060.00 + 1,352.70
assert.deepEqual([s6.taxable, s6.igst, s6.cgst, s6.sgst, s6.total], [174515, 31412.7, 0, 0, 205927.7])
assert.equal(inrStatement(u, 'USD', 'IGST', 90).taxable, 188100) // a different typed rate changes every figure
s6 = inrStatement(u, 'USD', 'CGST_SGST', 83.5)
assert.deepEqual([s6.igst, s6.cgst, s6.sgst], [0, 15706.35, 15706.35])
s6 = inrStatement(u, 'USD', 'ZERO_RATED_LUT', 83.5)
assert.deepEqual([s6.tax, s6.total], [0, 174515]) // zero-rated export: no GST
// an INR invoice ignores any rate
s6 = inrStatement([line()], 'INR', 'IGST', 0)
assert.deepEqual([s6.taxable, s6.igst, s6.total], [1000, 180, 1180])
// the rupee GST agrees with the USD GST at the same rate (to the paisa, per line)
const usdT = calcTotals(u, 'USD', 'IGST')
assert.ok(Math.abs(inrStatement(u, 'USD', 'IGST', 83.5).igst - usdT.igst * 83.5) < 0.1)
// a note asks for its reason on RKS and on Kinetic, NVOCC too (the server refuses one without); an invoice never does
const nv = { rksRules: false, klNvocc: true, notesFree: true }
assert.deepEqual([noteNeedsReason('credit_note', nv), noteNeedsReason('debit_note', nv), noteNeedsReason('sales', nv), noteNeedsReason('credit_note', { ...nv, notesFree: false }), noteNeedsReason('credit_note', { rksRules: true, klNvocc: false, notesFree: true }), noteNeedsReason('credit_note', { rksRules: false, klNvocc: false, notesFree: false })], [true, true, false, false, true, false])
// rounded as the database rounds: half a paisa goes up, away from zero (health check, 26 Dec 2026)
assert.deepEqual([r2(1.005), r2(-1.005), r2(2950.28975), r2(0.285), r2(1234.565), r2(-0.001)], [1.01, -1.01, 2950.29, 0.29, 1234.57, 0])
console.log('invoice calc: all cases OK')
