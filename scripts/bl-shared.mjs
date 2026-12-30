// 19 Dec: the server's automatic BL check (supabase/functions/bl-auto-check) runs the same pure reader as the app. This copies the pure files
// into supabase/functions/_shared/bl/ (Deno needs ".ts" on every import). Run after changing any of them: node scripts/bl-shared.mjs
// tests/booking/bl-auto.test.mjs fails when a copy is out of date.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
const FILES = ['blParse', 'blCompare', 'blSyncPlan', 'blOwnDetails', 'blPair', 'blTeach', 'blExtras']
const out = new URL('../supabase/functions/_shared/bl/', import.meta.url)
mkdirSync(out, { recursive: true })
for (const f of FILES) {
  const src = readFileSync(new URL(`../src/lib/${f}.ts`, import.meta.url), 'utf8')
  const deno = src.replace(/from '(\.\/[A-Za-z]+)'/g, "from '$1.ts'")
  writeFileSync(new URL(`${f}.ts`, out), `// GENERATED from src/lib/${f}.ts by scripts/bl-shared.mjs. Do not edit here.\n${deno}`)
}
console.log(`copied ${FILES.length} files to supabase/functions/_shared/bl/`)
