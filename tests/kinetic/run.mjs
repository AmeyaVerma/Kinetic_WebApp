// The Kinetic domain helpers (src/lib/klDomain.ts) are bundled first and the bundle is run, like tests/home.
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
const out = 'tests/kinetic/_domain.bundle.cjs'
try {
  execSync(`npx rolldown tests/kinetic/domain.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' })
  execSync(`node ${out}`, { stdio: 'inherit' })
} finally { rmSync(out, { force: true }) }
