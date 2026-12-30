import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
for (const t of ['margin', 'statement', 'csv-headings']) {
  const out = `tests/export/_${t}.bundle.cjs`
  try { execSync(`npx rolldown tests/export/${t}.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' }); execSync(`node ${out}`, { stdio: 'inherit' }) } finally { rmSync(out, { force: true }) }
}
