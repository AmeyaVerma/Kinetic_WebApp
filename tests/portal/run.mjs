// The portal host helpers (src/lib/portalHost.ts) are bundled first and the bundle is run, like tests/kinetic.
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
const out = 'tests/portal/_host.bundle.cjs'
try {
  execSync(`npx rolldown tests/portal/portalHost.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' })
  execSync(`node ${out}`, { stdio: 'inherit' })
} finally { rmSync(out, { force: true }) }
// Security audit H3 (SQL 2820): no portal screen reads a fenced table directly.
execSync('node tests/portal/fence.test.mjs', { stdio: 'inherit' })
