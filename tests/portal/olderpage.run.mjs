// The older portal page, which stands in when the portal's own page cannot be read: no statement of account for an RKS login, whatever the address.   node tests/portal/olderpage.run.mjs
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'
const here = path.dirname(fileURLToPath(import.meta.url)), file = (n) => path.join(here, n)
const fake = file('_olderpage.fake.mjs'), out = file('_olderpage.bundle.mjs')
let failed = 0
const eq = (what, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) return console.log('ok ', what); failed++; console.log('FAIL', what, 'got', got, 'wanted', want) }
const db = globalThis.__db = { row: null, asked: '' }
try {
  writeFileSync(fake, `const db = globalThis.__db\nexport const supabase = { from: () => ({ select: (c) => { db.asked = c; return { maybeSingle: async () => ({ data: db.row, error: null }) } } }), rpc: async () => ({ data: null, error: null }) }`)
  const b = await rolldown({ input: file('../../src/lib/portal.ts'), platform: 'node', logLevel: 'silent', plugins: [{ name: 'fake', resolveId: (id) => (/\/supabaseClient$/.test(id) ? fake : null) }] })
  await b.write({ file: out, format: 'esm' })
  const { loadPortalIdentity, offersStatement } = await import(pathToFileURL(out).href)
  const as = async (kind, code, role = 'Admin') => { db.row = { kind, party_id: 'p', agent_id: null, portal_role: role, parties: null, agents: null, tenants: code && { portal_code: code } }; return offersStatement(await loadPortalIdentity()) }
  // no address here at all, as on localhost or an address without a company name
  for (const role of ['Admin', 'Accounts', 'Operations', 'Viewer']) eq(`RKS customer, ${role}: not offered`, await as('customer', 'rks', role), false)
  eq('a customer of Kinetic or Fedrex: as before', [await as('customer', 'kinetic'), await as('customer', 'fedrex')], [true, true])
  eq('an agent, a login whose company cannot be read, no login: not offered', [await as('agent', 'kinetic'), await as('customer', null), offersStatement(null)], [false, false, false])
  eq('the company is asked with the login', db.asked.includes('tenants(portal_code)'), true)
  const page = readFileSync(file('../../src/pages/ExternalPortal.tsx'), 'utf8')
  eq('the page goes by it', [page.includes("...(offersStatement(identity)\n"), page.split("key: 'soa'").length - 1, /hostCompanyKind\(\) [!=]== 'rks'/.test(page)], [true, 1, false])
} finally { for (const f of [fake, out]) rmSync(f, { force: true }) }
process.exit(failed ? 1 : 0)
