// Remove on a freshly opened Kinetic booking: the store holds no charges yet, and the line must go all the same, or say why not.   node tests/kinetic/ratesremove.run.mjs
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'
const here = path.dirname(fileURLToPath(import.meta.url)), file = (n) => path.join(here, n)
const fake = file('_ratesremove.fake.mjs'), out = file('_ratesremove.bundle.mjs')
const db = globalThis.__db = { lines: ['a', 'b'], calls: [], refuse: null }
let failed = 0
const eq = (what, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) return console.log('ok ', what); failed++; console.log('FAIL', what, 'got', got, 'wanted', want) }
try {
  writeFileSync(fake, `const db = globalThis.__db, take = (id) => { const had = db.lines.includes(id); db.lines = db.lines.filter((x) => x !== id); return had }
export const supabase = {
  rpc: async (fn, p) => { db.calls.push([fn, p]); if (db.refuse) return { error: { message: db.refuse } }; take(p.p_id); return { error: null } },
  from: () => ({ delete: () => ({ eq: (_, id) => ({ select: async () => (db.refuse ? { data: null, error: { message: db.refuse } } : { data: take(id) ? [{ id }] : [], error: null }) }) }) }),
}`)
  const b = await rolldown({ input: file('../../src/components/kinetic/klTakeOffCharge.ts'), platform: 'node', logLevel: 'silent', resolve: { alias: { '../../lib/supabaseClient': fake } } })
  await b.write({ file: out, format: 'esm' })
  const { takeOffCharge } = await import(pathToFileURL(out).href)
  eq('with a reason: taken out', [await takeOffCharge('a', 'typed on the wrong booking'), db.lines], [null, ['b']])
  eq('asked for by the id on screen', db.calls, [['hide_record', { p_kind: 'charge', p_id: 'a', p_reason: 'typed on the wrong booking' }]])
  db.refuse = 'Not allowed.'
  eq('refused: said, and the line is still there', [await takeOffCharge('b', 'typed on the wrong booking'), await takeOffCharge('b'), db.lines], ['Not allowed.', 'Not allowed.', ['b']])
  db.refuse = null
  eq('without the switch: deleted', [await takeOffCharge('b'), db.lines], [null, []])
  eq('nothing was there to delete: said', await takeOffCharge('b'), 'Reload and try again.')
  const tab = readFileSync(file('../../src/components/kinetic/KlRatesTab.tsx'), 'utf8')
  eq('the page takes a line off this way and not through the store', [tab.includes('takeOffCharge(l.id, why)'), tab.includes('removeCharge')], [true, false])
} finally { for (const f of [fake, out]) rmSync(f, { force: true }) }
process.exit(failed ? 1 : 0)
