// CRO, seals, fleet and repairs rules (kr/070): bundle the TypeScript with rolldown, then run it (like tests/kinetic/run.mjs).
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
const out = 'tests/kinetic/_crofleet.bundle.cjs'
try {
  execSync(`npx rolldown tests/kinetic/crofleet.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' })
  execSync(`node ${out}`, { stdio: 'inherit' })
} finally { rmSync(out, { force: true }) }
