// node tests/approvals/run.mjs : what the approval screens say and how they are measured. The database part is tests/approvals/reject-db.sql (its head says how to run it).
import { execSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { build } from 'rolldown'
const dir = 'tests/approvals/_out'
try {
  await build({ input: 'tests/approvals/screen.test.mjs', platform: 'node', logLevel: 'silent',
    transform: { define: { 'import.meta.env.VITE_SUPABASE_URL': '"http://localhost:54321"', 'import.meta.env.VITE_SUPABASE_ANON_KEY': '"offline-test"' } },
    output: { format: 'cjs', dir, entryFileNames: 'screen.cjs', chunkFileNames: '[name]-[hash].cjs' } })
  execSync(`node ${dir}/screen.cjs`, { stdio: 'inherit' })
} finally { rmSync(dir, { force: true, recursive: true }) }
