// Finding an invoice item by what people type (28 Dec). Pure; no database.
import assert from 'node:assert/strict'
import { itemFilter, rankItems, sureRow } from '../../src/lib/itemFind.ts'
const rows = ['DIFFERENCE IN THC', '20GP - THC IN DISCHARGING', 'TERMINAL HANDLING CHARGES', 'DELIVERY ORDER CHARGES', 'DOCUMENTATION CHARGES', 'CONTAINER MONITERING CHARGES (GST)', 'OCEAN FREIGHT'].map((name, i) => ({ name, item_code: `ITM-00${10 + i}` }))
const names = (q, most = 15) => rankItems(rows, q, most).map((r) => r.name)
assert.equal(names('THC')[0], 'TERMINAL HANDLING CHARGES'); assert.equal(names('thc', 1).length, 1)
assert.equal(names('DO')[0], 'DELIVERY ORDER CHARGES'); assert.equal(names('of')[0], 'OCEAN FREIGHT')
assert.equal(names('difference in thc')[0], 'DIFFERENCE IN THC')
// brackets, commas and per cent signs are no obstacle and cannot break the search
assert.equal(itemFilter('MONITERING CHARGES (GST)'), 'and(name.ilike.%monitering%,name.ilike.%charges%,name.ilike.%gst%),item_code.ilike.%monitering%charges%gst%')
assert.equal(itemFilter('thc'), 'name.ilike.%thc%,item_code.ilike.%thc%,and(name.ilike.%terminal%,name.ilike.%handling%)')
assert.equal(itemFilter(' (,%) '), ''); assert.equal(itemFilter('a)b,c'), 'and(name.ilike.%a%,name.ilike.%b%,name.ilike.%c%),item_code.ilike.%a%b%c%')
// Enter takes a row by itself only when there is no doubt
assert.equal(sureRow(rows, 'thc'), -1); assert.equal(sureRow(rows, 'ocean  freight'), 6); assert.equal(sureRow(rows, 'itm-0012'), 2)
assert.equal(sureRow([rows[0]], 'diff'), 0); assert.equal(sureRow([rows[0]], ''), -1); assert.equal(sureRow([], 'x'), -1)
assert.equal(sureRow([rows[6], { ...rows[6], item_code: 'ITM-0099' }], 'ocean freight'), -1)
console.log('item search: ok')
