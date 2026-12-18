// NVOCC booking page rules: bundle the TypeScript with rolldown, then run it (like tests/kinetic/run.mjs).
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
const out = 'tests/kinetic/_nvdetail.bundle.cjs'
try {
  execSync(`npx rolldown tests/kinetic/nvdetail.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' })
  execSync(`node ${out}`, { stdio: 'inherit' })
} finally { rmSync(out, { force: true }) }
