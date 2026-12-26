// Fedrex: what is read from a vendor's bill, a BL or EDI, a bank line, an Excel list, and what goes to Zoho.   node tests/cfs/readers.test.mjs
import assert from 'node:assert/strict'
import { billLines, chargeOf, gstRateOf, paperDiffers, plainRows, vendorOnBill } from '../../src/lib/cfs/billRead.ts'
import { fromBl, sameName, sameVoyage, sizeWord } from '../../src/lib/cfs/joRead.ts'
import { matchLine } from '../../src/lib/cfs/bankMatch.ts'
import { readMasterTable } from '../../src/lib/cfs/masterImport.ts'
import { mergeSameItems } from '../../src/lib/cfs/mergeLines.ts'
import { ZOHO_BILL, ZOHO_CREDIT, ZOHO_INVOICE, zohoBills, zohoCredits, zohoInvoices, zohoState } from '../../src/lib/cfs/zohoExport.ts'
import { gstinProblem } from '../../src/lib/gstin.ts'

// ---- vendor bill
const V = [{ id: '1', name: 'Sample Transport Co', gstin: '27AAACT1111A1Z1' }, { id: '2', name: 'Sample Transport Services Pvt Ltd' }, { id: '3', name: 'Yard' }]
assert.equal(vendorOnBill('Fedrex 27AAAFF0000A1Z9\nGSTIN 27AAACT1111A1Z1', V, '27AAAFF0000A1Z9').id, '1')
assert.equal(vendorOnBill('SAMPLE TRANSPORT SERVICES PRIVATE LIMITED', V).id, '2')
assert.equal(vendorOnBill('Some other yard 27AAAFF0000A1Z9', V, '27AAAFF0000A1Z9'), null, 'our own GSTIN is never the vendor')
const D = [{ id: 'a', code: 'scan', name: 'CONTAINER SCANNING CHARGES', sac: '996711', gst_rate: 18, active: true }, { id: 'b', code: 'weighment', name: 'CONTAINER WEIGHMENT CHARGES', sac: '996711', gst_rate: 18, active: true }]
assert.equal(chargeOf('Container scanning', D).code, 'scan'); assert.equal(chargeOf('Fumigation', D), null)
assert.equal(gstRateOf(1000, 180), 18); assert.equal(gstRateOf(1000, 50.01), 5); assert.equal(gstRateOf(1000, 0), 0)
const read = (o = {}) => ({ vendor: null, no: 'B1', date: null, due: null, currency: 'INR', taxable: 12000, gst: 2160, total: 14160, bl: null, boxes: [], charges: [], kind: null, ...o })
assert.deepEqual(plainRows(['1 Container transportation JNPT to CFS 996511 2 6,000.00 12,000.00', 'Taxable Value 12,000.00', '2. Lift on 40 ft 3 Nos 500 1,500.00', '3 Wrong sum 2 100.00 900.00']), [
  { name: 'Container transportation JNPT to CFS', sac: '996511', qty: 2, rate: 6000 }, { name: 'Lift on 40 ft', sac: null, qty: 3, rate: 500 }])
let b = billLines(read(), D, ['1 Container transportation JNPT to CFS 996511 2 6,000.00 12,000.00'])
assert.deepEqual([b.length, b[0].qty, b[0].rate, b[0].sac, b[0].gst_rate], [1, '2', '6000', '996511', '18'])
b = billLines(read(), D, ['1 Half of it 996511 1 6,000.00 6,000.00'])
assert.deepEqual([b.length, b[0].description, b[0].rate], [1, 'As per bill', '12000'], 'rows that do not add up to the paper are not used')
assert.equal(paperDiffers(read(), 12000, 2160).length, 0); assert.equal(paperDiffers(read(), 11000, 1980).length, 2)

// ---- job order papers
const size = () => ({ size: '20', ctype: 'GP' }); const bl = (o) => fromBl({ bl_no: 'X1', containers: [], _method: 'text', ...o }, size, () => null)
let r = bl({ vessel: 'SAMPLE STAR / 014W', voyage: 'SAMPLE STAR / 014W' }); assert.deepEqual([r.vessel, r.voyage], ['SAMPLE STAR', '014W'])
r = bl({ vessel: 'SAMPLE STAR', voyage: '014W' }); assert.deepEqual([r.vessel, r.voyage], ['SAMPLE STAR', '014W'])
assert.equal(sizeWord({ size: '40', ctype: 'HC' }, ['20GP', '40HC']), '40HC'); assert.equal(sizeWord({ size: null, ctype: null }, ['20GP']), '')
assert.ok(sameVoyage('MV Sample Star', '014 W', { vessel: 'SAMPLE STAR', voyage: '14W' })); assert.ok(!sameVoyage('', '14W', { vessel: '', voyage: '14W' }))
assert.equal(sameName('SAMPLE IMPORTER PRIVATE LIMITED', [{ name: 'Sample Importer Pvt Ltd' }]).name, 'Sample Importer Pvt Ltd')

// ---- bank line to invoice or bill
const it = (o) => ({ id: 'i', side: 'in', no: 'FTM/26-27/0885', no2: 'FPI/MSW26-27/0001', party: 'Sample Importer Pvt Ltd', due: 40356, subtotal: 34200, ...o }); const ln = (o) => ({ id: 'l', narration: '', ref: '', debit: 0, credit: 0, free: 0, ...o })
assert.match(matchLine(ln({ credit: 39672, free: 39672, narration: 'NEFT SAMPLE IMPORTER' }), [it()]).why, /name, amount after 2% TDS/)
assert.match(matchLine(ln({ credit: 5000, free: 5000, narration: 'PART PAYMENT FTM 26-27 0885' }), [it()]).why, /number/)
assert.equal(matchLine(ln({ credit: 40356, free: 40356 }), [it(), it({ id: 'j', no: 'X/2', party: 'Other' })]), null, 'two invoices of the same amount are not a match')
assert.equal(matchLine(ln({ credit: 40356, free: 40356 }), [it({ side: 'out' })]), null, 'money in never pays a bill')
assert.equal(matchLine(ln({ credit: 999, free: 999, narration: 'NEFT LOGISTICS INDIA' }), [it({ party: 'Demo Logistics India' })]), null)

// ---- Excel list into a master
const F = [{ k: 'name', label: 'Display name' }, { k: 'gstin', label: 'GSTIN', upper: true }, { k: 'payment_terms', label: 'Credit days', kind: 'num' }, { k: 'active', label: 'In use', kind: 'bool' }]
const im = readMasterTable([['Customer', 'GST No', 'Credit days', 'Colour', 'In use'], ['New One', '27aabcb9999c1z8', '30', 'red', 'No'], ['Old One', '', '', '', ''], ['Bad', '27X', '', '', ''], ['new one', '', '', '', ''], ['', '', '5', '', ''], ['Renamed', '27AAACT1111A1Z1', '', '', '']], F, [{ id: 'o', name: 'OLD ONE' }, { id: 'g', name: 'Before', gstin: '27AAACT1111A1Z1' }], (g) => gstinProblem(g))
assert.deepEqual(im.unknown, ['Colour']); assert.deepEqual(im.rows[0].out, { name: 'New One', gstin: '27AABCB9999C1Z8', payment_terms: 30, active: false })
assert.deepEqual([im.rows[1].id, Object.keys(im.rows[1].out)], ['o', ['name']], 'empty cells change nothing')
assert.deepEqual(im.rows.map((x) => !!x.problem), [false, false, true, true, true, false]); assert.equal(im.rows[5].id, 'g', 'the same GSTIN is the same party')
assert.ok(readMasterTable([['Colour'], ['red']], F, [], () => null).problem)

// ---- the same item at two rates: the merged line still comes to the same amount
const m = mergeSameItems([{ description: 'Handling', qty: '2', rate: '9500' }, { description: 'HANDLING ', qty: '1', rate: '14500' }])
assert.equal(m.length, 1); assert.equal(Math.round(Number(m[0].qty) * Number(m[0].rate) * 100) / 100, 33500)
assert.deepEqual(mergeSameItems([{ description: 'Storage', qty: '2', rate: '100' }, { description: 'Storage', qty: '1', rate: '' }, { description: 'Storage', qty: '1', rate: '' }]).map((x) => [x.qty, x.rate]), [['2', '100'], ['2', '']], 'a line without a rate never takes the rate of another')

// ---- Zoho files
const zi = { id: '1', invoice_no: 'FTM/1', proforma_no: 'P/1', invoice_date: '2026-12-20', due_date: null, customer_name: 'A', customer_gstin: '24AAACG5678K1Z3', place_of_supply: 'Gujarat (24)', gst_mode: 'inter', bl_no: null, jo_no: 'J1' }; const zl = [{ description: 'Handling', sac: '996711', qty: 2, rate: 100, amount: 200, gst_rate: 18 }, { description: 'Exempt', sac: null, qty: 1, rate: 5, amount: 5, gst_rate: 0 }]
const col = (h, rows, name, i = 0) => rows[i][h.indexOf(name)]
let z = zohoInvoices([{ inv: zi, lines: zl }]); assert.equal(z.length, 2); assert.ok(z.every((x) => x.length === ZOHO_INVOICE.length))
assert.deepEqual([col(ZOHO_INVOICE, z, 'Item Tax'), col(ZOHO_INVOICE, z, 'Place of Supply'), col(ZOHO_INVOICE, z, 'GST Treatment'), col(ZOHO_INVOICE, z, 'Item Tax', 1), col(ZOHO_INVOICE, z, 'Invoice Status')], ['IGST18', 'GJ', 'business_gst', '', 'Draft'])
z = zohoCredits([{ note_no: 'C1', note_date: '2026-12-21', reason: 'x', inv: { ...zi, gst_mode: 'intra' }, lines: zl }]); assert.ok(z.every((x) => x.length === ZOHO_CREDIT.length)); assert.equal(col(ZOHO_CREDIT, z, 'Item Tax'), 'GST18')
z = zohoBills([{ bill: { id: 'b', bill_no: 'B', bill_date: '2026-12-20', due_date: null, vendor_name: 'V', vendor_gstin: null, gst_mode: 'none' }, lines: zl }]); assert.ok(z.every((x) => x.length === ZOHO_BILL.length)); assert.deepEqual([col(ZOHO_BILL, z, 'Tax Name'), col(ZOHO_BILL, z, 'GST Treatment')], ['', 'business_none'])
assert.equal(zohoState(null, null), 'MH')
console.log('Fedrex readers, bank matching, Excel lists and Zoho files: passed')
