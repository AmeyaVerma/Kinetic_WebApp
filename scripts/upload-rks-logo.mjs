// One-off: puts the RKS logo (extracted from the sample invoice, docs/invoicing/rks_logo_from_sample.png) into RKS's
// Company settings, the same way the Company settings page does it (private company-assets bucket, then logo_path).
// The user said "Yes, use it" in the PM chat. Run as the TEST Admin so row-level security applies:
//   node --env-file=<main checkout>\.env.local scripts/upload-rks-logo.mjs <path to the png>
import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'

for (const f of ['.env.test']) {
  if (!fs.existsSync(f)) continue
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}
const file = process.argv[2]
if (!file || !fs.existsSync(file)) throw new Error('Pass the path of the logo png')
const c = createClient(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL, process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
const { error: e0 } = await c.auth.signInWithPassword({ email: process.env.TEST_ADMIN_EMAIL, password: process.env.TEST_ADMIN_PASSWORD })
if (e0) throw e0
const { data: u } = await c.auth.getUser()
const { data: tenants } = await c.from('tenants').select('id, name')
const rks = tenants.find((t) => /rks/i.test(t.name))
const kinetic = tenants.find((t) => /kinetic/i.test(t.name))
const switchTo = (id) => c.from('profiles').update({ active_tenant_id: id }).eq('id', u.user.id)
await switchTo(rks.id)
try {
  const { data: cs } = await c.from('company_settings').select('id, logo_path').maybeSingle()
  if (!cs) throw new Error('RKS company settings not visible')
  const path = `${rks.id}/logo-${Date.now()}.png`
  const { error: e1 } = await c.storage.from('company-assets').upload(path, fs.readFileSync(file), { contentType: 'image/png', upsert: false })
  if (e1) throw e1
  const { error: e2 } = await c.from('company_settings').update({ logo_path: path }).eq('id', cs.id)
  if (e2) throw e2
  console.log('RKS logo set:', path, '(was', cs.logo_path ?? 'none', ')')
} finally {
  await switchTo(kinetic.id)
}
