import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
for (const t of ['teu', 'transit']) {
  const out = `tests/reports/_${t}.bundle.cjs`
  try { execSync(`npx rolldown tests/reports/${t}.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' }); execSync(`node ${out}`, { stdio: 'inherit' }) } finally { rmSync(out, { force: true }) }
}
