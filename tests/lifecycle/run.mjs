// stepProgress.ts has no imports, so the test is bundled once and run.
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
const out = 'tests/lifecycle/_phases.bundle.cjs'
try {
  execSync(`npx rolldown tests/lifecycle/phases.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' })
  execSync(`node ${out}`, { stdio: 'inherit' })
} finally { rmSync(out, { force: true }) }
