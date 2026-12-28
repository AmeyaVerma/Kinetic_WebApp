// The Kinetic domain helpers (src/lib/klDomain.ts) are bundled first and the bundle is run, like tests/home.
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
const out = 'tests/kinetic/_domain.bundle.cjs'
try {
  execSync(`npx rolldown tests/kinetic/domain.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' })
  execSync(`node ${out}`, { stdio: 'inherit' })
} finally { rmSync(out, { force: true }) }

// Fleet map counts and the D&D slab rule (row 017 / 018).
const fleetOut = 'tests/kinetic/_fleet.bundle.cjs'
try {
  execSync(`npx rolldown tests/kinetic/fleet.test.mjs --format cjs --platform node --file ${fleetOut}`, { stdio: 'pipe' })
  execSync(`node ${fleetOut}`, { stdio: 'inherit' })
} finally { rmSync(fleetOut, { force: true }) }

// Box grades, build years and the needs-a-look list (migration 1400).
const healthOut = 'tests/kinetic/_health.bundle.cjs'
try {
  execSync(`npx rolldown tests/kinetic/health.test.mjs --format cjs --platform node --file ${healthOut}`, { stdio: 'pipe' })
  execSync(`node ${healthOut}`, { stdio: 'inherit' })
} finally { rmSync(healthOut, { force: true }) }

// NVOCC mail templates: CRO, arrival notice and DO (Part 7).
const mailOut = 'tests/kinetic/_mail.bundle.cjs'
try {
  execSync(`npx rolldown tests/kinetic/mail.test.mjs --format cjs --platform node --file ${mailOut}`, { stdio: 'pipe' })
  execSync(`node ${mailOut}`, { stdio: 'inherit' })
} finally { rmSync(mailOut, { force: true }) }

// BL pending (change 11): which NVOCC bookings wait on a BL, and which are red.
const blpOut = 'tests/kinetic/_blpending.bundle.cjs'
try {
  execSync(`npx rolldown tests/kinetic/blpending.test.mjs --format cjs --platform node --file ${blpOut}`, { stdio: 'pipe' })
  execSync(`node ${blpOut}`, { stdio: 'inherit' })
} finally { rmSync(blpOut, { force: true }) }

// Roll-over (change 7): form check, wording and report grouping.
const rollOut = 'tests/kinetic/_rollover.bundle.cjs'
try {
  execSync(`npx rolldown tests/kinetic/rollover.test.mjs --format cjs --platform node --file ${rollOut}`, { stdio: 'pipe' })
  execSync(`node ${rollOut}`, { stdio: 'inherit' })
} finally { rmSync(rollOut, { force: true }) }

// Enquiries at Kinetic (change 6): what Convert to NVOCC booking fills in.
const enqOut = 'tests/kinetic/_enquiry.bundle.cjs'
try {
  execSync(`npx rolldown tests/kinetic/enquiry.test.mjs --format cjs --platform node --file ${enqOut}`, { stdio: 'pipe' })
  execSync(`node ${enqOut}`, { stdio: 'inherit' })
} finally { rmSync(enqOut, { force: true }) }

// Docs missing on the NVOCC side (change 10, SQL 1750): which check a proforma reads, and the SQL covers every Settings key.
const dmOut = 'tests/kinetic/_docsmissing.bundle.cjs'
try {
  execSync(`npx rolldown tests/kinetic/docsmissing.test.mjs --format cjs --platform node --file ${dmOut}`, { stdio: 'pipe' })
  execSync(`node ${dmOut}`, { stdio: 'inherit' })
} finally { rmSync(dmOut, { force: true }) }

// Slot cost per booking and the real margin (SQL 2510, 21 Dec).
const slotOut = 'tests/kinetic/_slot.bundle.cjs'
try {
  execSync(`npx rolldown tests/kinetic/slot.test.mjs --format cjs --platform node --file ${slotOut}`, { stdio: 'pipe' })
  execSync(`node ${slotOut}`, { stdio: 'inherit' })
} finally { rmSync(slotOut, { force: true }) }

// Surrender tracker order and lists (2460).
const surrOut = 'tests/kinetic/_surrender.bundle.cjs'
try {
  execSync(`npx rolldown tests/kinetic/surrender.test.mjs --format cjs --platform node --file ${surrOut}`, { stdio: 'pipe' })
  execSync(`node ${surrOut}`, { stdio: 'inherit' })
} finally { rmSync(surrOut, { force: true }) }

// Agent agreement rows, the agent SOA sheets and the surveyor's port invoice (3540 to 3543).
const agrOut = 'tests/kinetic/_agree.bundle.cjs'
try {
  execSync(`npx rolldown tests/kinetic/agree.test.mjs --format cjs --platform node --file ${agrOut}`, { stdio: 'pipe' })
  execSync(`node ${agrOut}`, { stdio: 'inherit' })
} finally { rmSync(agrOut, { force: true }) }

// The Kinetic menu and shell (its own runner, now part of this suite).
execSync('node tests/kinetic/shell.run.mjs', { stdio: 'inherit' })

// Documents and Lifecycle in one tab: where each paper stands (28 Dec).
execSync('node tests/kinetic/step-papers.mjs', { stdio: 'inherit' })
