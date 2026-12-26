// Two companies open in two tabs: signing goes by the company of THIS tab, although the other one moved the saved company.   node tests/kinetic/signcompany.run.mjs
import { execFileSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'
const here = path.dirname(fileURLToPath(import.meta.url)), file = (n) => path.join(here, n), src = file('../../src')
const entry = file('_signcompany.entry.mjs'), fake = file('_signcompany.fake.mjs'), out = file('_signcompany.bundle.mjs')
globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} }
let failed = 0
const eq = (what, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) return console.log('ok ', what); failed++; console.log('FAIL', what, 'got', got, 'wanted', want) }
const db = globalThis.__db = { saved: null, asked: [], writes: 0 }
try {
  // the function of the server sees only the saved company: the site sends it none with the call
  writeFileSync(fake, `const db = globalThis.__db
const q = (t) => { let to; const o = { select: () => o, eq: () => (to ? (db.saved = to, db.writes++, Promise.resolve({ error: null })) : o), update: (v) => { to = v.active_tenant_id; return o }, maybeSingle: async () => ({ data: t === 'profiles' ? { active_tenant_id: db.saved } : null, error: null }) }; return o }
export const supabase = { from: q, rpc: async () => ({ data: null, error: null }), functions: { invoke: async (f, { body }) => { db.asked.push([f, body.action, db.saved]); return { data: { ok: true }, error: null } } },
  auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), getSession: async () => ({ data: { session: null } }) }, channel: () => ({ on() { return this }, subscribe() { return this } }) }
export const AUTH_STORAGE_KEY = 'x', SHARED_SESSION = false`)
  writeFileSync(entry, `export { callSignDocument } from '../../src/lib/signDocument'\nexport { useAuthStore } from '../../src/store/useAuthStore'`)
  const b = await rolldown({ input: entry, platform: 'node', logLevel: 'silent', transform: { define: { 'import.meta.env': '{}' } }, plugins: [{ name: 'fake', resolveId: (id) => (/\/supabaseClient$/.test(id) ? fake : null) }] })
  await b.write({ file: out, format: 'esm', codeSplitting: false })
  const { callSignDocument, useAuthStore } = await import(pathToFileURL(out).href)
  useAuthStore.setState({ session: { user: { id: 'me' } }, activeCompanyId: 'rks' })
  db.saved = 'kinetic' // the other tab was used last
  for (const action of ['pin_status', 'set_pin', 'sign', 'sign_approved', 'signed_copy']) { db.saved = 'kinetic'; const r = await callSignDocument({ action }); eq(`${action}: the server is asked with the company of this tab`, [r.data, db.asked.at(-1)], [{ ok: true }, ['sign-document', action, 'rks']]) }
  const n = db.writes; await callSignDocument({ action: 'sign' }); eq('the right one is saved already: nothing is written', db.writes, n)
  // found with grep: scripts/test-release.mjs takes a run file that reads a folder for one that runs every suite there
  const all = execFileSync('grep', ['-rl', "'sign-document'", '.'], { cwd: src, encoding: 'utf8' }).trim().split('\n')
  eq('no page asks the function in another way', all, ['./lib/signDocument.ts'])
} finally { for (const f of [entry, fake, out]) rmSync(f, { force: true }) }
process.exit(failed ? 1 : 0)
