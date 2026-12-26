// Access rules that live in two places (RKS audit, 25 Dec 2026; SQL 3331 to 3335).   node tests/access/run.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { build } from 'rolldown'

const sql = (f) => fs.readFileSync(`supabase/migrations/${f}`, 'utf8')
const names = (t) => [...t.matchAll(/'([A-Za-z_.0-9]+)'/g)].map((m) => m[1])
const load = async (file) => {
  const { output } = await build({ input: file, write: false, output: { format: 'esm' } })
  return import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
}
const files = []
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.tsx?$/.test(p)) files.push(p) } }
walk('src')
const code = files.filter((f) => !f.endsWith('accessCatalogue.ts')).map((f) => fs.readFileSync(f, 'utf8')).join('\n')

// F189: a retired box is read by nothing, and the list on the screen side is the list in the database
const { RETIRED_KEYS, CATALOGUE } = await load('src/lib/accessCatalogue.ts')
const retiredSql = ['3333_permission_boxes.sql', '3622_kl_access_sets.sql'].flatMap((f) => names(sql(f).split('set retired = true where key in (')[1].split(');')[0]))
assert.deepEqual([...RETIRED_KEYS].sort(), retiredSql.sort())
for (const k of RETIRED_KEYS) {
  assert.ok(CATALOGUE.some((c) => c.key === k), `${k} is not a permission`)
  if (k !== 'home.card.fx.view') assert.ok(!code.includes(`'${k}'`), `${k} is retired but a screen reads it`)
}

// F25: the portal documents a screen offers are the ones the database accepts
const slots = names(sql('3332_portal_and_staff_reads.sql').split('coalesce(p_slot in (')[1].split(')')[0])
const offered = names(fs.readFileSync('src/lib/ffDocs.ts', 'utf8').split('PORTAL_SLOTS: SlotKey[] = [')[1].split(']')[0])
assert.deepEqual(offered.sort(), slots.sort())
for (const bad of ['MBL', 'MBL_DRAFT', 'LINE_LOCAL_INV', 'LINE_FREIGHT_INV', 'TDS_LETTER', 'JOB_ORDER', 'BOOKING_REQUEST_MAIL', 'PAYMENT_PROOF']) assert.ok(!offered.includes(bad), `${bad} must never be offered`)

// F27: only Admin and Accounts portal logins see money
const { roleCan } = await load('src/lib/portalRoles.ts')
assert.deepEqual(['Admin', 'Operations', 'Accounts', 'Viewer', 'Booker'].filter((r) => roleCan(r, 'accounts')), ['Admin', 'Accounts'])

// F40: exactly these boxes leave Dhananjay, and what he needs for documents and containers stays
const data = sql('3334_data_staff_rights.sql')
const gone = names(data.split("8b16fab2-7df4-442e-adf7-4275c75bc2cd' and key in (")[1].split(');')[0])
assert.equal(gone.length, 13)
for (const keep of ['rb.documents.use', 'rb.documents.upload.use', 'rb.documents.generate.use', 'rb.documents.issue.use', 'rb.documents.check_bl.use', 'rb.shipment.use', 'rb.lifecycle.use', 'dsr.import.view', 'dsr.sheets.view', 'rb.job_order.send.use'])
  assert.ok(!gone.includes(keep), `${keep} must stay`)

// F35: only test logins, never a real person
const ids = names(sql('3335_data_test_logins.sql').replace(/-/g, '_')).filter((x) => /^[0-9a-f]{8}_/.test(x))
assert.equal(new Set(ids).size, 19)
for (const real of ['be7d3715', '0137b53c', '8b16fab2', '594349ec', '2aee237f', '75e73303', '03fa248f', '382a6c3e']) assert.ok(!ids.some((i) => i.startsWith(real)), 'a real person is on the list')
console.log('access: all checks passed')
