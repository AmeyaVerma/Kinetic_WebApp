// Loads supabase/seed/invoice_items.json (made from Invoice Items Master.xlsx by parse-items-workbook.mjs) into
// the invoice_items table, signed in as the TEST Admin so row-level security applies exactly as in the app.
//
//   node --env-file=<main checkout>\.env.local scripts/load-invoice-items.mjs
//
// Safe to run twice: items are upserted by item_code, and a re-run never touches a GST rate an Admin has since changed
// (only rows that do not exist yet are inserted). Run it once, after migration 0147 is applied.
import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'

for (const f of ['.env.test']) {
  if (!fs.existsSync(f)) continue
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}
const URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
const email = process.env.TEST_ADMIN_EMAIL, password = process.env.TEST_ADMIN_PASSWORD
if (!URL || !KEY || !email || !password) throw new Error('Missing Supabase URL/key or TEST_ADMIN credentials')

const c = createClient(URL, KEY, { auth: { persistSession: false } })
const { error: authErr } = await c.auth.signInWithPassword({ email, password })
if (authErr) throw authErr

const items = JSON.parse(fs.readFileSync('supabase/seed/invoice_items.json', 'utf8'))
const { data: existing, error: e1 } = await c.from('invoice_items').select('item_code')
if (e1) throw e1
const have = new Set((existing ?? []).map((r) => r.item_code))
const fresh = items.filter((i) => !have.has(i.item_code))
for (let i = 0; i < fresh.length; i += 100) {
  const { error } = await c.from('invoice_items').insert(fresh.slice(i, i + 100))
  if (error) throw error
}
const { count } = await c.from('invoice_items').select('*', { count: 'exact', head: true })
console.log(`inserted ${fresh.length}, already there ${items.length - fresh.length}, table now holds ${count}`)
