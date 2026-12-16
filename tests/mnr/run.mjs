// rksMnr.ts imports modules without file extensions, so the test is bundled first and the bundle is run.
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
const out = 'tests/mnr/_mnr.bundle.cjs'
try {
  execSync(`npx rolldown tests/mnr/mnr.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' })
  execSync(`node ${out}`, { stdio: 'inherit' })
} finally { rmSync(out, { force: true }) }
