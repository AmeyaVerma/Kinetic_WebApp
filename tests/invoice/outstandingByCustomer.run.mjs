// The file under test imports modules without file extensions, so the test is bundled first and the bundle is run.
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
for (const name of ['outstandingByCustomer', 'owed']) {
  const out = `tests/invoice/_${name}.bundle.cjs`
  try {
    execSync(`npx rolldown tests/invoice/${name}.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' })
    execSync(`node ${out}`, { stdio: 'inherit' })
  } finally { rmSync(out, { force: true }) }
}
