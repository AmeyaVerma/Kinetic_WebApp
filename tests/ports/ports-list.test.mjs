// The UN port list as the database takes it (public/data/ports-un-locode.tsv), and a BL number over it. node tests/ports/ports-list.test.mjs
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { portLocode } from '../../src/lib/pdf/klBlNumber.ts'
let bad = 0, ok = 0
const eq = (a, b, what) => { if (a === b) ok++; else { bad++; console.error(`FAIL ${what}: ${a} instead of ${b}`) } }
const text = readFileSync(new URL('../../public/data/ports-un-locode.tsv', import.meta.url), 'utf8')
const sql = readFileSync(new URL('../../supabase/migrations/4121_ports_un_list.sql', import.meta.url), 'utf8')
eq(createHash('md5').update(text).digest('hex'), /md5\(content\) = '([0-9a-f]{32})'/.exec(sql)[1], 'SQL 4121 takes this very file')
const rows = text.trimEnd().split('\n').map((l) => l.split('\t'))
eq(rows.length, Number(/from un\) <> (\d+)/.exec(sql)[1]), 'the number of ports in SQL 4121')
eq(rows.filter((r) => r.length !== 5 || !/^[A-Z]{2}[A-Z0-9]{3}$/.test(r[0]) || !r[1] || !r[2] || !/^[01]$/.test(r[4])).length, 0, 'every line has a code, a name, a country and a size')
eq(new Set(rows.map((r) => r[0])).size, rows.length, 'no code twice')
eq(new Set(rows.map((r) => r[1].toLowerCase().replace(/[^a-z0-9]+/g, ' '))).size, rows.length, 'no name twice')
eq(rows.filter((r) => /[^\x20-\x7e]/.test(r[1]) || /[()]/.test(r[1])).length, 0, 'names can be typed on any keyboard, and have no brackets')
const at = Object.fromEntries(rows.map((r) => [r[0], r]))
for (const [code, name] of Object.entries({ AEFJR: 'Fujairah', ITVCE: 'Venice', ITGOA: 'Genoa', INNSA: 'Nhava Sheva', INMUN: 'Mundra', AEJEA: 'Jebel Ali', INBOM: 'Mumbai', IRBND: 'Bandar Abbas', DEHAM: 'Hamburg', NLRTM: 'Rotterdam' })) { eq(at[code]?.[1], name, code); eq(at[code]?.[4], '1', `${code} is shown first`) }
// what a BL page reads: the big ports and the booking's own. Each gives its own code, also where a smaller port shares the name
const main = rows.filter((r) => r[4] === '1').map((r) => ({ name: r[1], code: r[0] }))
eq(main.filter((p) => /^[A-Z]{5}$/.test(p.code) && portLocode(p.name.toUpperCase(), main) !== p.code).map((p) => p.name).join(), '', 'every big port gives its own code')
const small = rows.filter((r) => r[4] === '0' && /^[A-Z]{5}$/.test(r[0]))
eq(small.filter((r) => portLocode(r[1].toUpperCase(), [...main, { name: r[1], code: r[0] }]) !== r[0]).map((r) => r[1]).slice(0, 5).join(), '', 'every small port gives its own code when it is on the booking')
for (const [t, c] of [['JEBEL ALI ,UAE', 'AEJEA'], ['MUNDRA PORT SEZ', 'INMUN'], ['PORT KLANG, MALAYSIA', 'MYPKG'], ['FUJAIRAH PORT, UAE', 'AEFJR'], ['HAMBURG, GERMANY', 'DEHAM']]) eq(portLocode(t, main), c, t)
console.log(`ports list: ${ok} checks passed${bad ? `, ${bad} FAILED` : ''}`)
process.exit(bad ? 1 : 0)
