// The weekly check's grouping, ages and short numbers (src/lib/weeklyCheck.ts). Run: node tests/weekly/run.mjs
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { build } from 'rolldown'
const dir = 'tests/weekly/_out'
try {
  await build({ input: 'tests/weekly/weekly.test.mjs', platform: 'node', logLevel: 'silent', external: [/\?url$/], // the PDF reader's worker address exists only in the app's own build
    transform: { define: { 'import.meta.env.VITE_SUPABASE_URL': '"http://localhost:54321"', 'import.meta.env.VITE_SUPABASE_ANON_KEY': '"offline-test"' } },
    output: { format: 'cjs', dir, entryFileNames: '_weekly.bundle.cjs', chunkFileNames: '[name]-[hash].cjs' } }) // a folder: parts of the app load others only when needed
  execSync(`node ${dir}/_weekly.bundle.cjs`, { stdio: 'inherit' })
} finally { rmSync(dir, { force: true, recursive: true }) }
