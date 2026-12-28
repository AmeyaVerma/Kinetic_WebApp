// Every database file can be taken back, and is written the way Release & QA runs it.   node tests/release/migrations.test.mjs
import fs from 'node:fs'
const dir = 'supabase/migrations', all = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')), bad = []
const undos = new Set(all.filter((f) => /undo/.test(f)).map((f) => f.match(/^\d+/)?.[0]))
const files = all.filter((f) => !/undo/.test(f))
const FROM_UNDO = 2400, FROM_ONCE = 3600 // older files were released before these rules
for (const f of files) {
  const n = f.match(/^(\d{4})_[a-z0-9_]+\.sql$/i)?.[1]
  if (!n) { if (/^\d/.test(f) && Number(f.match(/^\d+/)[0]) >= FROM_ONCE) bad.push(`${f}: the name must be four digits, _, words`); continue }
  if (Number(n) >= FROM_UNDO && !undos.has(n)) bad.push(`${f}: there is no ${n}_undo.sql`)
  if (Number(n) < FROM_ONCE) continue
  const sql = fs.readFileSync(`${dir}/${f}`, 'utf8')
  if (!/has already been run/.test(sql)) bad.push(`${f}: a second run is not refused`)
  if (/^\s*(?:begin|commit)\s*;/im.test(sql.replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, ''))) bad.push(`${f}: begin or commit inside the file; it runs as one transaction from outside`)
}
const seen = new Map()
for (const f of files) { const n = f.match(/^\d{4}/)?.[0]; if (n && Number(n) >= FROM_ONCE) { if (seen.has(n)) bad.push(`${f}: the number is used twice, also by ${seen.get(n)}`); seen.set(n, f) } }
if (bad.length) { console.log(bad.map((b) => `FAIL ${b}`).join('\n')); process.exit(1) }
console.log(`migrations: ${files.length} files, each from ${FROM_UNDO} on has its undo`)
// from 4006 on every file is written down with its md5, so the release script (scripts/release-sql.mjs) runs only what was tested
{
  const { createHash } = await import('node:crypto'), fs = await import('node:fs')
  const list = new Map(fs.readFileSync('docs/release/sql-md5.txt', 'utf8').trim().split('\n').map((l) => l.split(' ').reverse()))
  const wrong = [...list].filter(([f, m]) => !fs.existsSync(`supabase/migrations/${f}`) || createHash('md5').update(fs.readFileSync(`supabase/migrations/${f}`)).digest('hex') !== m).map(([f]) => f)
  if (wrong.length) { console.error(`docs/release/sql-md5.txt is not right for: ${wrong.join(', ')}. After the last test of a file: cd supabase/migrations && md5sum <file>`); process.exit(1) }
  console.log(`migrations: ${list.size} md5 marks fit`)
}
