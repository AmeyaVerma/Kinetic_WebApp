import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
const out = 'tests/soa/_soa.bundle.cjs'
try { execSync(`npx rolldown tests/soa/kpi.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' }); execSync(`node ${out}`, { stdio: 'inherit' }) } finally { rmSync(out, { force: true }) }
