// One-off: puts the RKS sidebar brand mark (docs/invoicing/rks_mark_for_sidebar.png, 503x128, transparent; approved by the
// user in the PM chat) into RKS's Company settings, the same way the Company settings page does it: private company-assets
// bucket, then company_settings.brand_mark_path. The file is named logo-mark-<time>.png so the bucket's existing read rule
// ("logo*" in the company's own folder) lets the sidebar load it. Needs migration 0156 (brand_mark_path). Run ALONE:
//   node --env-file=<main checkout>\.env.local scripts/upload-rks-brand-mark.mjs <path to the png>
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
if (!file || !fs.existsSync(file)) throw new Error('Pass the path of the brand mark png')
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
  const { data: cs, error: eRead } = await c.from('company_settings').select('id, brand_mark_path').maybeSingle()
  if (eRead) throw eRead
  if (!cs) throw new Error('RKS company settings not visible')
  const path = `${rks.id}/logo-mark-${Date.now()}.png`
  const { error: e1 } = await c.storage.from('company-assets').upload(path, fs.readFileSync(file), { contentType: 'image/png', upsert: false })
  if (e1) throw e1
  const { error: e2 } = await c.from('company_settings').update({ brand_mark_path: path }).eq('id', cs.id)
  if (e2) throw e2
  console.log('RKS brand mark set:', path, '(was', cs.brand_mark_path ?? 'none', ')')
} finally {
  await switchTo(kinetic.id)
}
