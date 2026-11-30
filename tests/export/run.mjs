import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
const out = 'tests/export/_export.bundle.cjs'
try { execSync(`npx rolldown tests/export/margin.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' }); execSync(`node ${out}`, { stdio: 'inherit' }) } finally { rmSync(out, { force: true }) }
