// kpi.ts imports modules without file extensions, so each test is bundled first and the bundle is run.
// klHome.test.mjs (Kinetic Home counts, audit rows 006 and 007) also reads the Fleet page's box rule from klFleet.ts, which loads the
// database client; a dummy address and key are written in so that it loads. Nothing is fetched: the tests call pure functions only.
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { build } from 'rolldown'
for (const name of ['kpi', 'klHome', 'icdPendency', 'monthFigures', 'emptyOffload', 'companyReport', 'companyFunds', 'lineInvoice', 'deliveryOrder', 'latestUpdate', 'bankSeveral', 'historyStep', 'bookingGlance', 'bookingWork']) {
  const out = `tests/home/_${name}.bundle.cjs`
  try {
    if (name === 'kpi') execSync(`npx rolldown tests/home/${name}.test.mjs --format cjs --platform node --file ${out}`, { stdio: 'pipe' })
    else await build({
      input: `tests/home/${name}.test.mjs`, platform: 'node', logLevel: 'silent',
      transform: { define: { 'import.meta.env.VITE_SUPABASE_URL': '"http://localhost:54321"', 'import.meta.env.VITE_SUPABASE_ANON_KEY': '"offline-test"' } },
      output: { format: 'cjs', file: out },
    })
    execSync(`node ${out}`, { stdio: 'inherit' })
  } finally { rmSync(out, { force: true }) }
}
