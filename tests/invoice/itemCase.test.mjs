// itemCase: block-letter item names print in proper case; abbreviations, sizes and typed mixed case are kept.
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const src = ts.transpileModule(readFileSync(new URL('../../src/lib/itemCase.ts', import.meta.url), 'utf8'), { compilerOptions: { module: 99, target: 99 } }).outputText
const { itemCase } = await import('data:text/javascript,' + encodeURIComponent(src))
const cases = [
  ['ENERGY SURCHARGE', 'Energy Surcharge'], ['ISPS Charges', 'ISPS Charges'], ['ISPS CHARGES', 'ISPS Charges'], ['HBL MANIFESTATION FEE', 'HBL Manifestation Fee'],
  ['FREIGHT CERTIFICATE', 'Freight Certificate'], ['THC AT POD', 'THC at POD'], ['OCEAN FREIGHT 40HC', 'Ocean Freight 40HC'],
  ['CONTAINER INSPECTION', 'Container Inspection'], ['B/L FEE', 'B/L Fee'], ['DO CHARGES', 'DO Charges'], ['Damage Coverage', 'Damage Coverage'],
  ['CHARGES FOR CFS', 'Charges for CFS'], ['', ''], ['123', '123'],
]
let bad = 0
for (const [i, want] of cases) { const got = itemCase(i); if (got !== want) { bad++; console.error(`FAIL ${JSON.stringify(i)} -> ${JSON.stringify(got)}, want ${JSON.stringify(want)}`) } }
if (bad) process.exit(1)
console.log(`itemCase: ${cases.length} ok`)
