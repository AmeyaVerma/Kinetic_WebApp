// F85: amounts and counts are numbers in an Excel download, identifiers stay text, totals add up.
import assert from 'node:assert/strict'
import { cellNumber, numberColumns } from '../../src/lib/sheetNumbers.ts'
import { buildXlsx } from '../../src/lib/dsrDownload.ts'
assert.equal(cellNumber('3,41,476.00'), 341476); assert.equal(cellNumber('₹7,080'), 7080); assert.equal(cellNumber('-12'), -12)
for (const v of ['007', '', 'RKS1', '12 Dec', '2627000011000011', 'USD 5', '1,2']) assert.equal(cellNumber(v), null, v)
const labels = ['Invoice', 'HBL', 'Days overdue', 'Outstanding', 'Containers', 'Pending payment', 'Status', 'Booking', 'Bookings', 'Line invoices without GST', 'Weight', 'UTR / reference']
const rows = [['Customer A'], ['2627001', '123456', '5', '3,41,476.00', '10', '7080', 'Paid', '12', '2', '1000', '12.5', '5566'], ['2627002', '99', '', '100.5', '2', '', '4', '13', '1', '2', '3', '5567'], ['Total', '', '9', '3,41,576.50', '12', '', '', '', '', '', '', '']]
const kinds = ['band', 'row', 'row', 'total']
assert.deepEqual(numberColumns(labels, rows, kinds), [null, null, 'count', 'money', 'count', 'money', null, null, 'count', 'money', 'plain', null])
const spec = { title: 'T', cols: labels.map((label) => ({ label, group: '' })), rows, rowKinds: kinds, noGroups: true }
async function made() {
const xml = await buildXlsx({ ...spec, numbers: true }).text(), old = await buildXlsx(spec).text()
assert.ok(xml.includes('<c r="D3" s="14"><v>341476</v></c>') || xml.includes('<c r="D3" s="13"><v>341476</v></c>')); assert.ok(/<c r="D5" s="17"><v>341576.5<\/v><\/c>/.test(xml)); assert.ok(/<c r="A3" s="\d+" t="inlineStr">/.test(xml))
assert.ok(!old.includes('<v>341476</v>')); assert.ok(old.includes('3,41,476.00')) // the other companies' sheets are as before
console.log('sheetNumbers: ok')
}
made().catch((e) => { console.error(e); process.exit(1) })
