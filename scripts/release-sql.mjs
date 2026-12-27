// kr/027: runs numbered database files one after the other, and stops at the first thing that is not right.
//
//   node scripts/release-sql.mjs plan 4006 4007         checks the files and says what would run; opens no database
//   node scripts/release-sql.mjs run  4006 4007         runs them, one transaction each, on the database of the usual PG settings (PGHOST, PGUSER, PGDATABASE, ...)
//   node scripts/release-sql.mjs undo 4007              one file back
//
// "run" on a database that is not local, and every "undo", wait for a person who types the words asked for. There is no switch to skip that, and without a keyboard they refuse.
// For each file: its md5 is the one written down (docs/release/sql-md5.txt), its undo is there, all lower numbers given come first, it has not been run before, and after it its marker is there.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'

const DIR = process.env.SQL_DIR || 'supabase/migrations', LIST = process.env.SQL_LIST || 'docs/release/sql-md5.txt'
const [what, ...given] = process.argv.slice(2)
const stop = (t) => { console.error(`STOP  ${t}`); process.exit(1) }
if (!['plan', 'run', 'undo'].includes(what) || !given.length || given.some((n) => !/^\d{4}$/.test(n))) stop('Say plan, run or undo, and the numbers of the files.')
if (what === 'undo' && given.length > 1) stop('Undo one file at a time, the newest first.')

const all = readdirSync(DIR), md5 = (f) => createHash('md5').update(readFileSync(`${DIR}/${f}`)).digest('hex')
const known = new Map((existsSync(LIST) ? readFileSync(LIST, 'utf8') : '').split('\n').map((l) => l.trim().split(/\s+/)).filter((x) => x.length === 2).map(([m, f]) => [f, m]))
const files = given.map((n) => {
  const f = all.filter((x) => x.startsWith(`${n}_`) && x.endsWith('.sql') && !/_(undo|proof)\.sql$/.test(x))
  if (f.length !== 1) stop(`${n}: ${f.length ? 'more than one file has this number' : 'there is no such file'}.`)
  const undo = `${n}_undo.sql`
  if (!all.includes(undo)) stop(`${n}: there is no ${undo}.`)
  for (const x of [f[0], undo]) { if (!known.has(x)) stop(`${x} is not in ${LIST}.`); if (known.get(x) !== md5(x)) stop(`${x} is not the file that was tested: its md5 is another one.`) }
  return { n, f: f[0], undo }
})
if (files.some((x, i) => i && x.n <= files[i - 1].n)) stop('Give the numbers from low to high, each once.')
console.log(files.map((x) => `ok    ${x.f}  ${md5(x.f)}  undo ready`).join('\n'))
if (what === 'plan') process.exit(0)

const psql = (a, input) => spawnSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', ...a], { input, encoding: 'utf8', timeout: 300_000 })
const ask = (q) => { const r = psql(['-At', '-c', q]); if (r.status !== 0) stop(`The database does not answer: ${(r.stderr || String(r.error ?? '')).trim().split('\n')[0]}`); return r.stdout.trim() }
const marker = (n) => ask(`select count(*) from public._functions_before where migration = ${n} and signature = '(done)'`) !== '0'
const run = (f) => { const r = psql(['-1', '-f', '-'], readFileSync(`${DIR}/${f}`, 'utf8')); return r.status === 0 ? null : (r.stderr || String(r.error ?? 'psql stopped')).trim() }
const where = `${process.env.PGDATABASE || 'postgres'} on ${process.env.PGHOST || 'this machine'}`
const local = !process.env.PGHOST || /^(\/|localhost$|127\.0\.0\.1$)/.test(process.env.PGHOST)

async function typed(words) {
  if (!process.stdin.isTTY) stop(`This needs a person at the keyboard who types: ${words}`)
  const rl = createInterface({ input: process.stdin, output: process.stdout }), a = await rl.question(`Type "${words}" to go on with ${where}: `)
  rl.close(); if (a.trim() !== words) stop('Not typed. Nothing was changed.')
}

if (what === 'undo') {
  const x = files[0]
  if (!marker(x.n)) stop(`${x.n} is not on this database.`)
  const later = ask(`select coalesce(string_agg(distinct migration::text, ', '), '') from public._functions_before where signature = '(done)' and migration > ${x.n} and migration < 9000`)
  if (later) console.log(`Look: files with a higher number are there too: ${later}. They may stand on this one.`)
  await typed(`undo ${x.n}`)
  const e = run(x.undo); if (e) stop(`${x.undo} failed and changed nothing:\n${e}`)
  if (marker(x.n)) stop(`${x.undo} ran, but the marker of ${x.n} is still there. Look at it now.`)
  console.log(`done  ${x.n} is undone on ${where}`); process.exit(0)
}

for (const x of files) if (marker(x.n)) stop(`${x.n} is on this database already. Nothing was run.`)
if (!local) await typed(`run ${files.map((x) => x.n).join(' ')}`)
const done = []
for (const x of files) {
  const e = run(x.f)
  if (e || !marker(x.n)) {
    console.error(e ? `${x.f} failed and changed nothing:\n${e}` : `${x.f} ran, but its marker is not there.`)
    stop(done.length ? `Run before it: ${done.join(', ')}. They stay. To take one back, the newest first (it asks): node scripts/release-sql.mjs undo ${done.at(-1)}` : 'Nothing else was run.')
  }
  done.push(x.n); console.log(`done  ${x.f}`)
}
console.log(`All ${done.length} are on ${where}.`)
