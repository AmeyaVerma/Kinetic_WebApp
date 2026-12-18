// The subdomain rules (sharedSession.ts, companyAddress.ts) are bundled first and the bundle is run, like tests/kinetic.
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
const out = 'tests/subdomains/_bundle.cjs'
try {
  execSync(`npx rolldown tests/subdomains/subdomains.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' })
  execSync(`node ${out}`, { stdio: 'inherit' })
} finally { rmSync(out, { force: true }) }
