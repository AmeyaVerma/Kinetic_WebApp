// Line invoice reader (24 Dec): the MSC and CMA CGM layouts, with made-up numbers.
import assert from 'node:assert/strict'
import { linesFromItems } from '../../src/lib/blParse.ts'
import { addsUp, chargeText, invoiceDate, readLineInvoice } from '../../src/lib/lineInvoice.ts'
const page = (rows) => linesFromItems(rows.flatMap(([y, ...cells]) => cells.map(([x, str]) => ({ str, transform: [1, 0, 0, 1, x, y], width: str.length * 4 }))), 1)
const msc = (charges, tax, gst, total, extra = []) => page([
  [747, [107, 'TAX INVOICE'], [254, 'MSC MEDITERRANEAN SHIPPING COMPANY S.A']], [737, [283, 'C/O MSC Agency (India) PVT. LTD']],
  [653, [30, 'Client no:'], [173, 'Invoice no:'], [365, 'Invoice date:'], [480, 'Due date:']], [644, [30, '1002000000'], [173, 'INMUMPM260000001'], [365, '14-Dec-2026'], [480, '15-Dec-2026']],
  [628, [30, 'Invoice to:'], [289, 'Acknowledgement Date : 2026-12-13 10:49:00']], [614, [30, 'RKS GLOBAL LOGISTICS PVT LTD'], [289, 'Acknowledgement Number : 122636000000000']],
  [539, [31, 'Vessel :'], [140, 'Voy :'], [383, 'B/L No :'], [484, 'HBL No :']], [528, [31, 'MSC TEST'], [140, 'IS650A'], [383, 'MEDUY1234567']],
  ...charges.map((c, i) => [473 - i * 10, ...c]),
  [330, [304, `Taxable Value (INR) : ${tax}`], [450, `Total GST Amount (INR) : ${gst}`]], [316, [444, `Total Invoice Amount INR: ${total}`]], [251, [37, 'Amount in USD'], [116, '$8,757.00'], [178, '$437.85'], [229, '$9,194.85']], ...extra])

const f = readLineInvoice(msc([
  [[27, 'EXTENDED PROTECTION CHARGE'], [186, '996521 9 x 8'], [268, 'USD'], [313, '72.00 95.73'], [383, '6,892.56 2.5'], [445, '172.35 2.5'], [501, '172.35 0.0'], [564, '0.00']],
  [[27, 'SEAFREIGHT'], [186, '996521 9 x 965'], [268, 'USD'], [304, '8,685.00 95.73'], [375, '831,415.05 2.5'], [436, '20,785.32 2.5'], [492, '20,785.32 0.0'], [564, '0.00']]],
  '838,307.61', '41,915.34', '880,222.95', [[200, [139, 'CSQU3054383'], [335, '20DV']], [190, [139, 'ABCD1234567']]]))
assert.deepEqual([f.vendor, f.no, f.date, f.due, f.currency, f.taxable, f.gst, f.total, f.bl, f.kind], ['MSC', 'INMUMPM260000001', '2026-12-14', '2026-12-15', 'INR', 838307.61, 41915.34, 880222.95, 'MEDUY1234567', 'freight'])
assert.equal(addsUp(f), true); assert.deepEqual(f.boxes, ['CSQU3054383']) // only numbers with a right check digit
assert.deepEqual(f.charges[1], { name: 'SEAFREIGHT', qty: 9, rate: 965, cur: 'USD', inr: 831415.05 }); assert.match(chargeText(f), /SEA FREIGHT/)
const l = readLineInvoice(msc([[[27, '111STR_IMP - STORAGE IMPORT PORT'], [186, '996799 2 x 1,596.93'], [270, 'INR'], [304, '3,193.86'], [343, '1.00'], [383, '3,193.86 9.0'], [445, '287.45']]], '3,193.86', '574.90', '3,768.76'))
assert.equal(l.kind, 'local'); assert.equal(l.charges[0].name, 'STORAGE IMPORT PORT'); assert.equal(l.charges[0].inr, 3193.86)

const c = readLineInvoice(page([
  [813, [24, 'CMA CGM SA, C/O. CCAI *']], [730, [299, 'IMPORT INVOICE'], [454, 'DUPLICATE** 1 OF 1']], [721, [24, 'Bill of Lading: ISB2000000']], [718, [299, 'INIMHC27000001']], [701, [24, 'Cust. Ref: -'], [297, 'Date: 20-DEC-2026']],
  [365, [26, '20ST C Basic Ocean Freight'], [246, 'TEMPORARY WEB LAYOUTGL'], [300, '8UNI'], [373, '902.00USD'], [466, '7,216.00'], [529, '698,885.84']],
  [290, [25, 'GST Tax applied as indicated on charges'], [417, 'Total Excluding Tax'], [530, '698,885.84']], [280, [436, 'Total GST TAX'], [530, '34,944.29']], [270, [424, 'Total Including Tax'], [531, '733,830.13']], [135, [278, 'Payable by 20-DEC-2026']]]))
assert.deepEqual([c.vendor, c.no, c.date, c.due, c.taxable, c.gst, c.total, c.bl, c.kind], ['CMA CGM', 'INIMHC27000001', '2026-12-20', '2026-12-20', 698885.84, 34944.29, 733830.13, 'ISB2000000', 'freight'])

// nothing guessed: an unknown paper stays empty, and a date is never taken as the number
const none = readLineInvoice(page([[700, [30, 'Packing list']], [680, [30, 'Invoice no:'], [120, '14-Dec-2026']]]))
assert.deepEqual([none.vendor, none.no, none.total, none.currency, none.kind], [null, null, null, null, null])
assert.equal(addsUp({ taxable: 100, gst: 18, total: 120 }), false); assert.equal(addsUp({ taxable: null, gst: 18, total: 118 }), null)
assert.deepEqual(['14/12/2026', '2026-12-14', '31-Feb-2026', '5 Jan 27', 'x'].map(invoiceDate), ['2026-12-14', '2026-12-14', null, '2027-01-05', null])
console.log('lineInvoice ok')
