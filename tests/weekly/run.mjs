// The weekly check's grouping, ages and short numbers (src/lib/weeklyCheck.ts). Run: node tests/weekly/run.mjs
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { build } from 'rolldown'
const out = 'tests/weekly/_weekly.bundle.cjs'
try {
  await build({ input: 'tests/weekly/weekly.test.mjs', platform: 'node', logLevel: 'silent',
    transform: { define: { 'import.meta.env.VITE_SUPABASE_URL': '"http://localhost:54321"', 'import.meta.env.VITE_SUPABASE_ANON_KEY': '"offline-test"' } }, output: { format: 'cjs', file: out, codeSplitting: false } })
  execSync(`node ${out}`, { stdio: 'inherit' })
} finally { rmSync(out, { force: true }) }
