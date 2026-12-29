// Small screen and wording points (kr/077): the words, sizes, orders and filters.   node tests/ui/small-points.test.mjs
import { build } from 'rolldown'
import { rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const out = 'tests/ui/_small-points.bundle.mjs'
const STUB = "export const supabase = { auth: { onAuthStateChange() {}, getSession: async () => ({ data: {} }) } }, AUTH_STORAGE_KEY = '', SHARED_SESSION = false"
const quiet = { name: 'no-supabase', resolveId: (id) => (/supabaseClient$/.test(id) ? '\0none' : /\.css$/.test(id) ? '\0css' : null), load: (id) => (id === '\0none' ? STUB : id === '\0css' ? 'export {}' : null) }
try {
  await build({ input: 'tests/ui/small-points.mjs', platform: 'node', logLevel: 'silent', plugins: [quiet], output: { file: out, format: 'esm', codeSplitting: false } })
  await import(pathToFileURL(out).href)
} finally { rmSync(out, { force: true }) }
