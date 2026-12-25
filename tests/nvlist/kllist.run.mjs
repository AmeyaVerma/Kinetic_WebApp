// Kinetic NVOCC list rules (src/pages/kinetic/klNvList.ts, plan part 2, 18 Dec): bundled first, then run, like tests/nvlist/run.mjs.
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
const out = 'tests/nvlist/_kllist.bundle.cjs'
try {
  execSync(`npx rolldown tests/nvlist/kllist.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' })
  execSync(`node ${out}`, { stdio: 'inherit' })
} finally { rmSync(out, { force: true }) }
