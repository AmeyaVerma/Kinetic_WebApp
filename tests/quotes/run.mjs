// Quote requests (SQL 1800): bundled first (the lib imports without extensions and loads the database client with a dummy address), then run.
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { build } from 'rolldown'
const out = 'tests/quotes/_quotes.bundle.cjs'
try {
  await build({
    input: 'tests/quotes/quotes.test.mjs', platform: 'node', logLevel: 'silent',
    transform: { define: { 'import.meta.env.VITE_SUPABASE_URL': '"http://localhost:54321"', 'import.meta.env.VITE_SUPABASE_ANON_KEY': '"offline-test"' } },
    output: { format: 'cjs', file: out },
  })
  execSync(`node ${out}`, { stdio: 'inherit' })
} finally { rmSync(out, { force: true }) }
