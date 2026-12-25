// Security audit 22 Dec, H3 (SQL 2820): portal screens never read the fenced tables straight from the API.
// A portal login reads them only through the named-column portal functions. The one exception is the fallback
// that stands in while 2820 is not applied yet: it must sit inside a viaRpc(...) / missing-function branch.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const FENCED = ['bookings', 'bl_state', 'bls', 'invoices', 'invoice_lines', 'booking_containers', 'kl_delivery_orders',
  'parties', 'booking_documents', 'booking_milestones']
const ROOTS = ['src/pages/rks/portal', 'src/pages/kinetic/portal', 'src/components/portal', 'src/components/portalShell',
  'src/pages/ExternalPortal.tsx', 'src/lib/portal.ts', 'src/lib/portalProfile.ts', 'src/lib/portalStatus.ts']

const files = []
const walk = (p) => statSync(p).isDirectory() ? readdirSync(p).forEach((f) => walk(join(p, f))) : /\.tsx?$/.test(p) && files.push(p)
ROOTS.forEach(walk)

let bad = 0
for (const f of files) {
  const lines = readFileSync(f, 'utf8').split(/\r?\n/)
  lines.forEach((l, i) => {
    const m = l.match(/\.from\(\s*['"]([a-z_]+)['"]\s*\)/)
    if (!m || !FENCED.includes(m[1])) return
    // allowed only as the pre-2820 fallback: a viaRpc(...) or a missing-function test within the 3 lines above
    const ctx = lines.slice(Math.max(0, i - 3), i + 1).join('\n')
    if (/viaRpc\(|could not find the function|PGRST202/.test(ctx)) return
    console.error(`FAIL ${f}:${i + 1} reads ${m[1]} directly: ${l.trim()}`)
    bad++
  })
}
// the edge function used by portal downloads asks the file functions first
const dl = readFileSync('supabase/functions/portal-download/index.ts', 'utf8')
for (const fn of ['portal_booking_document_file', 'portal_invoice_file']) {
  if (!dl.includes(`rpc('${fn}'`)) { console.error(`FAIL portal-download does not call ${fn}`); bad++ }
}
if (bad) { console.error(`portal fence: ${bad} problem(s)`); process.exit(1) }
console.log(`portal fence: ${files.length} portal files checked, no direct read of a fenced table`)
