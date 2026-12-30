// Kinetic NVOCC: which sell lines a new invoice starts with (28 Dec)
import assert from 'node:assert/strict'
import { rolldown } from 'rolldown'
import { fileURLToPath } from 'node:url'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const b = await rolldown({ input: fileURLToPath(new URL('../../src/lib/billType.ts', import.meta.url)), logLevel: 'silent' })
const { output } = await b.generate({ format: 'esm' }); const f = join(mkdtempSync(join(tmpdir(), 'bill-')), 'b.mjs'); writeFileSync(f, output[0].code)
const { sellToBill } = await import(f)
const sell = [{ name: 'Ocean Freight' }, { name: 'DTHC' }, { name: 'IGM' }], fr = (n) => /freight/i.test(n)
const go = (freight, local, bill) => { const r = sellToBill(sell, { freight, local }, fr, bill); return [r.bill, r.lines.map((l) => l.name).join()] }
assert.deepEqual(go(false, false, 'freight'), ['freight', 'Ocean Freight']); assert.deepEqual(go(false, false, 'local'), ['local', 'DTHC,IGM'])
assert.deepEqual(go(false, false), ['freight', 'Ocean Freight']); assert.deepEqual(go(true, false), [undefined, 'DTHC,IGM'])
// billed already: never filled in twice
assert.deepEqual(go(true, false, 'freight'), ['freight', '']); assert.deepEqual(go(true, true), [undefined, '']); assert.deepEqual(go(false, true, 'local'), ['local', ''])
console.log('sell lines into an invoice: ok')
