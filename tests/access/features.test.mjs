// The company switches (SQL 3620, src/lib/features.ts).   node tests/access/features.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { build } from 'rolldown'

const sql = fs.readFileSync('supabase/migrations/3620_features.sql', 'utf8'), undo = fs.readFileSync('supabase/migrations/3620_undo.sql', 'utf8')
const inSql = [...sql.split('cross join (values')[1].split(') v(key, note)')[0].matchAll(/^\s*\('([a-z_]+)',/gm)].map((m) => m[1])
const inUndo = [...undo.split('where key in (')[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).filter((k) => k !== 'reload schema')
const later = fs.readFileSync('supabase/migrations/3810_portal_rules_switch.sql', 'utf8') // the customer portal switch came later
assert.ok(/select t\.id, 'portal_rules', 'false'::jsonb/.test(later) && /company_kind = 'kinetic'/.test(later), 'portal_rules starts off, for Kinetic only')
assert.ok(/select t\.id, v\.key, 'false'::jsonb/.test(sql), 'every new switch starts off')
assert.ok(/where t\.company_kind = 'kinetic'/.test(sql), 'rows for Kinetic only')

// the screen side, with a made-up store and server
const stubs = {
  '../store/useAuthStore': `import { create } from 'zustand'; export const useAuthStore = create(() => ({ session: null, activeCompanyId: null, companies: [] })); export const assertActiveCompany = async () => { globalThis.T.put++ }`,
  './supabaseClient': `export const supabase = { rpc: async (n) => { globalThis.T.asked.push(n); return globalThis.T.answer() } }`,
}
const { output } = await build({
  input: 'virtual:in', write: false, output: { format: 'esm' }, transform: { define: { 'process.env.NODE_ENV': '"production"' } },
  plugins: [{ name: 's', resolveId: (id) => (id === 'virtual:in' ? id : stubs[id] ? `\0${id}` : null),
    load: (id) => (id === 'virtual:in' ? `export * from '${process.cwd()}/src/lib/features.ts'; export { useAuthStore } from '../store/useAuthStore'` : stubs[id.slice(1)] ?? null) }],
})
globalThis.T = { asked: [], put: 0, answer: () => ({ data: ['kinetic_rules', 'salary'], error: null }) }
const m = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
const { FEATURE_KEYS, isFeatureKey, featureOn, startFeatures, useAuthStore } = m
// a switch added by a later migration: its own file makes the row (off, Kinetic only) and its own undo takes it away
const LATER = { bl_auto_sign: '3720_kl_bl_auto_sign', bl_approval_screen: '3740_kl_bl_approval_screen', bl_si_compare: '3740_kl_bl_approval_screen', portal_rules: '3810_portal_rules_switch', agent_portal: '3840_kl_agent_access' }
for (const [k, f] of Object.entries(LATER)) {
  const up = fs.readFileSync(`supabase/migrations/${f}.sql`, 'utf8'), down = fs.readFileSync(`supabase/migrations/${f.slice(0, 4)}_undo.sql`, 'utf8')
  assert.match(up, new RegExp(`select t\\.id, '${k}', 'false'::jsonb,.*where t\\.company_kind = 'kinetic'`), `${k} starts off, for Kinetic only`)
  assert.ok(down.includes(`delete from public.kl_settings where key = '${k}'`), `${k}: the undo takes it away`)
}
assert.deepEqual([...FEATURE_KEYS], [...inSql, ...Object.keys(LATER)], 'the list on screen is the list in the database, in the same order')
assert.deepEqual(inUndo, inSql, 'the undo takes the same list away')
assert.equal(new Set(inSql).size, inSql.length, 'no key twice')
assert.ok(isFeatureKey('salary') && !isFeatureKey('kinetic_rules'))

const companies = [{ id: 'k', name: 'Kinetic Line', kind: 'kinetic' }, { id: 'r', name: 'RKS Global Logistics', kind: 'rks' }, { id: 'f', name: 'Fedrex Terminals', kind: 'fedrex' }, { id: 'n', name: 'Some other name', kind: 'rks' }]
const open = (id, who = 'p') => useAuthStore.setState({ session: { user: { id: who } }, companies, activeCompanyId: id })
const settle = () => new Promise((r) => setTimeout(r, 5))
assert.equal(featureOn('salary'), false, 'nobody signed in')
startFeatures()
open('k'); assert.equal(featureOn('salary'), false, 'false until the answer is here')
await settle(); assert.equal(featureOn('salary'), true); assert.equal(featureOn('my_work'), false)
open('r'); assert.equal(featureOn('my_work'), true, 'RKS has every feature, at once'); await settle()
assert.equal(T.asked.length, 1, 'RKS does not ask')
open('n'); assert.equal(featureOn('my_work'), true, 'the mark decides, not the name')
T.answer = () => ({ data: [], error: null }); open('f'); assert.equal(featureOn('salary'), false, "never another company's answer"); await settle(); assert.equal(featureOn('salary'), false)
T.answer = () => ({ data: null, error: { code: 'PGRST202', message: 'no function' } }); open('k', 'q'); await settle()
assert.equal(featureOn('salary'), false, 'the database without the switches: off'); assert.equal(T.asked.length, 3, 'and it is not asked again')
T.answer = () => ({ data: ['*'], error: null }); open('k', 'z'); await settle()
assert.equal(featureOn('salary'), false, "RKS's answer is not used for Kinetic"); assert.equal(T.put, 1, 'the open company is put back first')
console.log(`features: all checks passed (${FEATURE_KEYS.length} switches)`)
process.exit(0)
