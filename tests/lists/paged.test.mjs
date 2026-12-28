// kr/014: the database hands back at most 1000 rows a request, so a list of a table that grows is read page by page (src/lib/readAll.ts).   node tests/lists/paged.test.mjs
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { build } from 'rolldown'
const { output } = await build({ input: 'src/lib/readAll.ts', write: false, output: { format: 'esm' } })
const { readAll } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
const rows = Array.from({ length: 2345 }, (_, i) => i)
assert.deepEqual((await readAll(async (from, to) => ({ data: rows.slice(from, to + 1), error: null }))).data, rows, 'every row, in order, past 1000')
assert.equal((await readAll(async (from) => (from ? { data: null, error: { message: 'x' } } : { data: rows.slice(0, 1000), error: null }))).error.message, 'x', 'a page that fails is said, not hidden')

const BIG = 'ff_shipments|bookings|parties|containers|invoices|invoice_lines|invoice_receipts|vendor_bills|audit_log|zoho_bank_txns'
// read without paging on purpose: file, table, why
const FINE = [
  ['src/components/booking/InvoiceRecords.tsx', 'invoices', 'one booking'],
  ['src/components/invoicing/InvoicingPanel.tsx', 'invoices', 'one booking'],
  ['src/components/nvocc/PartySearchField.tsx', 'parties', 'a search box, the caller limits it'],
  ['src/components/finance/section/financeApi.ts', 'vendor_bills', 'the callers page it'],
  ['src/lib/portal.ts', 'bookings', 'one customer'], ['src/lib/portal.ts', 'invoices', 'one customer'],
]
const bad = []
for (const f of readdirSync('src', { recursive: true }).map((x) => 'src/' + String(x).replaceAll('\\', '/')).filter((x) => /\.tsx?$/.test(x))) {
  const s = readFileSync(f, 'utf8')
  for (const m of s.matchAll(new RegExp(`\\.from\\('(${BIG})'\\)\\s*\\.select\\(|\\.rpc\\('(ff_shipments_read)'`, 'g'))) {
    const table = m[1] ?? m[2], call = s.slice(m.index, m.index + 700).split(/\n\s*(?:const|let|if|return|set|\})|;\n|\),\n/)[0]
    if (/\.range\(|\.limit\(|ingle\(|head: true|\.eq\('(?!tenant_id|company)|\.in\(|\.ilike\(|\.or\(/.test(call) || FINE.some((x) => x[0] === f && x[1] === table)) continue
    bad.push(`${f}:${s.slice(0, m.index).split('\n').length} reads ${table} in one go. Use readAll with .order(...).range(from, to).`)
  }
}
assert.deepEqual(bad, [], bad.join('\n'))
console.log('lists: read page by page, 3 checks passed')
