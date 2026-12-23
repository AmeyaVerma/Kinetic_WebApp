// Delivery order reader (24 Dec): MSC's release order and container letter, CMA CGM's DO, with made-up bookings.
import assert from 'node:assert/strict'
import { linesFromItems } from '../../src/lib/blParse.ts'
import { freeDaysFrom, joinOrders, readDeliveryOrder } from '../../src/lib/deliveryOrder.ts'
const page = (rows) => linesFromItems(rows.flatMap(([y, ...cells]) => cells.map(([x, str]) => ({ str, transform: [1, 0, 0, 1, x, y], width: str.length * 4 }))), 1)
const order = (title, dates) => readDeliveryOrder(page([
  [800, [25, 'Release Order No'], [79, ':'], [91, '580001'], [402, 'Issuing Date'], [439, ':'], [447, '04/12/2026']], [790, [25, title]], [700, [46, 'DOCUMENTATION'], [164, 'TYPE OF DOCUMENT']], [692, [63, 'NUMBER']],
  [680, [53, 'MEDUAT000001'], [322, 'Antalya, Turkey']], [670, [60, 'H700000001']], [660, [33, 'NUMBER OF CONTAINERS'], [223, 'CUSTOMS REFERENCE NUMBER']], [650, [135, 'IGM NO:1223362']],
  [600, [35, 'CSQU3054383'], [214, '20DV']], [590, [35, `End of Validity:${dates[0]}`]], [560, [35, 'MSKU0000008'], [214, '20DV']], [550, [35, `End of Validity:${dates[1]}`]]]))
const a = order('RELEASE ORDER', ['16/12/2026', '16/12/2026'])
assert.deepEqual([a.no, a.issued, a.valid, a.differ, a.extended, a.mbl, a.hbl], ['580001', '2026-12-04', '2026-12-16', false, false, 'MEDUAT000001', 'H700000001']); assert.equal(a.boxes[0].no, 'CSQU3054383'); assert.equal(a.boxes[0].type, '20DV'); assert.equal(a.boxes[0].valid, '2026-12-16')
assert.equal(freeDaysFrom(a, '2026-12-03', false), 14); assert.equal(freeDaysFrom(a, '2026-12-03', true), null); assert.equal(freeDaysFrom(a, null, false), null); assert.equal(freeDaysFrom(a, '2026-12-20', false), null)
const x = order('EXTENDED RELEASE ORDER', ['26/12/2026', '23/12/2026']); assert.deepEqual([x.valid, x.differ, x.extended, freeDaysFrom(x, '2026-12-03', false)], ['2026-12-23', true, true, null]); assert.equal(x.boxes[0].valid, '2026-12-26') // each container keeps its own day
const letter = readDeliveryOrder(page([[700, [348, 'BL:'], [360, 'MEDUAT000001/H700000001']], [600, [27, 'CSQU3054383 / 20DV']], [500, [48, 'MSC MEDITERRANEAN SHIPPING COMPANY S.A on or Before 16/12/2026 (Sixteenth December)']]]))
assert.deepEqual([letter.mbl, letter.hbl, letter.valid, letter.boxes.length], ['MEDUAT000001', 'H700000001', '2026-12-16', 1])
const both = joinOrders([letter, a]); assert.deepEqual([both.no, both.valid, both.differ, both.mbl], ['580001', '2026-12-16', false, 'MEDUAT000001']); assert.equal(joinOrders([]), null)
const c = readDeliveryOrder(page([[700, [21, 'Date'], [103, ':'], [108, '14/10/2026'], [509, 'MBL No.'], [563, ':'], [570, 'ISB2000001']], [690, [509, 'B/L No.'], [563, ':'], [570, 'GNW2600001EXY']], [680, [21, 'DO valid upto :'], [108, '24/10/2026']], [600, [26, 'CSQU3054383'], [281, '20GP'], [496, '24/10/2026']]]))
assert.deepEqual([c.issued, c.valid, c.mbl, c.hbl, c.boxes], ['2026-10-14', '2026-10-24', 'ISB2000001', 'GNW2600001EXY', [{ no: 'CSQU3054383', type: '20GP', valid: '2026-10-24' }]])
const none = readDeliveryOrder(page([[700, [30, 'Packing list']]])); assert.deepEqual([none.no, none.valid, none.mbl, none.boxes.length], [null, null, null, 0])
console.log('deliveryOrder ok')
