// kr/060: a heading with a comma is one column, so every heading stands over its own figures
import assert from 'node:assert/strict'
import { csvText } from '../../src/lib/csvText.ts'
const H = ['Customer', 'Oldest, days late', 'Size 40"', 'Next due']
assert.equal(csvText(H, [{ Customer: 'ACME, LTD', 'Oldest, days late': 12, 'Size 40"': null, 'Next due': '30/12/2026' }]),
  'Customer,"Oldest, days late","Size 40""",Next due\n"ACME, LTD",12,,30/12/2026')
assert.equal(csvText(['A', 'B'], [{ A: 1, B: 'x' }]), 'A,B\n1,x')
console.log('csv headings ok')
