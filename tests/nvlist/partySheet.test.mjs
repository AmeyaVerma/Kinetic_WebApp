// The arrival sheet on a customer's page, MD view (Siddharth, 31 Dec): that customer's bookings only, and no picks shared with the full sheet.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const src = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), 'utf8')
const one = src('components/customers/CustomerArrivalSheet.tsx'), page = src('components/customers/Customer360.tsx')
assert.match(one, /x\.partyId === partyId && dsrOpen\(x\)/, 'the freight sheet holds this customer\'s open bookings only, by the customer\'s record')
assert.match(src('pages/kinetic/klNvItems.ts'), /b\.bookingPartyId \? b\.bookingPartyId === partyId/, 'NVOCC: by the customer\'s record; the name only where a booking has none')
assert.match(page, /useKlMdView\(\) && access\.can\('dsr\.sheets\.view'\)/, 'only in the MD view, and only with the right to the sheet')
for (const f of ['components/ops/OpsCustomerSheet.tsx', 'components/kinetic/KlNvoccSheet.tsx']) {
  const s = src(f)
  assert.match(s, /\{only === undefined && <label[^>]*>Customer/, `${f}: no customer to pick on one customer's page`)
  assert.match(s, /const customerName = only \?\?/, `${f}: the heading and the files carry this customer's name`)
}
assert.match(src('components/ops/OpsCustomerSheet.tsx'), /if \(only !== undefined\) \{ entrySet\(ONE_STORE, f\); return \}/, 'the picks here never change the full sheet')
console.log('customer page arrival sheet: ok')
assert.match(src('components/ops/ops.css'), /html\[data-tenant\]:not\(#x\) main \.ops-sheet-table thead th \{ color: var\(--rail-text-active\) !important/, 'the headings of the sheet stay readable on navy')
