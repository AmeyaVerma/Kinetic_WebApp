// Compares the database built from supabase/migrations (0000_baseline.sql and anything newer) with the live database.
// READ ONLY on live: it only runs `supabase db dump` (pg_dump) and the SELECTs in platform.sql against it.
//
// Needs: Docker running, Node 18+, and the live connection string in LIVE_DB_URL
//   (Supabase dashboard > Connect > Session pooler URI, with the database password filled in).
// Run from the repo root:
//   LIVE_DB_URL="postgresql://..." node scripts/baseline/compare-with-live.mjs
// On Windows PowerShell:  $env:LIVE_DB_URL="postgresql://..."; node scripts/baseline/compare-with-live.mjs
//
// Output: baseline-check/ in the repo root (git-ignored) with live_schema.sql, local_schema.sql, schema.diff,
// live_platform.txt, local_platform.txt, platform.diff. Empty diffs = the baseline matches live.
// Expected, harmless differences: the test_archive schema (archived test rows, left out on purpose) and the
// push_config cron key (random per database; it is data, so it does not show here).
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, copyFileSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const live = process.env.LIVE_DB_URL
if (!live) { console.error('Set LIVE_DB_URL first (see the top of this file).'); process.exit(1) }
const repo = resolve(new URL('../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const out = join(repo, 'baseline-check'); mkdirSync(out, { recursive: true })
const projectId = 'sd-baseline-check'
const work = join(tmpdir(), projectId)
const sb = (args, opts = {}) => execFileSync('npx', ['-y', 'supabase@3', ...args], { cwd: work, stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, SUPABASE_TELEMETRY_DISABLED: '1' }, ...opts })
const psql = (url, file) => execFileSync('docker', ['exec', '-i', `supabase_db_${projectId}`, 'psql', url, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { input: readFileSync(file), maxBuffer: 1 << 28 }).toString()

if (existsSync(work)) rmSync(work, { recursive: true, force: true })
mkdirSync(work, { recursive: true })
sb(['init', '--yes'])
mkdirSync(join(work, 'supabase', 'migrations'), { recursive: true })
const migDir = join(repo, 'supabase', 'migrations')
for (const f of readdirSync(migDir).filter(f => f.endsWith('.sql')).sort()) copyFileSync(join(migDir, f), join(work, 'supabase', 'migrations', f))
try {
  console.log('Building a local database from supabase/migrations ...')
  sb(['start', '-x', 'studio,imgproxy,vector,logflare,realtime,edge-runtime,supavisor,mailpit,postgres-meta'])
  sb(['db', 'dump', '--local', '-f', join(out, 'local_schema.sql')])
  console.log('Dumping the live schema (read only) ...')
  sb(['db', 'dump', '--db-url', live, '-f', join(out, 'live_schema.sql')])
  const q = join(repo, 'scripts', 'baseline', 'platform.sql')
  writeFileSync(join(out, 'local_platform.txt'), psql('postgresql://postgres:postgres@localhost:5432/postgres', q))
  writeFileSync(join(out, 'live_platform.txt'), psql(live, q))
} finally {
  try { sb(['stop', '--no-backup']) } catch { /* already stopped */ }
}
const diff = (a, b, name) => {
  let text = ''
  try { execFileSync('git', ['diff', '--no-index', '--no-color', a, b], { cwd: out }) } catch (e) { text = e.stdout.toString() }
  writeFileSync(join(out, name), text)
  const n = text.split('\n').filter(l => /^[-+][^-+]/.test(l)).length
  console.log(`${name}: ${n} differing lines${n ? '' : ' (match)'}`)
}
diff('live_schema.sql', 'local_schema.sql', 'schema.diff')
diff('live_platform.txt', 'local_platform.txt', 'platform.diff')
console.log(`Lines starting with - are on live only; + are in the baseline only. Files are in ${out}`)
