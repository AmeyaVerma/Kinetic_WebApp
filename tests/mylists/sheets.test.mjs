// The sheets of an Excel as lists: titles above the table are kept, dates and numbers read as people write them, nothing is lost.
import assert from 'node:assert/strict'
import { cellText, toCustomers, toSheet } from '../../src/lib/myListSheets.ts'
assert.equal(cellText(new Date(Date.UTC(2026, 11, 5))), '05/12/2026'); assert.equal(cellText(new Date(Date.UTC(2026, 11, 5, 14, 30))), '05/12/2026 14:30')
assert.equal(cellText(0.1 + 0.2), '0.3'); assert.equal(cellText(9876543210), '9876543210'); assert.equal(cellText(true), 'Yes'); assert.equal(cellText(null), ''); assert.equal(cellText(0), '0')
const s = toSheet(' Marbles ', [['MARBLE CUSTOMERS 2026', null, null, null], [null, null, null, null], ['Customer', 'POL', 'Rate', 'Rate'], ['A', 'Mersin', 1050.5, null], [null, null, null, null], ['B', null, null, 'x']])
assert.deepEqual(s, { name: 'Marbles', heading: 'MARBLE CUSTOMERS 2026', columns: ['Customer', 'POL', 'Rate', 'Rate (2)'], rows: [['A', 'Mersin', '1050.5', ''], ['B', '', '', 'x']] })
assert.equal(toSheet('Empty', [[null, ''], []]), null)
assert.deepEqual(toSheet('One', [['only'], ['1']]), { name: 'One', heading: '', columns: ['only'], rows: [['1']] })
assert.deepEqual(toSheet('Gap', [['A', null, 'C'], [1, 2, 3]]).columns, ['A', 'Column 2', 'C'])
console.log('my list sheets: ok')

// a customer sheet is a list in Sales: rows without a company are more people of the one above, nothing on the sheet is lost
const c = toCustomers(toSheet('Customers', [['Customer Tracker'], ['#', 'Company', 'Contact Person', 'Number', 'Email', 'Office Address', 'Product / Commodity', 'Source', 'Remarks', 'Ports'],
  [1, 'TEST One', 'Asha - Pricing', 111, 'a@t.in / b@t.in', 'BELAPUR', 'Forwarder', 'X', 'Call back', 'All'], [null, null, 'Ravi (Director)', '222', null, 'VASHI', 'NVOCC', 'X', null, 'All'],
  [2, 'TEST Two', null, 333], [3, 'TEST Two', 'Kiran -', null, 'k@t.in'], [null, 'test two', 'Same row', '4'], [4, null, null], [5, null, 'Has a number, no company']]))
assert.deepEqual(c.map((x) => [x.company, x.people.length]), [['TEST One', 2], ['TEST Two', 1], ['TEST Two', 3]])
assert.deepEqual(c[0], { company: 'TEST One', people: [{ name: 'Asha', designation: 'Pricing', phone: '111', email: 'a@t.in / b@t.in', state: '' }, { name: 'Ravi', designation: 'Director', phone: '222', email: '', state: '' }],
  offices: ['BELAPUR', 'VASHI'], lanes: ['All'], details: [{ label: 'Product / Commodity', value: 'Forwarder / NVOCC' }, { label: 'Source', value: 'X' }], remark: 'Call back' })
assert.equal(c[2].people[0].name, 'Kiran')
for (const cols of [['Line', 'Branch', 'Contact Person', 'Mobile'], ['#', 'Vessel Operator', 'POL', 'Contact Person'], ['Country', 'Agent Name', 'Contact Person'], ['Company', 'Rate']]) assert.equal(toCustomers(toSheet('T', [cols, cols.map(() => 'x')])), null)
console.log('customer sheets: ok')
