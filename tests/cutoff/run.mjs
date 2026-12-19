// rksCutoff.ts imports without file extensions, so the test is bundled first and the bundle is run.
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
const out = 'tests/cutoff/_cutoff.bundle.cjs'
try {
  execSync(`npx rolldown tests/cutoff/cutoff.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' })
  execSync(`node ${out}`, { stdio: 'inherit' })
} finally { rmSync(out, { force: true }) }
