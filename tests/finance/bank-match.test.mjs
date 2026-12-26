// Bank matching words (SQL 2010). node tests/finance/bank-match.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const src = readFileSync(new URL('../../src/components/finance/section/bankMatchText.ts', import.meta.url), 'utf8')
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText
const m = await import('data:text/javascript,' + encodeURIComponent(js))

const link = { id: '1', kind: 'receipt', amount: 118000, booking_ref: 'RKSF2627000018', doc_no: 'RKS2627058', bill_source: null, by: 'Ameya', at: '2026-12-19T10:00:00Z' }
assert.equal(m.linkLabel(link), 'Payment on RKS2627058')
assert.equal(m.linkLabel({ ...link, kind: 'bill', bill_source: 'zoho', doc_no: 'MAEU-1' }), 'Zoho bill MAEU-1 on RKSF2627000018')
assert.equal(m.linkLabel({ ...link, kind: 'booking' }), 'Booking RKSF2627000018')

let c = m.matchChip(118000, { left: 0, links: [link], suggestions: [] })
assert.equal(c.tone, 'matched')
assert.equal(c.text, 'ERP: Payment on RKS2627058 · by Ameya')
assert.match(c.title, /matched by Ameya on 2026-12-19/)
c = m.matchChip(150000, { left: 32000, links: [link, { ...link, id: '2', kind: 'booking' }], suggestions: [] })
assert.equal(c.text, 'ERP: Payment on RKS2627058 + 1 more · by Ameya · ₹32,000.00 not matched')
c = m.matchChip(5000, { left: 5000, links: [], suggestions: [{ kind: 'invoice', doc_no: 'RKS2627077', confidence: 'High', party: 'ACME', reasons: 'amount equals the balance' }] })
assert.deepEqual([c.tone, c.text], ['suggested', 'Suggested: invoice RKS2627077 · High'])
assert.equal(m.matchChip(10, undefined).tone, 'none')
assert.equal(m.round2(1.005 + 0.004), 1.01)
console.log('bank-match words ok')
// hover on Zoho's tag says what the ERP matched the line to
let h = m.matchHover('matched', 118000, { left: 0, links: [link], suggestions: [] })
assert.match(h, /^Zoho shows this line as matched in Zoho Books\. In the ERP: Payment on RKS2627058 \(₹1,18,000\.00\), matched by Ameya on 2026-12-19\./)
assert.match(h, /Click the line to see, confirm, remove or match it\.$/)
h = m.matchHover('uncategorized', 5000, { left: 5000, links: [], suggestions: [{ kind: 'invoice', doc_no: 'RKS2627077', confidence: 'High' }] })
assert.match(h, /^Not matched in the ERP yet\. Suggested: invoice RKS2627077 \(High\)\./)
assert.match(m.matchHover('matched', 10, undefined), /Not matched in the ERP yet/)
console.log('bank-match hover ok')

// D2 (SQL 3663): a number without a freight id is an NVOCC booking
{
  const { bookingPath } = await import('../../src/components/finance/section/bankMatchText.ts')
  if (bookingPath({ booking_id: 'x', booking_ref: 'RKSF1' }) !== '/freight/RKSF1' || bookingPath({ booking_id: null, booking_ref: 'KLNVO1' }) !== '/nvocc/KLNVO1' || bookingPath({ booking_id: null, booking_ref: null }) !== '') throw new Error('bookingPath')
  console.log('ok: a match opens its freight or NVOCC booking')
}
