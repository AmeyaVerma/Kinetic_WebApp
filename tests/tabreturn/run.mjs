// Tab return test (Siddharth 18 Dec: "if i leave the page and go on another tab for 10 seconds, and come back it reloads").
// Bundles the auth store with a fake Supabase client and checks that showing the tab again keeps the session, profile and
// company list objects (so no screen reloads its data), never reloads the page, and that data calls wait while the saved
// company is put back after another tab switched company.   node tests/tabreturn/run.mjs
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { rolldown } from 'rolldown'
const here = path.dirname(fileURLToPath(import.meta.url))
const fake = path.join(here, 'fakeSupabase.ts')
const out = path.join(here, '.out.mjs')
const b = await rolldown({
  input: path.join(here, 'test.ts'), platform: 'node',
  resolve: { alias: { '../lib/supabaseClient': fake, './supabaseClient': fake } },
  transform: { define: { 'import.meta.env.VITE_SUPABASE_URL': '"https://x.supabase.co"', 'import.meta.env.VITE_SUPABASE_ANON_KEY': '"k"' } },
})
await b.write({ file: out, format: 'esm', banner: `import ${JSON.stringify(path.join(here, 'globals.mjs'))};` })
await import(out)
