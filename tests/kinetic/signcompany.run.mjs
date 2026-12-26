// Two companies open in two windows: signing goes by the company of THIS one, named in the call itself; the saved company, which the other window goes by, is not touched.   node tests/kinetic/signcompany.run.mjs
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
  writeFileSync(fake, `const db = globalThis.__db
const q = (t) => { let to; const o = { select: () => o, eq: () => (to ? (db.saved = to, db.writes++, Promise.resolve({ error: null })) : o), update: (v) => { to = v.active_tenant_id; return o }, maybeSingle: async () => ({ data: t === 'profiles' ? { active_tenant_id: db.saved } : null, error: null }) }; return o }
export const supabase = { from: q, rpc: async () => ({ data: null, error: null }), functions: { invoke: async (f, { body, headers }) => { db.asked.push([f, body.action, headers?.['x-sd-company'] ?? null]); return { data: { ok: true }, error: null } } },
  auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), getSession: async () => ({ data: { session: null } }) }, channel: () => ({ on() { return this }, subscribe() { return this } }) }
export const AUTH_STORAGE_KEY = 'x', SHARED_SESSION = false`)
  writeFileSync(entry, `export { callSignDocument } from '../../src/lib/signDocument'\nexport { useAuthStore } from '../../src/store/useAuthStore'\nexport { setTabCompany } from '../../src/lib/portalHost'`)
  const b = await rolldown({ input: entry, platform: 'node', logLevel: 'silent', transform: { define: { 'import.meta.env': '{}' } }, plugins: [{ name: 'fake', resolveId: (id) => (/\/supabaseClient$/.test(id) ? fake : null) }] })
  await b.write({ file: out, format: 'esm', codeSplitting: false })
  const { callSignDocument, useAuthStore, setTabCompany } = await import(pathToFileURL(out).href)
  const companies = [['k', 'Kinetic Line', 'kinetic'], ['r', 'RKS Global Logistics', 'rks'], ['f', 'Fedrex Terminals', undefined]].map(([id, name, kind]) => ({ id, name, kind, role: 'admin' }))
  for (const address of [null, 'own']) for (const [id, want] of [['k', 'kinetic'], ['r', 'rks'], ['f', 'fedrex']]) {
    setTabCompany(address && want); useAuthStore.setState({ session: { user: { id: 'me' } }, companies, activeCompanyId: id }); db.saved = 'the other window'; db.asked = []
    for (const action of ['pin_status', 'set_pin', 'sign', 'sign_approved', 'signed_copy']) await callSignDocument({ action })
    eq(`${want} on screen, ${address ? 'on its own address' : 'on www, vercel.app or localhost'}: every call names it`, db.asked, ['pin_status', 'set_pin', 'sign', 'sign_approved', 'signed_copy'].map((a) => ['sign-document', a, want]))
    eq('and the saved company stays as the other window left it', [db.saved, db.writes], ['the other window', 0])
  }
  useAuthStore.setState({ companies: [], activeCompanyId: null }); setTabCompany('kinetic'); await callSignDocument({ action: 'signed_copy' }); eq('a portal login: the company of the address', db.asked.at(-1)[2], 'kinetic')
  setTabCompany(null); await callSignDocument({ action: 'signed_copy' }); eq('no company known: none is named', db.asked.at(-1)[2], null)
  // found with grep: scripts/test-release.mjs takes a run file that reads a folder for one that runs every suite there
  const all = execFileSync('grep', ['-rl', "'sign-document'", '.'], { cwd: src, encoding: 'utf8' }).trim().split('\n')
  eq('no page asks the function in another way', all, ['./lib/signDocument.ts'])
} finally { for (const f of [entry, fake, out]) rmSync(f, { force: true }) }
process.exit(failed ? 1 : 0)
