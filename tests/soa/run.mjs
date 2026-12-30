import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
const out = 'tests/soa/_soa.bundle.cjs'
for (const t of ['kpi', 'rksSoa', 'customerSoa']) {
  try { execSync(`npx rolldown tests/soa/${t}.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' }); execSync(`node ${out}`, { stdio: 'inherit' }) } finally { rmSync(out, { force: true }) }
}
