// Booking creation read-back test (REQ-062).
//
//   node tests/booking/readback.mjs      (also part of `npm run check`)
//
// Creates a booking as the TEST admin with every wizard field filled in, reads it
// back with a fresh query, and fails if any field came back different or missing.
// The booking is named TEST-READBACK-<time>, flagged is_test, and removed again
// (or, if the database refuses the delete, left flagged as test data).
import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'

for (const f of ['.env.local', '.env.test']) {
  if (!fs.existsSync(f)) continue
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}
const URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
if (!URL || !KEY || !process.env.TEST_ADMIN_EMAIL) {
  console.error('Missing Supabase URL/key or TEST_ADMIN credentials')
  process.exit(2)
}

const c = createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } })
const { error: se } = await c.auth.signInWithPassword({ email: process.env.TEST_ADMIN_EMAIL, password: process.env.TEST_ADMIN_PASSWORD })
if (se) {
  console.error('Cannot sign in as the admin test user:', se.message)
  process.exit(2)
}
const { data: tenants } = await c.auth.getUser().then(async (u) => c.from('tenants').select('id, name'))
const kinetic = tenants.find((t) => /kinetic/i.test(t.name))
const { data: u } = await c.auth.getUser()
await c.from('profiles').update({ active_tenant_id: kinetic.id }).eq('id', u.user.id)

const ref = `TEST-READBACK-${Date.now()}`
const wanted = {
  booking_ref: ref,
  tenant_id: kinetic.id,
  is_test: true,
  direction: 'Export',
  booking_party_name: 'TEST Read-back Customer',
  booking_date: '2026-11-14',
  principal: 'TEST Principal',
  shipper: 'TEST Shipper Ltd',
  consignee: 'TEST Consignee LLC',
  notify_party: 'Same as consignee',
  free_days_origin: 7,
  free_days_dest: 10,
  transit_time: 12,
  vessel_name: 'TEST VESSEL',
  voyage_no: 'TV001',
  port_of_receipt: 'INNSA',
  pol: 'INNSA',
  pod: 'AEJEA',
  final_place_of_discharge: 'AEJEA',
  etd: '2026-12-10T00:00:00+00:00',
  eta: '2026-12-22T00:00:00+00:00',
  freight_terms: 'Prepaid',
  container_type: '20GP',
  container_qty: 2,
  commodity: 'TEST tiles',
  hs_code: '690721',
  packages: 120,
  package_type: 'Pallets',
  gross_weight_kg: 24000,
  costing_later: true,
  cargo_class: 'General',
}

const { error: ie } = await c.from('bookings').insert(wanted)
if (ie) {
  console.error('FAIL: could not create the booking:', ie.message)
  process.exit(1)
}
const { data: back, error: re } = await c.from('bookings').select('*').eq('booking_ref', ref).single()
if (re || !back) {
  console.error('FAIL: created but not readable:', re?.message)
  process.exit(1)
}

const norm = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? new Date(v).toISOString() : v)
const problems = []
for (const [k, v] of Object.entries(wanted)) {
  const got = norm(back[k])
  const want = norm(v)
  if (got === null || got === undefined || (typeof want === 'number' ? Number(got) !== want : got !== want)) {
    problems.push(`${k}: wrote ${JSON.stringify(want)}, read back ${JSON.stringify(got)}`)
  }
}

// clean up
const del = await c.from('bookings').delete().eq('booking_ref', ref)
const left = del.error ? ' (delete refused; left flagged as test data)' : ''

if (problems.length) {
  console.error(`FAIL: ${problems.length} field(s) did not read back${left}`)
  for (const p of problems) console.error('  ' + p)
  process.exit(1)
}
console.log(`PASS: ${Object.keys(wanted).length} booking fields written and read back${left}`)
