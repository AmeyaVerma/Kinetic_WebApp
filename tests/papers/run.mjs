// What the printed papers say, from the same code the screens use. The database client is stubbed: nothing is read or written.
import { rolldown } from 'rolldown'
import { execSync } from 'node:child_process'
import { rmSync, readFileSync } from 'node:fs'
const out = 'tests/papers/_papers.bundle.cjs'
const stub = { name: 'stub', resolveId: (id) => (/supabaseClient$/.test(id) ? '\0sb' : /[?]|^@react-pdf|^react($|\/)/.test(id) ? { id, external: true } : null), load: (id) => (id === '\0sb' ? `const q = new Proxy(function () {}, { get: (_, k) => (k === 'then' ? undefined : q), apply: () => q }); export { q as supabase }; export const AUTH_STORAGE_KEY = '', SHARED_SESSION = false` : null) }
try {
  const b = await rolldown({ input: 'tests/papers/papers.test.mjs', platform: 'node', plugins: [stub], logLevel: 'silent', define: { 'import.meta.env': '{}' }, moduleTypes: { '.png': 'dataurl', '.webp': 'dataurl', '.pdf': 'dataurl', '.ttf': 'dataurl', '.woff': 'dataurl' } })
  await b.write({ file: out, format: 'cjs', codeSplitting: false })
  execSync(`node ${out}`, { stdio: 'inherit' })
} finally { rmSync(out, { force: true }) }

// papers that must not go back to a bare browser print
const src = (f) => readFileSync(f, 'utf8')
for (const f of ['src/components/finance/soa/PartyStatement.tsx', 'src/components/booking/LettersPanel.tsx']) if (/document\.write/.test(src(f))) throw new Error(`${f} prints a page without our letterhead`)
if (!/downloadBlob\(blob, `\$\{file/.test(src('src/lib/rksSoaFiles.ts'))) throw new Error('the agent SOA PDF is not saved under its own name')
console.log('printed papers: ok')
