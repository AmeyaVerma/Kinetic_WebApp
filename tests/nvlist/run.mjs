// NVOCC bookings list and New NVOCC booking form rules (src/components/nvocc/nvoccRules.ts): bundled first, then run, like tests/kinetic.
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
const out = 'tests/nvlist/_nvlist.bundle.cjs'
try {
  execSync(`npx rolldown tests/nvlist/nvlist.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' })
  execSync(`node ${out}`, { stdio: 'inherit' })
} finally { rmSync(out, { force: true }) }
