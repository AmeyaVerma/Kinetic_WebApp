// A2: the Kinetic access sets on screen are the ones the database accepts (SQL 3622), and hold no money right.   node tests/access/sets.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { build } from 'rolldown'
const load = async (file) => import('data:text/javascript;base64,' + Buffer.from((await build({ input: file, write: false, output: { format: 'esm' } })).output[0].code).toString('base64'))
const { KL_ACCESS_SETS, RKS_ACCESS_SETS, accessSetsOf, setDifference } = await load('src/lib/rksAccessSets.ts')
const { CATALOGUE, RETIRED_KEYS } = await load('src/lib/accessCatalogue.ts')
const sql = fs.readFileSync('supabase/migrations/3622_kl_access_sets.sql', 'utf8')
const inSql = Object.fromEntries([...sql.matchAll(/\('kinetic', '(\w+)', array\[([^\]]*)\]\)/g)].map((m) => [m[1], [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort()]))
// 3731 adds the five "remove or archive" boxes of the masters to two of them
const more = [...fs.readFileSync('supabase/migrations/3731_kl_sets_keep_rights.sql', 'utf8').match(/k text\[\] := array\[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((x) => x[1])
assert.equal(more.length, 5)
for (const n of ['Documents', 'Accounts']) inSql[n] = [...inSql[n], ...more].sort()
for (const n of Object.keys(inSql)) inSql[n] = [...inSql[n], 'home.doc_drop.use'].sort() // 4001: Doc Drop on Home, in every set
for (const n of Object.keys(inSql)) if (inSql[n].includes('rb.container.use')) inSql[n] = [...inSql[n], 'rb.container.remove.use'].sort() // 4018: removing a container
assert.deepEqual(Object.keys(inSql).sort(), ['Accounts', 'Containers', 'Documents'])
for (const [name, { keys }] of Object.entries(KL_ACCESS_SETS)) {
  assert.deepEqual([...keys].sort(), inSql[name], name)
  assert.equal(new Set(keys).size, keys.length, `${name} has a key twice`)
  for (const k of keys) {
    const c = CATALOGUE.find((x) => x.key === k)
    assert.ok(c?.company !== 'fedrex', `${name}: ${k} is a Fedrex box`) // a few Kinetic boxes are only in the database; sets-db.sql looks there
    assert.ok(!RETIRED_KEYS.includes(k), `${name}: ${k} does nothing`)
    assert.ok(!c?.requires || keys.includes(c.requires), `${name}: ${k} needs ${c?.requires}`)
  }
  assert.ok(!keys.some((k) => /rates|profit|\.gp|soa\.|agreement|payroll|compensation|^hr\.|slot/.test(k)), `${name} holds a money or salary right`)
}
assert.ok(!KL_ACCESS_SETS.Containers.keys.some((k) => /^acc\.|^fin\.|invoic|amounts/.test(k)))
// an RKS set is never a Kinetic set
for (const r of Object.values(RKS_ACCESS_SETS)) for (const k of Object.values(inSql)) assert.notDeepEqual([...r.keys].sort(), k)
assert.deepEqual(accessSetsOf('fedrex'), {})
// Reset takes nothing away that the set holds, not even a box that only an Admin can open; and it never offers to add one
assert.deepEqual(setDifference(['a', 'b'], ['a', 'b', 'c'], new Set(['b'])), { add: [], remove: ['c'] })
assert.deepEqual(setDifference(['a', 'b'], [], new Set(['b'])), { add: ['a'], remove: [] })
console.log('access sets: all checks passed')
