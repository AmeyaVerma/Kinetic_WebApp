// Invoicing spec section 11: the five tax cases, plus amount in words and round-off. Pure maths, no database.
import assert from 'node:assert/strict'
import { taxContextFor, calcLine, calcTotals, amountInWords, summaryByRate, money } from '../../src/lib/invoiceCalc.ts'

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
console.log('invoice calc: all cases OK')
