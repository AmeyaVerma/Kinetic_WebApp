// Fedrex 016: the PDF of a list (src/lib/cfs/printList.ts). Made-up data only.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// the page's own imports have no file ending, and core.ts brings the whole app: only its two formats are needed here
registerHooks({ resolve(spec, ctx, next) {
  if (spec === './core' && ctx.parentURL?.endsWith('printList.ts')) return { url: 'data:text/javascript,' + encodeURIComponent("export const fmtDate=(d)=>d.split('-').reverse().join('/');export const inr=(n)=>n.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})"), shortCircuit: true }
  return next(/^\.\.?\//.test(spec) && !/\.[a-z]+$/.test(spec) ? spec + '.ts' : spec, ctx)
} })
const { isRupees, listHtml } = await import('../../src/lib/cfs/printList.ts')

for (const h of ['Taxable', 'CGST', 'Total', 'Due', 'Paid', 'Net payable', 'Debit', 'Balance', '0-30 days', 'Over 90']) assert.equal(isRupees(h), true, h)
for (const h of ["20'", '40', 'TEU', 'Days in CFS', 'Free days', 'Due date', 'Credit days', 'Status', 'TDS %', 'Boxes', 'Days left']) assert.equal(isRupees(h), false, h)

const html = listHtml('Sales <list>', ['Invoice', 'Date', 'Boxes', 'Total'], [['T-1', '2026-12-29', 12, 123456.5], ['<b>', null, 1, 0]], 'All CFS')
assert.match(html, /size:A4 landscape/); assert.match(html, /table-header-group/)
assert.match(html, /Sales &lt;list&gt;/); assert.match(html, /<td>&lt;b&gt;<\/td>/)
assert.match(html, /<td>29\/12\/2026<\/td>/); assert.match(html, /<td class="r">12<\/td>/); assert.match(html, /<td class="r">1,23,456\.50<\/td>/)
assert.match(listHtml('x', ['A'], [], ''), /No rows\./)
// the caller may say which columns are rupees
assert.match(listHtml('x', ['Total'], [[5]], '', () => false), /<td class="r">5<\/td>/)
// every column is on it, however many
assert.equal((listHtml('x', Array.from({ length: 17 }, (_, i) => `C${i}`), [], '').match(/<th[ >]/g) ?? []).length, 17)
console.log('ok print list')
