// Any two invoices of one booking against one another (January change 8). node --test tests/invoice/pair.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
const { buySide, compareTwo, saleSide } = await import('../../src/lib/invoicePair.ts')
const sale = (lines) => ({ id: 's', no: 'S1', kind: 'Tax Invoice', draft: false, lines: lines.map(([name, inr]) => ({ name, qty: 1, rate: inr, currency: 'INR', inr })) })
const buy = (charges, taxable, currency = 'INR') => ({ id: 'b', no: 'B1', vendor: null, kind: 'local', copyOf: null, read: true, currency, taxable, notes: [], charges: charges.map(([name, rate, qty = 1, cur = 'INR']) => ({ name, rate, qty, cur })) })

test('the same charge is paired by its words, one on one side only keeps its own row', () => {
  const p = compareTwo(saleSide(sale([['Terminal Handling Charges', 1700], ['Seal Charges', 200]])), buySide(buy([['TERMINAL HANDLING CHARGE', 1000], ['Washing', 50]], 1050)))
  assert.deepEqual(p.rows.map((r) => [r.a, r.b]), [[1700, 1000], [200, null], [null, 50]])
  assert.deepEqual([p.a, p.b], [1900, 1050])
})
test('a charge in dollars is turned at the bill\'s own rate; with no such rate it stays in dollars and there is no total', () => {
  assert.equal(compareTwo(saleSide(sale([['Ocean Freight', 100000]])), buySide(buy([['Ocean Freight', 1000, 1, 'USD']], 90000))).rows[0].b, 90000)
  const p = compareTwo(saleSide(sale([['Ocean Freight', 100000]])), buySide(buy([['Ocean Freight', 1000, 1, 'USD']], null)))
  assert.equal(p.rows[0].b, null); assert.equal(p.rows[0].bIn, 'USD 1,000'); assert.equal(p.b, null)
})
test('two sales invoices, two lines of one name are added up, and an unread bill is said to be unread', () => {
  const p = compareTwo(saleSide(sale([['Seal', 100], ['Seal', 50]])), saleSide(sale([['seal', 120]])))
  assert.deepEqual(p.rows, [{ name: 'Seal', a: 150, b: 120 }])
  assert.equal(buySide(buy([], null)), null)
  assert.equal(buySide(buy([], 500)).lines[0].inr, 500)
})
test('what the bill charges beyond its read lines is a row of its own', () => {
  assert.deepEqual(buySide(buy([['THC', 400]], 500)).lines.map((l) => l.inr), [400, 100])
})
