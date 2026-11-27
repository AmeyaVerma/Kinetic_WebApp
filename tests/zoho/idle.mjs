// Zoho connector, idle state (Round 4 item 15). With nothing connected: the connector answers "not connected", a fake grant code
// fails cleanly, non-Admins and anonymous callers are refused, and NOTHING is stored (checked afterwards through the database).
//   node --env-file=<main checkout>\.env.local tests/zoho/idle.mjs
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
let failed = 0
const check = (name, ok, note = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? '  ' + note : ''}`); if (!ok) failed++ }

const login = async (role) => {
  const c = createClient(URL, KEY, { auth: { persistSession: false } })
  const { error } = await c.auth.signInWithPassword({ email: process.env[`TEST_${role}_EMAIL`], password: process.env[`TEST_${role}_PASSWORD`] })
  if (error) throw error
  return c
}
const call = async (c, body) => {
  const { data, error } = await c.functions.invoke('zoho-invoice', { body })
  if (!error) return { status: 200, body: data }
  const ctx = error.context
  return { status: ctx?.status ?? 0, body: await ctx?.json?.().catch(() => ({})) }
}

const admin = await login('ADMIN')
const finance = await login('FINANCE')

let r = await call(admin, { action: 'test' })
check('idle: test says not connected (503)', r.status === 503 && /not connected/i.test(r.body?.error ?? ''), JSON.stringify(r.body))
r = await call(admin, { action: 'push', invoice_id: '00000000-0000-0000-0000-000000000000' })
check('idle: push refused, nothing sent', r.status >= 400, `${r.status} ${JSON.stringify(r.body)}`)
r = await call(admin, { action: 'connect', client_id: '1000.FAKEFAKEFAKE', client_secret: 'fakefakefake', grant_code: '1000.fake.fake', dc: 'both' })
check('fake code: clean error, not connected', r.status === 400 && !!r.body?.error && !/refresh_token|secret/i.test(JSON.stringify(r.body).replace(/client secret/gi, '')), `${r.status} ${JSON.stringify(r.body)}`)
r = await call(finance, { action: 'connect', client_id: 'x', client_secret: 'y', grant_code: 'z' })
check('Finance cannot connect (403)', r.status === 403, `${r.status} ${JSON.stringify(r.body)}`)
const anon = createClient(URL, KEY, { auth: { persistSession: false } })
r = await call(anon, { action: 'test' })
check('anonymous caller refused', r.status >= 400, `${r.status}`)
r = await call(anon, { action: 'status_sweep' })
check('status_sweep refused without the service key', r.status === 401, `${r.status}`)

// Nothing stored: the connection row is still not connected and the status job does nothing.
const { data: c1 } = await admin.from('zoho_connections').select('connected, org_name').maybeSingle()
check('connection row still not connected', c1 && c1.connected === false && !c1.org_name, JSON.stringify(c1))
console.log(failed ? `\n${failed} FAILED` : '\nall idle checks passed')
process.exit(failed ? 1 : 0)
