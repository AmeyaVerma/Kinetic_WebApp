// The licences of what the website and the PDFs ship (kr/015).   node scripts/licences.mjs          writes public/third-party-licenses.txt
//                                                                node scripts/licences.mjs --check  stops on a licence that is not on the list below, or an old file
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
const FREE = ['MIT', 'MIT-0', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'BlueOak-1.0.0', 'Zlib', 'OFL-1.1', 'Unlicense', 'CC0-1.0']
// tools that build or test the app and are not part of it
const TOOLS_ONLY = ['MPL-2.0', 'FSL-1.1-MIT', 'CC-BY-4.0']
// the package gives no licence in its package.json; its LICENSE file was read
const READ_BY_HAND = { 'png-js': 'MIT' }
const OUT = 'public/third-party-licenses.txt'
const ok = (l, list) => l.replace(/[()]/g, '').split(/ OR /).some((o) => o.split(/ AND /).every((x) => list.includes(x.trim())))
const bad = [], seen = new Map()
for (const [path, p] of Object.entries(JSON.parse(readFileSync('package-lock.json', 'utf8')).packages)) {
  if (!path) continue
  const name = path.split('node_modules/').pop(), tool = !!(p.dev || p.devOptional), lic = String(p.license ?? READ_BY_HAND[name] ?? 'none given')
  if (!ok(lic, tool ? [...FREE, ...TOOLS_ONLY] : FREE)) bad.push(`${name}@${p.version}: ${lic}${tool ? ' (tool)' : ''}`)
  if (!tool && !p.optional) seen.set(`${name}@${p.version}`, { name, lic, path })
}
if (bad.length) { console.error('Licences to look at before this goes in:\n' + bad.join('\n')); process.exit(1) }
const list = [...seen].sort(([a], [b]) => (a < b ? -1 : 1))
if (process.argv.includes('--check')) {
  const now = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '', miss = list.filter(([id]) => !now.includes(`\n${id} (`)).map(([id]) => id)
  if (miss.length) { console.error(`${OUT} is old. Run: node scripts/licences.mjs\nMissing: ${miss.join(', ')}`); process.exit(1) }
  console.log(`licences: ${list.length} packages in the app, all free to use`); process.exit(0)
}
const texts = new Map()
for (const [id, { lic, path }] of list) {
  const f = existsSync(path) ? readdirSync(path).find((x) => /^(licen[sc]e|copying|ofl)/i.test(x) && !/\.(js|ts)$/.test(x)) : null
  const text = f ? readFileSync(`${path}/${f}`, 'utf8').replace(/\r/g, '').trim() : `(${lic}; the package comes without a licence text)`
  if (!texts.has(text)) texts.set(text, []); texts.get(text).push(`${id} (${lic})`)
}
writeFileSync(OUT, `Software and fonts of others used in this app, with their licences.\nThe Inter files in /fonts, used in PDFs, and the Inter Display and Instrument Serif files of the sign-in pages (Copyright 2016 The Inter Project Authors; Copyright 2022 The Instrument Serif Project Authors, https://github.com/Instrument/instrument-serif) are under the same SIL Open Font License as @fontsource/inter below.\n\n${[...texts].map(([t, ids]) => `${'='.repeat(80)}\n${ids.join('\n')}\n${'-'.repeat(80)}\n${t}\n`).join('\n')}`)
console.log(`${OUT}: ${list.length} packages, ${texts.size} texts`)
