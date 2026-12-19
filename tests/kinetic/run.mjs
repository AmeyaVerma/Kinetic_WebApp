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

// One search box, Kinetic's side (feature 10, 19 Dec).
const searchOut = 'tests/kinetic/_search.bundle.cjs'
try {
  execSync(`npx rolldown tests/kinetic/search.test.mjs --format cjs --platform node --file ${searchOut}`, { stdio: 'pipe' })
  execSync(`node ${searchOut}`, { stdio: 'inherit' })
} finally { rmSync(searchOut, { force: true }) }
