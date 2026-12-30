// The sheets of an Excel as lists: titles above the table are kept, dates and numbers read as people write them, nothing is lost.
import assert from 'node:assert/strict'
import { cellText, toSheet } from '../../src/lib/myListSheets.ts'
assert.equal(cellText(new Date(Date.UTC(2026, 11, 5))), '05/12/2026'); assert.equal(cellText(new Date(Date.UTC(2026, 11, 5, 14, 30))), '05/12/2026 14:30')
assert.equal(cellText(0.1 + 0.2), '0.3'); assert.equal(cellText(9876543210), '9876543210'); assert.equal(cellText(true), 'Yes'); assert.equal(cellText(null), ''); assert.equal(cellText(0), '0')
const s = toSheet(' Marbles ', [['MARBLE CUSTOMERS 2026', null, null, null], [null, null, null, null], ['Customer', 'POL', 'Rate', 'Rate'], ['A', 'Mersin', 1050.5, null], [null, null, null, null], ['B', null, null, 'x']])
assert.deepEqual(s, { name: 'Marbles', heading: 'MARBLE CUSTOMERS 2026', columns: ['Customer', 'POL', 'Rate', 'Rate (2)'], rows: [['A', 'Mersin', '1050.5', ''], ['B', '', '', 'x']] })
assert.equal(toSheet('Empty', [[null, ''], []]), null)
assert.deepEqual(toSheet('One', [['only'], ['1']]), { name: 'One', heading: '', columns: ['only'], rows: [['1']] })
assert.deepEqual(toSheet('Gap', [['A', null, 'C'], [1, 2, 3]]).columns, ['A', 'Column 2', 'C'])
console.log('my list sheets: ok')
