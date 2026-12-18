// Kinetic shell checks (rail, Admin-only items, bell company filter, loading screen). Bundled first, like tests/kinetic/run.mjs.
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
const out = 'tests/kinetic/_shell.bundle.cjs'
try {
  execSync(`npx rolldown tests/kinetic/shell.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' })
  execSync(`node ${out}`, { stdio: 'inherit' })
} finally { rmSync(out, { force: true }) }
