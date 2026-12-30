// Credit and debit notes start from the lines of their invoice.   node tests/invoice/noteLines.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const src = readFileSync(new URL('../../src/lib/noteLines.ts', import.meta.url), 'utf8')
const m = await import('data:text/javascript,' + encodeURIComponent(ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText))
const k = (particulars, o = {}) => ({ item_id: null, particulars, sac_code: '9967', narration: null, qty: '1.000', uom: 'NOS', currency: 'INR', ex_rate: '1', rate: '3500', discount: 0, discount_pct: null, amount: 3500, gst_rate: '18', taxable_amount: '3500', inr_amount: 3500, ...o })
const inv = { currency: 'INR', fx_rate: 1 }, rks = { fx: true, pct: true }
let l = m.linesForNote([k('BL FEES'), k('THC', { qty: '2.000', rate: '5000', amount: 10000, discount: 1000, taxable_amount: 9000 })], new Map([['BL FEES', 500]]), inv, rks)
assert.deepEqual([l[0].name, l[0].qty, l[0].rate, l[0].gstRate, l[0].sac, l[0].charged, l[0].credited, l[0].source], ['BL FEES', 1, 3500, 18, '9967', 3500, 500, 'typed'])
assert.deepEqual([l[1].discountPct, l[1].charged, l[1].credited], [10, 9000, 0])
assert.equal(m.linesForNote([k('THC')], new Map(), inv, { fx: true, pct: false })[0].discountPct, undefined, 'Kinetic NVOCC keeps the discount as an amount')
// dollars keep their rate; one kept without a rate asks for it again
assert.equal(m.linesForNote([k('OCEAN FREIGHT', { currency: 'USD', ex_rate: '96.5', inr_amount: 1 })], new Map(), inv, rks)[0].exRate, 96.5)
assert.equal(m.linesForNote([k('OCEAN FREIGHT', { currency: 'USD', ex_rate: '1', inr_amount: 1 })], new Map(), inv, rks)[0].exRate, 0)
assert.equal(m.linesForNote([k('OCEAN FREIGHT', { currency: 'USD', ex_rate: '1', inr_amount: null })], new Map(), { currency: 'USD', fx_rate: 95 }, rks)[0].exRate, 95, 'an old line in the currency of the invoice')
// two lines of one charge: what was credited comes off the first, then the next
l = m.linesForNote([k('THC'), k(' thc ')], m.perCharge([{ particulars: 'THC', taxable_amount: 3000 }, { particulars: 'Thc', taxable_amount: 1000 }]), inv, rks)
assert.deepEqual(l.map((x) => x.credited), [3500, 500])
// over the charge: a word, by charge
const have = [{ name: 'BL FEES', charged: 3500, credited: 500 }, { name: 'THC', charged: 9000, credited: 0 }]
assert.deepEqual(m.overCharged([{ name: 'BL fees', taxable: 5000 }, { name: 'THC', taxable: 9000 }], have), [{ name: 'BL fees', taxable: 5000, left: 3000 }])
assert.deepEqual(m.overCharged([{ name: 'BL FEES', taxable: 3000 }, { name: 'SOMETHING ELSE', taxable: 1 }], have), [])
console.log('note lines ok')
