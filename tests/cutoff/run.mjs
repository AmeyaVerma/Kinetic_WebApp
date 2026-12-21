// rksCutoff.ts and klCutoffRules.ts import without file extensions, so each test is bundled first and the bundle is run.
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
for (const name of ['cutoff', 'kl-cutoff']) {
  const out = `tests/cutoff/_${name}.bundle.cjs`
  try {
    execSync(`npx rolldown tests/cutoff/${name}.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' })
    execSync(`node ${out}`, { stdio: 'inherit' })
  } finally { rmSync(out, { force: true }) }
}
