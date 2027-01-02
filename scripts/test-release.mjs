// The one list of checks before a release. The same command runs on GitHub (.github/workflows/tests.yml) and on a person's machine:
//   npm run test:release                       types, lint, build, every offline suite, and the database suites when a local Postgres answers
//   npm run test:release -- --quick            without types, lint and build
//   npm run test:release -- --only access      only suites whose name holds this word
//   npm run test:release -- --db <copy>        also the suites that need a LOCAL copy of the database with all new files run (never the live one)
//   npm run test:release -- --db <copy> --old <copy before the new files>    also: Fedrex must get the same answers from both
// It never deploys, holds no secret and reaches no live address. A new suite is added here, in one place. Suites named *.test.mjs that nothing runs are an error.
// Left out on purpose: tests/smoke, tests/roles and tests/booking/readback.mjs. They sign in on a running site with real logins; Release & QA runs them after a release.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2), opt = (n) => { const i = args.indexOf(`--${n}`); return i < 0 ? null : args[i + 1] }
const only = opt('only'), db = opt('db'), old = opt('old'), quick = args.includes('--quick') || !!only
const LEFT_OUT = { 'tests/smoke/run.mjs': 'needs live logins', 'tests/roles/run.mjs': 'needs live logins', 'tests/booking/readback.mjs': 'needs a live login and saves a booking', 'tests/zoho/idle.mjs': 'a helper, not a suite' }

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]))
const files = walk('tests').map((f) => f.split(path.sep).join('/')).sort()
// a suite is a run file, or a *.test.mjs that no run file of its folder takes along
const runs = files.filter((f) => /(^|\/)(?:[\w-]+\.)?run\.mjs$/.test(f))
const taken = new Set()
for (const r of runs) {
  const text = fs.readFileSync(r, 'utf8'), dir = path.posix.dirname(r), all = /readdirSync/.test(text)
  if (!text.includes('.test.mjs')) continue // it runs no suite of its folder (tests/access/run.mjs only lists the source files)
  for (const f of files) if (f.endsWith('.test.mjs') && path.posix.dirname(f) === dir) {
    const stem = path.posix.basename(f, '.test.mjs')
    if (all || new RegExp(`(?<![\\w-])${stem}(?![\\w-])`).test(text)) taken.add(f)
  }
}
const offline = [...runs, ...files.filter((f) => f.endsWith('.test.mjs') && !taken.has(f))].filter((f) => !LEFT_OUT[f])

// database suites that make their own throwaway database
const OWN_DB = files.filter((f) => f.endsWith('-db.sh') && !/\$\{1/.test(fs.readFileSync(f, 'utf8'))).concat('tests/release/sql-syntax.sh')
// suites on a local copy; everything they plant is rolled back
const COPY_SQL = ['booking/rates-card', 'booking/closed-profit', 'booking/rates-page', 'booking/quick-booking', 'booking/customers', 'booking/enquiries', 'booking/agents', 'booking/money', 'booking/timeline', 'booking/report', 'booking/targets', 'booking/month-end', 'booking/cfs-port', 'booking/local-from-past', 'local-charges/saved-locals', 'mylists/who-to-call-db', 'lifecycle/remove-container-db', 'lifecycle/job-order-place-db', 'payments/do-after-main-db', 'access/features-db', 'access/sets-db', 'access/phone-db', 'access/small-db', 'access/open-doors-db', 'access/health-check-db', 'hr/kl-salary-db', 'morning/kl-morning-db', 'morning/final-place-db', 'portal/kl-roles-db', 'weekly/kl-weekly-db',
  'kinetic/agent-soa-db', 'kinetic/agree-review-db', 'kinetic/own-ports-db', 'kinetic/port-invoice-db', 'kinetic/speed-db', 'kinetic/cross-trade-db', 'kinetic/boxes-follow-db', 'kinetic/fleet-follows-db', 'kinetic/cro-fleet-db', 'kinetic/says-missing-db', 'kinetic/report-stage-db', 'kinetic/last-join-db', 'kinetic/last-check-db', 'kinetic/whole-way-db',
  'access/company-boundary-db', 'approvals/reject-db', 'kinetic/nvocc-master-counts-db', 'kinetic/seals-db', 'kinetic/container-rules-db', 'kinetic/vessel-date-db', 'kinetic/nvocc-certificate-db', 'kinetic/certificate-signed-db', 'kinetic/certificate-locked-db', 'kinetic/certificate-right-db', 'kinetic/same-vessel-db', 'cfs/page-ticks-db', 'office/profit-cards-db', 'lifecycle/next-steps-db', 'mnr/container-dates-db', 'payments/d16-same-payment-twice', 'finance/zoho-not-closed-db', 'finance/year-ledger-db', 'payments/certificate-charge-db', 'payments/freight-from-sell-db', 'payments/sell-locked-db', 'kinetic/factory-bond-db', 'payments/security-deposit-db', 'kinetic/bl-correction-db', 'kinetic/own-draft-soa-back-db', 'kinetic/reports-without-nvocc-db', 'access/shared-settings-db', 'kinetic/tax-papers-later-db'].map((f) => `tests/${f}.sql`)
// written for the ERP before the customer and agent portals: the portals close the old portal calls these suites use, and tests/portal and tests/kinetic/kl-portal-db.sh cover the new ones
const BEFORE_PORTALS = ['access/features-db', 'access/open-doors-db', 'access/health-check-db', 'portal/kl-roles-db', 'kinetic/agent-soa-db', 'kinetic/own-ports-db', 'kinetic/whole-way-db'].map((f) => `tests/${f}.sql`)
const COPY_SH = ['tests/booking/kl-bl-maker-db.sh', 'tests/kinetic/bl-auto-sign/db.sh', 'tests/kinetic/bl-ui/db.sh', 'tests/kinetic/release-rule-db.sh', 'tests/flow/rks-day.sh', 'tests/kinetic/money-db.sh', 'tests/payments/db.sh', 'tests/kinetic/booking-db.sh', 'tests/release/undo-keeps-db.sh', 'tests/release/undo-safe-db.sh', 'tests/views/my-views-db.sh', 'tests/documents/drop-db.sh', 'tests/invoice/reefer-db.sh', 'tests/documents/tds-letter-db.sh', 'tests/documents/late-papers-db.sh', 'tests/invoice/check-date-rate-db.sh', 'tests/invoice/notes-db.sh']

const env = { ...process.env, VITE_SUPABASE_URL: 'https://fake.invalid', VITE_SUPABASE_ANON_KEY: 'made-up', TZ: process.env.TZ ?? 'Asia/Kolkata' }
for (const k of Object.keys(env)) if (/SERVICE_ROLE|ACCESS_TOKEN|_SECRET|PASSWORD|DATABASE_URL/i.test(k)) delete env[k] // nothing here needs one
const results = []
function step(name, cmd, a, minutes = 5) {
  if (only && !name.includes(only)) return
  const t = Date.now(), r = spawnSync(cmd, a, { env, encoding: 'utf8', timeout: minutes * 60_000, maxBuffer: 64e6 }), ok = r.status === 0
  results.push({ name, ok, s: ((Date.now() - t) / 1000).toFixed(1) })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}  ${((Date.now() - t) / 1000).toFixed(1)} s`)
  if (!ok) console.log(`${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? String(r.error) : ''}`.trimEnd().split('\n').slice(-40).map((l) => `      ${l.slice(0, 400)}`).join('\n'))
}

if (!quick) {
  step('types', 'npx', ['tsc', '-b'], 10)
  step('lint', 'npx', ['oxlint', 'src/'])
  step('build', 'npx', ['vite', 'build', '--outDir', '.render-tmp/release-build', '--emptyOutDir'], 10)
  fs.rmSync('.render-tmp/release-build', { recursive: true, force: true })
}
for (const f of offline) step(f, 'node', [f])

const local = !process.env.PGHOST || /^(\/|localhost$|127\.0\.0\.1$|postgres$)/.test(process.env.PGHOST)
if (!process.env.PGHOST) env.PGHOST = '/var/run/postgresql'
const pg = local && spawnSync('psql', ['-X', '-Atqc', 'select 1', 'postgres'], { env, encoding: 'utf8' }).status === 0
if (!pg && process.env.CI) { results.push({ name: 'local Postgres', ok: false, s: '0' }); console.log('FAIL local Postgres: it did not answer') }
if (pg) for (const f of OWN_DB) step(f, 'bash', [f])
const notes = Object.entries(LEFT_OUT).filter(([f]) => !f.includes('idle')).map(([f, why]) => `${f}: left out, ${why}`)
if (!pg) notes.push('database suites: left out, no local Postgres answered')
if (db && pg) {
  // a new copy carries no fresh statistics, and the weekly check then takes ten times as long as on the running database
  if (!only) step('statistics of the copy', 'psql', ['-X', '-q', '-d', db, '-c', 'analyze'])
  const portals = spawnSync('psql', ['-X', '-Atqc', "select 1 from public.kl_settings where key = 'portal_rules' limit 1", db], { env, encoding: 'utf8' }).stdout?.trim() === '1'
  if (portals) notes.push(`suites of the ERP before the portals: left out, this copy has the portals: ${BEFORE_PORTALS.join(', ')}`)
  for (const f of COPY_SQL.filter((x) => !portals || !BEFORE_PORTALS.includes(x))) step(f, 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', db, '-f', f], 10)
  // the RKS money figures, as an Admin and as the person of Accounts
  step('tests/finance/rks-figures-db.sql', 'psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-v', 'admin=594349ec-eea9-40e1-82c9-3cf75ec36ac2', '-v', 'staff=be7d3715-3883-4584-82d2-323e96d64cc8', '-d', db, '-f', 'tests/finance/rks-figures-db.sql'], 10)
  // these two print PASS or FAIL for each rule and go on
  const said = (f, ...vars) => step(f, 'bash', ['-c', 'out=$(psql -X -q -At -v ON_ERROR_STOP=1 "$@" 2>&1) || { echo "$out"; exit 1; }; if echo "$out" | grep FAIL; then exit 1; fi; echo "$out" | grep -q PASS', '_', ...vars.flatMap((v) => ['-v', v]), '-d', db, '-f', f])
  said('tests/finance/owed-rule-db.sql')
  said('tests/booking/checks-db.sql', 'staff=0137b53c-1264-43df-82ca-938a564fc977', 'admin=594349ec-eea9-40e1-82c9-3cf75ec36ac2', 'kl=346b813c-572d-487a-ba55-e800f04753fd', 'rks=1aca8f16-a17c-4a99-96a9-a67302d0a430')
  for (const f of COPY_SH) step(f, 'bash', [f, db], 15)
  if (old) step('Fedrex gets the same answers from both copies', 'bash', ['tests/release/fedrex-db.sh', db, old], 30)
  else notes.push('Fedrex answers of the database: not compared, no --old given')
} else notes.push('suites on a copy of the database: left out, give --db <local copy>')

const failed = results.filter((r) => !r.ok)
if (only && !results.length) { console.log(`RED: no suite has "${only}" in its name`); process.exit(1) }
const lines = [failed.length ? `RED: ${failed.length} of ${results.length} failed: ${failed.map((r) => r.name).join(', ')}` : `GREEN: all ${results.length} passed`, ...notes.map((n) => `note: ${n}`)]
console.log(`\n${lines.join('\n')}`)
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${lines[0]}\n\n${lines.slice(1).map((l) => `- ${l}`).join('\n')}\n`)
process.exit(failed.length || !results.length ? 1 : 0)
