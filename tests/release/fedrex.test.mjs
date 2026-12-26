// Fedrex stays as it is while RKS and Kinetic are worked on: its menu, rights, help pages, sign-in look, own pages and every style rule that names it are
// compared with tests/release/fedrex.json.   node tests/release/fedrex.test.mjs
// A change that is meant for Fedrex: look at what is named, then write the new answers with   node tests/release/fedrex.test.mjs --write
// What the database answers for Fedrex is compared on two local copies: npm run test:release -- --db <copy with the new files> --old <copy before them>
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { build } from 'rolldown'

const args = process.argv.slice(2), root = args.find((a) => !a.startsWith('--')) ?? '.', store = 'tests/release/fedrex.json'
const md5 = (s) => createHash('md5').update(s).digest('hex').slice(0, 12)
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8')
const load = async (file) => import('data:text/javascript;base64,' + Buffer.from((await build({ input: path.join(root, file), write: false, output: { format: 'esm' }, logLevel: 'silent' })).output[0].code).toString('base64'))
const walk = (d) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]))

const now = {}
const { NAV_ITEMS, navShownFor } = await load('src/components/layout/nav.ts')
now['menu'] = NAV_ITEMS.filter((i) => navShownFor(i, 'fedrex')).map((i) => `${i.group} ${i.path} ${i.labelFor?.fedrex ?? i.label}${i.adminOnly ? ' (admin)' : ''}`)
const { CATALOGUE } = await load('src/lib/accessCatalogue.ts')
now['rights'] = CATALOGUE.filter((k) => k.company === 'fedrex').map((k) => `${k.key} | ${k.page} | ${k.label} | ${k.requires ?? ''}`)
const { helpTopicsFor } = await load('src/lib/helpTopics.ts')
now['help pages'] = helpTopicsFor('fedrex').map((t) => `${t.slug} ${md5(JSON.stringify(t))}`)
now['sign-in look'] = [md5(read('src/lib/loginBrand.ts').split("if (kind === 'fedrex')")[1].split('\n  }\n')[0])]
// its own pages and parts, whole
now['own files'] = [...walk('src/pages/cfs'), ...walk('src/lib/cfs'), ...walk('src/components/cfs'), ...walk('src/components/layout').filter((f) => /Fedrex/.test(f))].sort().map((f) => `${f} ${md5(read(f))}`)
// every style rule that names Fedrex, or that names no company at all in a file of one look, is not looked for: only rules with its name
now['style rules'] = [...walk('src/styles'), 'src/index.css'].filter((f) => f.endsWith('.css')).sort().flatMap((f) => {
  const css = read(f).replace(/\/\*[\s\S]*?\*\//g, '')
  const mine = /fedrex/.test(path.basename(f)) ? [css] : css.split('}').filter((r) => /fedrex/i.test(r))
  return mine.length ? [`${f} ${mine.length} rules ${md5(mine.map((r) => r.replace(/\s+/g, ' ').trim()).join('\n'))}`] : []
})

if (args.includes('--write')) { fs.writeFileSync(store, JSON.stringify(now, null, 1) + '\n'); console.log('fedrex: new answers written'); process.exit(0) }
const was = JSON.parse(fs.readFileSync(store, 'utf8')); let bad = 0
for (const k of new Set([...Object.keys(was), ...Object.keys(now)])) {
  const a = was[k] ?? [], b = now[k] ?? []
  for (const x of a.filter((x) => !b.includes(x))) { bad++; console.log(`FAIL Fedrex ${k}: was  ${x}`) }
  for (const x of b.filter((x) => !a.includes(x))) { bad++; console.log(`FAIL Fedrex ${k}: now  ${x}`) }
  if (JSON.stringify(a) !== JSON.stringify(b) && [...a].sort().join() === [...b].sort().join()) { bad++; console.log(`FAIL Fedrex ${k}: the order changed`) }
}
if (bad) { console.log(`fedrex: ${bad} differences`); process.exit(1) }
console.log(`fedrex: the same as before (${Object.values(now).flat().length} answers)`)
