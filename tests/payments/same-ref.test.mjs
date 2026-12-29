// What is said beside the UTR box (src/lib/sameRef.ts).   node tests/payments/same-ref.test.mjs
import assert from 'node:assert/strict'
import { build } from 'rolldown'
const stub = { name: 'stub', resolveId: (s) => (/supabaseClient$/.test(s) ? '\0s' : null), load: (id) => (id === '\0s' ? 'export const supabase = {}' : null) }
const { output } = await build({ input: 'src/lib/sameRef.ts', write: false, plugins: [stub], output: { format: 'esm' } })
const { sameRefWords, refLooksShort } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
const r = (o) => ({ invoiceId: 'a', no: 'PF1', party: 'SAMPLE ONE', amount: 4000, on: '2026-12-21', ...o }), here = { invoiceId: 'z', party: 'Sample One ' }
assert.equal(sameRefWords({ count: 1, rows: [r()] }, here), 'Also on PF1 (4,000.00, 21/12/2026). Fine if one transfer paid both.')
assert.match(sameRefWords({ count: 1, rows: [r({ party: 'SAMPLE TWO' })] }, here), /PF1 \(SAMPLE TWO, 4,000\.00/, 'another customer is named')
assert.match(sameRefWords({ count: 37, rows: [r(), r({ no: 'PF2' }), r({ no: 'PF3' })] }, here), /PF3 .* and 34 more\. Fine if one transfer paid them all\.$/)
assert.match(sameRefWords({ count: 1, rows: [r({ invoiceId: 'z' })] }, here), /^This reference is on this invoice already \(4,000\.00, 21\/12\/2026\)\. Check/)
for (const t of ['x', 'ABC', 'S857632']) assert.equal(refLooksShort(t), true, t)
for (const t of ['', 'TESTUTR000001', 'SBIN0 12345 67890']) assert.equal(refLooksShort(t), false, t)
console.log('same reference: passed')
