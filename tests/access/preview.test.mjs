// "Preview as" is view only (kr/072): every database function the app calls is either on the list of reading ones or refused.   node tests/access/preview.test.mjs
//   PREVIEW_DB=<local copy> node tests/access/preview.test.mjs   also compares the list with that database (a reading function is STABLE or IMMUTABLE there)
//   ... --write   puts the changing functions the app calls into tests/access/preview-writes.txt (look at the difference before you commit it)
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { build } from 'rolldown'
const load = async (file) => { const { output } = await build({ input: file, write: false, output: { format: 'esm' } }); return import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64')) }
const { PREVIEW_READS } = await load('src/lib/previewReads.ts')
const { previewBlocks, setPreviewGuard } = await load('src/lib/previewGuard.ts')
const LIST = 'tests/access/preview-writes.txt'
const called = new Set()
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.tsx?$/.test(p)) for (const m of fs.readFileSync(p, 'utf8').matchAll(/\brpc\(\s*(?:<[^>]*>)?\s*'([a-z0-9_]+)'/g)) called.add(m[1]) } }
walk('src')
if (process.argv.includes('--write')) fs.writeFileSync(LIST, [...called].filter((n) => !PREVIEW_READS.has(n)).sort().join('\n') + '\n')
const writes = new Set(fs.readFileSync(LIST, 'utf8').trim().split('\n'))
const both = [...PREVIEW_READS].filter((n) => writes.has(n)), unknown = [...called].filter((n) => !PREVIEW_READS.has(n) && !writes.has(n))
assert.deepEqual(both, [], 'on both lists')
assert.deepEqual(unknown, [], `new functions: put a reading one in src/lib/previewReads.ts, a changing one in ${LIST}`)

const R = 'https://x.example/rest/v1/', S = 'https://x.example/storage/v1/object/'
assert.equal(previewBlocks(R + 'rpc/purchase_doc_details_set', 'POST'), false) // no preview: nothing is stopped
setPreviewGuard(true)
for (const n of writes) assert.equal(previewBlocks(R + 'rpc/' + n, 'POST'), true, n)
for (const n of ['purchase_doc_details_set', 'rks_invoice_approval_decide', 'rks_new_booking', 'change_sailing_dates', 'booking_clear_for_reuse', 'a_function_nobody_listed']) assert.equal(previewBlocks(R + 'rpc/' + n, 'POST'), true, n)
for (const n of ['my_access', 'person_grants', 'search_bookings', 'kl_do_board']) assert.equal(previewBlocks(R + 'rpc/' + n, 'POST'), false, n)
for (const m of ['POST', 'PATCH', 'PUT', 'DELETE']) assert.equal(previewBlocks(R + 'bookings?id=eq.1', m), true)
assert.equal(previewBlocks(R + 'bookings?select=id', 'GET'), false)
assert.equal(previewBlocks(S + 'sign/ff-doc-files/a.pdf', 'POST'), false); assert.equal(previewBlocks(S + 'ff-doc-files/a.pdf', 'POST'), true); assert.equal(previewBlocks(S + 'upload/sign/ff-doc-files/a.pdf', 'POST'), true); assert.equal(previewBlocks(S + 'ff-doc-files', 'DELETE'), true)
assert.equal(previewBlocks('https://x.example/functions/v1/zoho-invoice', 'POST'), true); assert.equal(previewBlocks('https://x.example/auth/v1/token', 'POST'), false)
setPreviewGuard(false)

const db = process.env.PREVIEW_DB
if (db) {
  const rows = execFileSync('psql', ['-h', '/var/run/postgresql', '-U', 'postgres', '-d', db, '-XAtc', "select proname, bool_or(provolatile = 'v') from pg_proc where pronamespace = 'public'::regnamespace group by 1"]).toString().trim().split('\n').map((l) => l.split('|'))
  const vol = new Map(rows.map(([n, v]) => [n, v === 't']))
  assert.deepEqual([...PREVIEW_READS].filter((n) => vol.get(n) !== false), [], 'listed as reading, but it can change something or is not there')
  assert.deepEqual([...writes].filter((n) => vol.get(n) === false), [], 'only reads in the database: it belongs in previewReads.ts')
}
console.log(`preview: ${PREVIEW_READS.size} reading functions, ${writes.size} refused${db ? ', the database agrees' : ''}`)
