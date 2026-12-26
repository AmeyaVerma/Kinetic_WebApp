// A2: the Kinetic access sets on screen are the ones the database accepts (SQL 3622), and hold no money right.   node tests/access/sets.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { build } from 'rolldown'
const load = async (file) => import('data:text/javascript;base64,' + Buffer.from((await build({ input: file, write: false, output: { format: 'esm' } })).output[0].code).toString('base64'))
const { KL_ACCESS_SETS, RKS_ACCESS_SETS, accessSetsOf } = await load('src/lib/rksAccessSets.ts')
const { CATALOGUE, RETIRED_KEYS } = await load('src/lib/accessCatalogue.ts')
const sql = fs.readFileSync('supabase/migrations/3622_kl_access_sets.sql', 'utf8')
const inSql = Object.fromEntries([...sql.matchAll(/\('kinetic', '(\w+)', array\[([^\]]*)\]\)/g)].map((m) => [m[1], [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort()]))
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
console.log('access sets: all checks passed')
