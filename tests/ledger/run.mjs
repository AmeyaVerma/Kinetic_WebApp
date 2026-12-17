import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
const out = 'tests/ledger/_ledger.bundle.cjs'
try { execSync(`npx rolldown tests/ledger/ledger.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' }); execSync(`node ${out}`, { stdio: 'inherit' }) } finally { rmSync(out, { force: true }) }
