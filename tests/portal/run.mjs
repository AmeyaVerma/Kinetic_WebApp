// The portal helpers (src/lib/portalHost.ts and friends) are bundled first and each bundle is run, like tests/kinetic.
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
for (const f of ['portalHost', 'klPortal', 'klAgent']) {
  const out = `tests/portal/_${f}.bundle.cjs`
  try {
    execSync(`npx rolldown tests/portal/${f}.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' })
    execSync(`node ${out}`, { stdio: 'inherit' })
  } finally { rmSync(out, { force: true }) }
}
// Security audit H3 (SQL 2820): no portal screen reads a fenced table directly.
execSync('node tests/portal/fence.test.mjs', { stdio: 'inherit' })
