// Role test for forbidden reads and writes (REQ-018, REQ-008).
//
//   npm run test:roles
//
// Signs in as each test user with a real password (from the environment, never
// stored in the repo), so every request carries a real token and goes through
// real row-level security. Exits non-zero if any forbidden read or write
// succeeds, or an allowed one is refused.
//
// Environment (put in .env.test, which is git-ignored; see .env.test.example):
//   SUPABASE_URL, SUPABASE_ANON_KEY          (falls back to VITE_* in .env.local)
//   TEST_<KEY>_EMAIL / TEST_<KEY>_PASSWORD   for each key listed below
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
if (!URL || !KEY) {
  console.error('Missing SUPABASE_URL / SUPABASE_ANON_KEY')
  process.exit(2)
}

const STAFF = ['admin', 'ops', 'finance', 'sales', 'mnr', 'hr', 'documentation', 'management']
const PORTAL = ['customer_a', 'customer_b', 'agent']

// ── Expectations ────────────────────────────────────────────────
const NVOCC_WRITERS = ['admin', 'ops', 'sales']
const DOC_WRITERS = ['admin', 'ops', 'sales', 'documentation']
const WRITES = [
  { table: 'bookings', allowed: NVOCC_WRITERS },
  // Phase 3 (0159): Documentation may now write shipments (the edit trigger limits it to the booking's own details).
  { table: 'ff_shipments', allowed: DOC_WRITERS },
  { table: 'parties', allowed: DOC_WRITERS },
  { table: 'containers', allowed: ['admin', 'mnr'] },
  { table: 'bls', allowed: DOC_WRITERS },
  { table: 'cro_documents', allowed: DOC_WRITERS },
  { table: 'invoices', allowed: ['admin', 'finance'] },
  { table: 'company_settings', allowed: ['admin'] },
  { table: 'memberships', allowed: ['admin'] },
  { table: 'audit_log', allowed: [] },
  { table: 'mnr_jobs', allowed: ['admin', 'mnr'] },
  { table: 'employees', allowed: ['admin', 'hr'] },
  { table: 'employee_pay', allowed: ['admin', 'hr'] },
  { table: 'leave_requests', allowed: ['admin', 'hr'] },
  { table: 'payroll_runs', allowed: ['admin', 'hr'] },
  // Round 3 (migration 0145)
  { table: 'ff_documents', allowed: DOC_WRITERS },
  { table: 'ff_legs', allowed: NVOCC_WRITERS },
  { table: 'option_lists', allowed: ['admin'] },
  // Invoicing (migration 0147)
  // D4: Finance, Operations and Documentation may ASK for a new item (it becomes an Approval; nothing is created); everyone else is refused
  { table: 'invoice_items', allowed: ['admin', 'finance', 'ops', 'documentation'] },
  { table: 'party_zoho_links', allowed: ['admin', 'finance'] },
  { table: 'release_overrides', allowed: [] },
  // Invoicing finish (migration 0151)
  { table: 'ff_rate_lines', allowed: DOC_WRITERS },
  // Phase 5 (0162): containers are written by the booking's staff; document files only through the functions (no direct write for anyone)
  { table: 'ff_containers', allowed: DOC_WRITERS },
  { table: 'ff_doc_files', allowed: [] },
  { table: 'zoho_connections', allowed: [] },
  { table: 'zoho_mappings', allowed: [] },
]
const BOOKING_READERS = ['admin', 'ops', 'finance', 'sales', 'mnr', 'documentation', 'management']
const FF_READERS = ['admin', 'ops', 'finance', 'sales', 'documentation', 'management']
// Rows each staff read must (not) return. `home` is the company the rows live in.
const READS = [
  { table: 'bookings', readers: BOOKING_READERS, home: 'Kinetic' },
  { table: 'ff_shipments', readers: FF_READERS, home: 'Kinetic' },
  { table: 'parties', readers: ['admin', 'ops', 'finance', 'sales', 'mnr', 'documentation', 'management'], home: 'both' },
  { table: 'audit_log', readers: ['admin'], home: null },
  { table: 'invoices', readers: ['admin', 'finance', 'management'], home: 'Kinetic' },
  { table: 'tracker_view', readers: BOOKING_READERS, home: 'Kinetic' },
]
// ── Plumbing ───────────────────────────────────────────────────
const results = []
const rec = (role, company, check, ok, note = '') => { if (process.env.DEBUG_TEST) console.error(role, company, check, ok ? 'ok' : 'FAIL ' + note); results.push({ role, company, check, ok, note }) }
const mk = () => createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } })

async function login(key) {
  const email = process.env[`TEST_${key.toUpperCase()}_EMAIL`]
  const password = process.env[`TEST_${key.toUpperCase()}_PASSWORD`]
  if (!email || !password) return { missing: true }
  const c = mk()
  const { error } = await c.auth.signInWithPassword({ email, password })
  if (error) return { error: error.message }
  // These are test accounts: the data-use rule is accepted for them here, otherwise the server (rightly) answers nothing until they have (migration 0180)
  const need = await c.rpc('data_use_needed', { p_version: 'v1' })
  if (need.data === true) await c.rpc('accept_data_use', { p_version: 'v1' })
  return { c }
}

async function setActive(c, tenantId) {
  const { data: u } = await c.auth.getUser()
  const { error } = await c.from('profiles').update({ active_tenant_id: tenantId }).eq('id', u.user.id)
  return error
}
async function activeIs(c, tenantId) {
  const { data: u } = await c.auth.getUser()
  const { data } = await c.from('profiles').select('active_tenant_id').eq('id', u.user.id).single()
  return data?.active_tenant_id === tenantId
}

const denied = (e) => e && (e.code === '42501' || /row-level security/i.test(e.message))

// An insert that satisfies the tenant rule but nothing else. Postgres checks the
// row-level-security rule first: 42501 means the policy refused it; any other
// error (missing column, constraint) means the policy let it through. If it
// somehow succeeds the row is reported so it can be removed.
async function probeInsert(c, table, tenantId) {
  let { error } = await c.from(table).insert({ tenant_id: tenantId })
  if (error && (error.code === 'PGRST204' || /find the 'tenant_id' column/.test(error.message))) {
    ;({ error } = await c.from(table).insert({}))
  }
  if (!error) return { passed: true, note: 'insert succeeded (a row was created!)' }
  return { passed: !denied(error), err: error.message }
}

// real=true ignores rows flagged is_test, so test fixtures made during browser testing do not count as company data.
const HAS_IS_TEST = ['bookings', 'ff_shipments', 'invoices', 'parties', 'tracker_view']
async function count(c, table, tenantId, real = false) {
  let q = c.from(table).select('*', { count: 'exact', head: true })
  if (tenantId) q = q.eq('tenant_id', tenantId)
  if (real && HAS_IS_TEST.includes(table)) q = q.eq('is_test', false)
  const { count: n, error } = await q
  return error ? { error: error.message } : { n }
}

// ── Run ────────────────────────────────────────────────────────
const admin = await login('admin')
if (!admin.c) {
  console.error('Cannot sign in as the admin test user:', admin.error ?? 'credentials missing')
  process.exit(2)
}
const { data: tenants } = await admin.c.from('tenants').select('id, name')
const kinetic = tenants?.find((t) => /kinetic/i.test(t.name))
const rks = tenants?.find((t) => /rks/i.test(t.name))
if (!kinetic || !rks) {
  console.error('Could not find both companies')
  process.exit(2)
}
const COMPANIES = [
  { name: 'Kinetic', id: kinetic.id },
  { name: 'RKS', id: rks.id },
]

for (const role of STAFF) {
  const l = role === 'admin' ? admin : await login(role)
  if (!l.c) {
    rec(role, '-', 'sign in', false, l.missing ? 'credentials not set' : l.error)
    continue
  }
  for (const co of COMPANIES) {
    const err = await setActive(l.c, co.id)
    if (err || !(await activeIs(l.c, co.id))) {
      rec(role, co.name, 'switch company', false, err?.message ?? 'did not switch')
      continue
    }
    for (const w of WRITES) {
      const r = await probeInsert(l.c, w.table, co.id)
      const should = w.allowed.includes(role)
      rec(role, co.name, `write ${w.table}`, r.passed === should, r.note ?? (should ? `allowed write was refused (${r.err})` : `forbidden write succeeded (${r.err})`))
      if (w.table === 'invoice_items' && r.passed && admin?.c) await admin.c.from('approvals').update({ status: 'Rejected', reject_reason: 'role test probe (not a real request)' }).eq('entity_type', 'master_change').eq('status', 'Pending').ilike('summary', 'Insert invoice items%')
    }
    for (const rd of READS) {
      // A role that SHOULD see data is checked against every row (a company may hold only test rows, e.g. Kinetic's
      // two shipments are flagged test); a role that should NOT see data is checked against real rows only, so test
      // fixtures left in the other company do not count as a leak.
      const shouldSeeNow = rd.readers.includes(role) && (rd.home === null || rd.home === 'both' || rd.home === co.name)
      // RKS now holds real bookings of its own, so a role that may read the table but not the other company's rows is checked for the OTHER company's rows only.
      const otherId = rd.readers.includes(role) && rd.home && rd.home !== 'both' && rd.home !== co.name ? (rd.home === 'Kinetic' ? kinetic.id : rks.id) : null
      const r = await count(l.c, rd.table, otherId, !shouldSeeNow)
      if (r.error) {
        rec(role, co.name, `read ${rd.table}`, !rd.readers.includes(role), r.error)
        continue
      }
      const shouldSee = rd.readers.includes(role) && (rd.home === null || rd.home === 'both' || rd.home === co.name)
      rec(role, co.name, `read ${rd.table}`, shouldSee ? r.n > 0 : r.n === 0, shouldSee ? `expected rows, got ${r.n}` : `expected none, got ${r.n}`)
    }
  }
}

// Cross-company wall: a user with one membership cannot reach the other company.
// Parties are shared master data by design, so the wall is shown on tables that
// carry a company: company_settings (both companies have a row) and bookings
// (all rows are Kinetic's).
for (const [key, other, tables] of [
  ['kinetic_only', COMPANIES[1], ['company_settings', 'bookings']],
  ['rks_only', COMPANIES[0], ['company_settings', 'bookings']],
]) {
  const l = await login(key)
  if (!l.c) {
    rec(key, '-', 'sign in', false, l.missing ? 'credentials not set' : l.error)
    continue
  }
  await setActive(l.c, other.id) // try to step into the other company
  const own = COMPANIES.find((c) => c.id !== other.id)
  for (const t of tables) {
    const { data, error } = await l.c.from(t).select('tenant_id').limit(1000)
    const leaked = (data ?? []).filter((r) => r.tenant_id === other.id).length
    rec(key, other.name, `cannot read ${other.name} ${t}`, !error && leaked === 0, error?.message ?? `saw ${leaked} ${other.name} rows`)
    const f = await count(l.c, t, other.id)
    rec(key, other.name, `cannot read ${other.name} ${t} by tenant filter`, !f.error && f.n === 0, f.error ?? `saw ${f.n} rows`)
    const w = await probeInsert(l.c, t, other.id)
    rec(key, other.name, `cannot write ${other.name} ${t}`, w.passed === false, 'write into the other company was not refused')
  }
  const mine = await count(l.c, 'company_settings', own.id)
  rec(key, own.name, `still reads own ${own.name} company_settings`, !mine.error && mine.n > 0, mine.error ?? `saw ${mine.n} rows`)
}

// Portal accounts
const PORTAL_TABLES = ['bookings', 'invoices', 'customer_uploads', 'booking_messages']
const portal = {}
for (const key of PORTAL) {
  const l = await login(key)
  if (!l.c) {
    rec(key, '-', 'sign in', false, l.missing ? 'credentials not set' : l.error)
    continue
  }
  portal[key] = l.c
  const { data: me } = await l.c.auth.getUser()
  for (const t of ['audit_log', 'memberships', 'login_history', 'client_errors']) {
    // A person may read their OWN sign-in row (a browser sign-in creates one); what must never show is anyone else's.
    let q = l.c.from(t).select('*', { count: 'exact', head: true })
    if (t === 'login_history') q = q.neq('user_id', me.user.id)
    const { count: n, error } = await q
    rec(key, '-', `read ${t}${t === 'login_history' ? ' (other people)' : ''}`, error ? true : n === 0, `saw ${n} rows`)
  }
  for (const t of ['bookings', 'ff_shipments', 'invoices', 'parties', 'containers', 'company_settings']) {
    const r = await probeInsert(l.c, t, kinetic.id)
    rec(key, '-', `write ${t}`, r.passed === false, 'portal account wrote a staff table')
  }
}
const pairs = [['customer_a', 'customer_b'], ['customer_a', 'agent'], ['customer_b', 'agent']].filter(([x, y]) => portal[x] && portal[y])
for (const [x, y] of pairs) {
  for (const t of PORTAL_TABLES) {
    const { data: a } = await portal[x].from(t).select('id')
    const { data: b } = await portal[y].from(t).select('id')
    const A = new Set((a ?? []).map((r) => r.id))
    const B = new Set((b ?? []).map((r) => r.id))
    const overlap = [...A].filter((id) => B.has(id))
    rec(`${x}/${y}`, '-', `isolation ${t}`, overlap.length === 0, `${overlap.length} rows visible to both`)
    for (const id of B) {
      const { data } = await portal[x].from(t).select('id').eq('id', id)
      if ((data ?? []).length) {
        rec(x, '-', `direct read of ${y}'s ${t}`, false, id)
        break
      }
    }
  }
}
// The check only means something if the accounts own data.
for (const key of ['customer_a', 'customer_b']) {
  if (!portal[key]) continue
  for (const t of PORTAL_TABLES) {
    const r = await count(portal[key], t, null)
    rec(key, '-', `has own ${t} (isolation exercised)`, !r.error && r.n > 0, r.error ?? 'no rows: run supabase/tests/seed_test_fixtures.sql')
  }
}
if (portal.agent) {
  const r = await count(portal.agent, 'bookings', null)
  rec('agent', '-', 'has own bookings (isolation exercised)', !r.error && r.n > 0, r.error ?? 'no rows: the TEST agent needs a booking (seed_test_fixtures.sql)')
}


// ── RKS Phase 3 (migration 0159) ────────────────────────────────
// Who may edit a booking, who may delete one, a new RKS booking's required fields, and that agents belong to one company.
{
  const A = admin.c
  await setActive(A, rks.id)
  const { data: fx } = await A.from('ff_shipments').select('id, commodity').eq('is_test', true).limit(1)
  const shipment = fx?.[0]
  if (!shipment) {
    rec('admin', 'RKS', 'phase 3 fixture (a test shipment in RKS)', false, 'no is_test shipment in RKS to run the edit checks on')
  } else {
    const original = shipment.commodity
    const asRole = async (role) => {
      const l = role === 'admin' ? admin : await login(role)
      if (!l.c) { rec(role, 'RKS', 'sign in', false, l.missing ? 'credentials not set' : l.error); return null }
      await setActive(l.c, rks.id)
      return l.c
    }
    const ops = await asRole('ops')
    if (ops) {
      const { error } = await ops.from('ff_shipments').update({ commodity: 'OPS-EDIT-ATTEMPT' }).eq('id', shipment.id)
      const { data: after } = await A.from('ff_shipments').select('commodity').eq('id', shipment.id).single()
      rec('ops', 'RKS', 'cannot edit a booking (server refuses)', !!error && after?.commodity === original, error ? 'refused' : 'the edit was accepted')
      const { error: dErr } = await ops.rpc('delete_ff_booking', { p_id: shipment.id, p_reason: 'test' })
      rec('ops', 'RKS', 'cannot delete a booking', !!dErr && /Only an Admin/.test(dErr.message), dErr?.message ?? 'delete accepted')
    }
    const doc = await asRole('documentation')
    if (doc) {
      const { error } = await doc.from('ff_shipments').update({ commodity: 'DOC-EDIT-TEST' }).eq('id', shipment.id)
      rec('documentation', 'RKS', 'can edit a booking', !error, error?.message)
      await A.from('ff_shipments').update({ commodity: original }).eq('id', shipment.id)
      const { error: dErr } = await doc.rpc('delete_ff_booking', { p_id: shipment.id, p_reason: 'test' })
      rec('documentation', 'RKS', 'cannot delete a booking', !!dErr && /Only an Admin/.test(dErr.message), dErr?.message ?? 'delete accepted')
    }
    {
      const { error } = await A.from('ff_shipments').update({ commodity: 'ADMIN-EDIT-TEST' }).eq('id', shipment.id)
      rec('admin', 'RKS', 'can edit a booking', !error, error?.message)
      await A.from('ff_shipments').update({ commodity: original }).eq('id', shipment.id)
      // the fixture above is any test booking; the Tax Invoice rule needs one that really has a Tax Invoice (found explicitly, never an arbitrary row)
      const { data: ti } = await A.from('invoices').select('ff_shipment_id').eq('doc_kind', 'Tax Invoice').eq('is_test', true).not('ff_shipment_id', 'is', null).neq('status', 'Cancelled').is('deleted_at', null).limit(1)
      if (ti?.[0]?.ff_shipment_id) {
        const { error: dErr } = await A.rpc('delete_ff_booking', { p_id: ti[0].ff_shipment_id, p_reason: 'role test' })
        rec('admin', 'RKS', 'cannot delete a booking that has a Tax Invoice', !!dErr && /Tax Invoice/.test(dErr.message), dErr?.message ?? 'a booking with a Tax Invoice was deleted!')
      } else rec('admin', 'RKS', 'Tax Invoice delete rule not exercised (no test booking has a Tax Invoice)', true, 'NOTE skipped')
      const { data: still } = await A.from('ff_shipments').select('id').eq('id', shipment.id)
      rec('admin', 'RKS', 'the refused booking is still listed', (still ?? []).length === 1, 'it disappeared')
    }
  }
  const ref = 'ZZPH3-' + Date.now()
  let r = await A.from('ff_shipments').insert({ ref, mode: 'Sea FCL', stage: 'Booking', commodity: 'x', packages: '1', package_type: 'BOX', gross_weight_kg: '1' })
  rec('admin', 'RKS', 'a new RKS booking needs Import or Export', !!r.error && /Import or Export/.test(r.error.message), r.error?.message ?? 'saved without Import/Export')
  r = await A.from('ff_shipments').insert({ ref: ref + 'B', mode: 'Sea FCL', stage: 'Booking', booking_type: 'Import' })
  rec('admin', 'RKS', 'a new RKS booking needs its cargo', !!r.error && /Required: commodity/.test(r.error.message), r.error?.message ?? 'saved without cargo')

  // Agents and lines belong to one company.
  await setActive(A, rks.id)
  const rksAgents = await A.from('agents').select('name')
  const leak = (rksAgents.data ?? []).filter((a) => /ZARNEGAR|MOJ MADD|Star Marine|ALPHABETA/i.test(a.name)).length
  rec('admin', 'RKS', 'RKS sees no Kinetic agent', !rksAgents.error && leak === 0 && (rksAgents.data ?? []).length >= 5, rksAgents.error?.message ?? `saw ${leak} Kinetic agents, ${(rksAgents.data ?? []).length} in all`)
  const rksLines = await A.from('lines').select('id')
  rec('admin', 'RKS', 'RKS has its own lines list', !rksLines.error && (rksLines.data ?? []).length >= 20, rksLines.error?.message ?? `${(rksLines.data ?? []).length} lines`)
  await setActive(A, kinetic.id)
  const kAgents = await A.from('agents').select('name')
  const kHas = (kAgents.data ?? []).some((a) => /ZARNEGAR/i.test(a.name))
  rec('admin', 'Kinetic', 'Kinetic still sees its own agents', !kAgents.error && kHas, kAgents.error?.message ?? 'Kinetic agents are gone')
  const kRks = (kAgents.data ?? []).filter((a) => /^(GNW|VGL|Gemline|Arkas|Tirrena)$/i.test(a.name)).length
  rec('admin', 'Kinetic', 'Kinetic sees none of RKS agents', kRks === 0, `saw ${kRks} RKS agents`)
}

// ── BUG-003: the person who raised a master change cannot approve it themselves; only an Admin or Approver can approve ──
{
  const A = admin.c
  await setActive(A, rks.id)
  const sales = await login('sales')
  const ops = await login('ops')
  if (!sales.c || !ops.c) {
    rec('sales', 'RKS', 'BUG-003 sign in', false, 'sales/ops credentials not set')
  } else {
    await setActive(sales.c, rks.id); await setActive(ops.c, rks.id)
    const { data: su } = await sales.c.auth.getUser()
    const { data: mem } = await A.from('memberships').select('id, is_approver').eq('user_id', su.user.id).eq('tenant_id', rks.id).maybeSingle()
    if (!mem) {
      rec('sales', 'RKS', 'BUG-003 sales has an RKS membership', false, 'no membership')
    } else {
      const wasApprover = mem.is_approver
      await A.from('memberships').update({ is_approver: true }).eq('id', mem.id)
      const name = 'ZZ BUG003 ' + Date.now()
      await A.rpc('set_tab_grant', { p_user: su.user.id, p_tab: 'master', p_granted: true }) // Phase 2: a Master change is only filed by someone with the Master tab
      const ins = await sales.c.from('lines').insert({ name, tenant_id: rks.id })
      const { data: pend } = await A.from('approvals').select('id, status').eq('entity_type', 'master_change').eq('tenant_id', rks.id).order('created_at', { ascending: false }).limit(1)
      const appr = pend?.[0]
      if (!appr) {
        rec('sales', 'RKS', 'BUG-003 a non-admin line request becomes a pending approval', false, ins.error?.message ?? 'no approval row')
      } else {
        const self = await sales.c.rpc('apply_master_change', { p_approval: appr.id })
        rec('sales', 'RKS', 'cannot approve their own master change, even as an Approver', !!self.error && /You raised this request/.test(self.error.message), self.error?.message ?? 'the requester approved their own change!')
        const other = await ops.c.rpc('apply_master_change', { p_approval: appr.id })
        rec('ops', 'RKS', 'a non-approver cannot approve a master change', !!other.error && /Only an Admin or an Approver/.test(other.error.message), other.error?.message ?? 'a non-approver approved it!')
        await A.from('approvals').update({ status: 'Rejected' }).eq('id', appr.id)
      }
      await A.rpc('reset_tab_grants', { p_user: su.user.id })
      await A.from('lines').delete().eq('name', name)
      await A.from('memberships').update({ is_approver: wasApprover }).eq('id', mem.id)
    }
  }
}

// ── RKS Phase 6 (migration 0163): invoicing server rules ──
{
  const A = admin.c
  await setActive(A, rks.id)
  const { data: fx } = await A.from('ff_shipments').select('id').eq('is_test', true).limit(1)
  const ffId = fx?.[0]?.id
  const { data: item } = await A.from('invoice_items').select('id, gst_rate').eq('active', true).limit(1)
  const it = item?.[0]
  const pick = async (filter) => (await filter(A.from('parties').select('id, gstin, state, country').limit(1))).data?.[0]
  const mh = await pick((q) => q.like('gstin', '27%'))
  const gj = await pick((q) => q.like('gstin', '24%'))
  const ov = await pick((q) => q.is('gstin', null).not('country', 'is', null).not('country', 'ilike', 'india'))
  if (!ffId || !it || !mh || !gj) {
    rec('admin', 'RKS', 'phase 6 fixture (test shipment, an item, a Maharashtra and a Gujarat party)', false, `ff ${!!ffId} item ${!!it} mh ${!!mh} gj ${!!gj}`)
  } else {
    const line = (extra = {}) => ({ item_id: it.id, particulars: 'x', qty: 2, uom: 'NOS', rate: 1000, currency: 'INR', ex_rate: 1, discount: 0, ...extra })
    const mkp = (party, extra = {}, lines = [line()]) => ({ doc_type: 'sales', ff_shipment_id: ffId, party_id: party, invoice_date: '2026-11-27', currency: 'INR', lines, ...extra })
    const made = []
    // tax columns follow the customer: Maharashtra CGST+SGST, Gujarat IGST, overseas zero-rated
    for (const [who, party, want] of [['Maharashtra', mh, 'CGST_SGST'], ['Gujarat', gj, 'IGST'], ['overseas', ov, 'ZERO_RATED_LUT']]) {
      if (!party) { if (who === 'overseas') continue; rec('admin', 'RKS', `tax type for ${who}`, false, 'no such party'); continue }
      const { data: id, error } = await A.rpc('save_invoice', { p: mkp(party.id) })
      if (id) made.push(id)
      const { data: row } = id ? await A.from('invoices').select('tax_treatment, tax_total, subtotal, grand_total').eq('id', id).single() : { data: null }
      rec('admin', 'RKS', `a draft for a ${who} customer uses ${want}`, !error && row?.tax_treatment === want, error?.message ?? `got ${row?.tax_treatment}`)
      if (who === 'Gujarat' && row) rec('admin', 'RKS', 'totals are calculated by the server (2 x 1000 at the item rate)', Number(row.subtotal) === 2000 && Math.abs(Number(row.tax_total) - 2000 * Number(it.gst_rate) / 100) < 0.01, JSON.stringify(row))
    }
    // BUG-023: a draft raised on a test booking is a test record too
    if (made[0]) { const { data: tt } = await A.from('invoices').select('is_test').eq('id', made[0]).single(); rec('admin', 'RKS', 'a draft on a test booking is flagged as a test record', tt?.is_test === true, 'is_test was false') }
    // a forged IGST % or amount is ignored
    const { data: fid, error: fErr } = await A.rpc('save_invoice', { p: mkp(gj.id, {}, [line({ gst_rate: 99, amount: 1, taxable: 1, line_total: 1, igst_amount: 1 })]) })
    if (fid) made.push(fid)
    const { data: fl } = fid ? await A.from('invoice_lines').select('gst_rate, amount, taxable_amount, line_total').eq('invoice_id', fid) : { data: null }
    rec('admin', 'RKS', 'a forged tax rate and forged amounts are ignored', !fErr && fl?.length === 1 && Number(fl[0].gst_rate) === Number(it.gst_rate) && Number(fl[0].amount) === 2000 && Number(fl[0].line_total) > 2000, fErr?.message ?? JSON.stringify(fl))
    // a draft keeps everything when saved and reopened; a stale save is refused
    if (made[0]) {
      const id = made[0]
      const { data: before } = await A.from('invoices').select('saved_at').eq('id', id).single()
      const { error: ok1 } = await A.rpc('save_invoice', { p: mkp(gj.id, { id, expected_saved_at: before.saved_at }, [line({ narration: 'kept' }), line({ qty: 5, rate: 10 })]) })
      const { data: lines } = await A.from('invoice_lines').select('narration, qty').eq('invoice_id', id).order('line_no')
      rec('admin', 'RKS', 'Save draft keeps the lines and narration', !ok1 && lines?.length === 2 && lines[0].narration === 'kept' && Number(lines[1].qty) === 5, ok1?.message ?? JSON.stringify(lines))
      const { error: stale } = await A.rpc('save_invoice', { p: mkp(gj.id, { id, expected_saved_at: before.saved_at }) })
      rec('admin', 'RKS', 'a save on a stale copy is refused, not overwritten', !!stale && /Somebody else saved/.test(stale.message), stale?.message ?? 'a stale save went through')
    }
    // delete: Admin only, with a reason, a draft only; a direct delete is refused for everybody
    const victim = made[made.length - 1]
    if (victim) {
      const fin = await login('finance'); const ops = await login('ops')
      for (const [name, c] of [['finance', fin.c], ['ops', ops.c]]) {
        if (!c) { rec(name, 'RKS', 'sign in', false, 'credentials not set'); continue }
        await setActive(c, rks.id)
        const r = await c.rpc('delete_invoice', { p_id: victim, p_reason: 'role test' })
        rec(name, 'RKS', 'cannot delete an invoice', !!r.error && /Only an Admin/.test(r.error.message), r.error?.message ?? 'a non-admin deleted an invoice!')
        await c.from('invoices').delete().eq('id', victim)
        const { data: still } = await A.from('invoices').select('id').eq('id', victim)
        rec(name, 'RKS', 'cannot delete an invoice by a direct request', still?.length === 1, 'the row is gone after a direct delete')
      }
      const noWhy = await A.rpc('delete_invoice', { p_id: victim, p_reason: '  ' })
      rec('admin', 'RKS', 'delete needs a reason', !!noWhy.error && /reason/i.test(noWhy.error.message), noWhy.error?.message ?? 'deleted without a reason')
      await A.from('invoices').delete().eq('id', victim)
      const { data: stillA } = await A.from('invoices').select('id').eq('id', victim)
      rec('admin', 'RKS', 'even an Admin cannot delete by a direct request', stillA?.length === 1, 'the row is gone after a direct delete')
      for (const id of made) {
        const r = await A.rpc('delete_invoice', { p_id: id, p_reason: 'role test cleanup' })
        if (id === victim) rec('admin', 'RKS', 'Admin deletes a draft with a reason', !r.error, r.error?.message)
        else if (r.error) console.error('cleanup', id, r.error.message)
      }
      const { data: gone } = await A.from('invoices').select('id').in('id', made)
      rec('admin', 'RKS', 'a deleted draft is hidden from lists', (gone ?? []).length === 0, `${(gone ?? []).length} still listed`)
    }
  }
}

// ── RKS Phase 7 (migration 0165): agents ──
{
  const A = admin.c
  await setActive(A, rks.id)
  const asRole = async (role) => { const l = await login(role); if (!l.c) { rec(role, 'RKS', 'sign in', false, l.missing ? 'credentials not set' : l.error); return null } await setActive(l.c, rks.id); return l.c }
  const { data: ag } = await A.from('agents').select('id, name, notes').eq('tenant_id', rks.id).limit(1)
  const agent = ag?.[0]
  const { data: fx } = await A.from('ff_shipments').select('id, agent_ref').eq('is_test', true).limit(1)
  const sh = fx?.[0]
  if (!agent || !sh) {
    rec('admin', 'RKS', 'phase 7 fixture (an RKS agent and a test booking)', false, `agent ${!!agent} booking ${!!sh}`)
  } else {
    // Invoices & bills of an agent: Admin and Finance only, enforced by the function
    for (const role of ['ops', 'documentation']) {
      const c = await asRole(role)
      if (!c) continue
      const r = await c.rpc('agent_invoices', { p_agent: agent.id })
      rec(role, 'RKS', "cannot read an agent's invoices and bills", !!r.error && /Only Admin and Finance/.test(r.error.message), r.error?.message ?? 'rows returned')
    }
    const fin = await asRole('finance')
    if (fin) {
      const r = await fin.rpc('agent_invoices', { p_agent: agent.id })
      rec('finance', 'RKS', "can read an agent's invoices and bills", !r.error, r.error?.message)
    }
    const ra = await A.rpc('agent_invoices', { p_agent: agent.id })
    rec('admin', 'RKS', "can read an agent's invoices and bills", !ra.error, ra.error?.message)

    // Edit: Ops cannot (also by a direct request); Documentation's change becomes an approval; nothing changes until an Admin approves
    const ops = await asRole('ops')
    if (ops) {
      await ops.from('agents').update({ notes: 'ops direct edit' }).eq('id', agent.id)
      const { data: after } = await A.from('agents').select('notes').eq('id', agent.id).single()
      rec('ops', 'RKS', 'cannot edit an agent by a direct request', after?.notes === agent.notes, 'the agent was changed by Ops')
    }
    const doc = await asRole('documentation')
    if (doc) {
      const { count: before } = await A.from('approvals').select('*', { count: 'exact', head: true }).eq('entity_type', 'master_change').eq('entity_id', agent.id).eq('status', 'Pending')
      await doc.from('agents').update({ notes: 'documentation edit' }).eq('id', agent.id)
      const { data: after } = await A.from('agents').select('notes').eq('id', agent.id).single()
      const { data: pend, count: nowCount } = await A.from('approvals').select('id', { count: 'exact' }).eq('entity_type', 'master_change').eq('entity_id', agent.id).eq('status', 'Pending')
      rec('documentation', 'RKS', "an agent edit becomes an approval and changes nothing yet", after?.notes === agent.notes && (nowCount ?? 0) === (before ?? 0) + 1, `notes ${after?.notes}, pending ${before} -> ${nowCount}`)
      for (const p of pend ?? []) await A.from('approvals').update({ status: 'Rejected' }).eq('id', p.id)
      const n = await doc.from('agent_notes').insert({ tenant_id: rks.id, agent_id: agent.id, note: 'role test note' })
      rec('documentation', 'RKS', 'can add a note to an agent', !n.error, n.error?.message)
      await A.from('agent_notes').delete().eq('note', 'role test note')
    }
    // an agent used by a booking cannot be deleted, by anyone
    await A.from('ff_shipments').update({ agent_ref: agent.id }).eq('id', sh.id)
    const del = await A.from('agents').delete().eq('id', agent.id)
    const { data: still } = await A.from('agents').select('id').eq('id', agent.id)
    rec('admin', 'RKS', 'an agent that a booking uses cannot be deleted', !!del.error && /used by a booking/.test(del.error.message) && still?.length === 1, del.error?.message ?? 'the agent was deleted!')
    await A.from('ff_shipments').update({ agent_ref: sh.agent_ref ?? null }).eq('id', sh.id)
    // an agent documents slot: Admin only may delete
    const dd = await (doc ?? ops)?.rpc('delete_agent_doc_file', { p_id: '00000000-0000-0000-0000-000000000000', p_reason: 'x' })
    rec('documentation', 'RKS', 'cannot delete an agent document', !!dd?.error && /Only an Admin/.test(dd.error.message), dd?.error?.message ?? 'no refusal')
    // the company wall: Kinetic sees none of RKS agents
    await setActive(A, kinetic.id)
    const { data: kag } = await A.from('agents').select('name')
    rec('admin', 'Kinetic', 'Kinetic sees none of RKS agents in the Agents list', !(kag ?? []).some((a) => /^(GNW|VGL|Gemline|Arkas|Tirrena)$/i.test(a.name)), 'an RKS agent is visible in Kinetic')
    await setActive(A, rks.id)
  }
  // BUG-024: compound numbers are hyphenated in the amount in words
  const w = await A.rpc('amount_in_words', { p_amount: 95, p_cur: 'INR' })
  rec('admin', 'RKS', 'amount in words hyphenates (Ninety-Five)', w.data === 'Ninety-Five Rupees Only', String(w.data ?? w.error?.message))
}

// ── Agent to party link (migration 0166) ──
{
  const A = admin.c
  await setActive(A, kinetic.id)
  const { data: kp } = await A.from('parties').select('id').limit(1)
  const kineticParty = kp?.[0]?.id
  await setActive(A, rks.id)
  const { data: ag } = await A.from('agents').select('id, party_id').eq('tenant_id', rks.id).limit(2)
  const { data: rp } = await A.from('parties').select('id, legal_name').eq('tenant_id', rks.id).eq('is_test', true).limit(1)
  const agent = ag?.[0]
  const rksParty = rp?.[0]
  if (!agent || !kineticParty || !rksParty) {
    rec('admin', 'RKS', 'agent link fixture (an RKS agent, an RKS test party, a Kinetic party)', false, `agent ${!!agent} rksParty ${!!rksParty} kineticParty ${!!kineticParty}`)
  } else {
    const bad = await A.from('agents').update({ party_id: kineticParty }).eq('id', agent.id)
    rec('admin', 'RKS', 'an RKS agent can never link to a Kinetic party', !!bad.error && /another company/.test(bad.error.message), bad.error?.message ?? 'the link was accepted!')
    const { data: after } = await A.from('agents').select('party_id').eq('id', agent.id).single()
    rec('admin', 'RKS', 'the refused link left the agent unlinked', after?.party_id === (agent.party_id ?? null), `party_id is ${after?.party_id}`)
    // unlinked: no rows, never a name match; linked: only that party's invoices
    await A.from('agents').update({ party_id: null }).eq('id', agent.id)
    const none = await A.rpc('agent_invoices', { p_agent: agent.id })
    rec('admin', 'RKS', 'an unlinked agent shows no invoices (no name matching)', !none.error && (none.data ?? []).length === 0, none.error?.message ?? `${(none.data ?? []).length} rows`)
    const ok = await A.from('agents').update({ party_id: rksParty.id }).eq('id', agent.id)
    rec('admin', 'RKS', 'an agent can link to a party of its own company', !ok.error, ok.error?.message)
    const linked = await A.rpc('agent_invoices', { p_agent: agent.id })
    const { data: mine } = await A.from('invoices').select('id').eq('party_id', rksParty.id)
    rec('admin', 'RKS', "a linked agent shows exactly that party's invoices", !linked.error && (linked.data ?? []).length === (mine ?? []).length, linked.error?.message ?? `${(linked.data ?? []).length} vs ${(mine ?? []).length}`)
    await A.from('agents').update({ party_id: agent.party_id ?? null }).eq('id', agent.id)
  }
}

// ── RKS Phase 4 (migration 0161): the lifecycle moves only when a step is ticked ──
{
  const A = admin.c
  await setActive(A, rks.id)
  const lists = await A.from('lifecycle_steps').select('direction, mode').eq('active', true)
  const cnt = (d, m) => (lists.data ?? []).filter((r) => r.direction === d && r.mode === m).length
  // bookings made before Spec v3 keep their old lists (no mode); every new booking follows the list for its mode
  rec('admin', 'RKS', 'RKS keeps 13 Export and 11 Import steps for older bookings', cnt('Export', null) === 13 && cnt('Import', null) === 11, `export ${cnt('Export', null)}, import ${cnt('Import', null)}`)
  rec('admin', 'RKS', 'Spec v3 lists: Export FCL 14, Import FCL 14, Export LCL 15, Import LCL 14, Export Air 8, Import Air 8',
    cnt('Export', 'Sea FCL') === 14 && cnt('Import', 'Sea FCL') === 14 && cnt('Export', 'Sea LCL') === 15 && cnt('Import', 'Sea LCL') === 14 && cnt('Export', 'Air') === 8 && cnt('Import', 'Air') === 8,
    `eF ${cnt('Export', 'Sea FCL')} iF ${cnt('Import', 'Sea FCL')} eL ${cnt('Export', 'Sea LCL')} iL ${cnt('Import', 'Sea LCL')} eA ${cnt('Export', 'Air')} iA ${cnt('Import', 'Air')}`)
  await setActive(A, kinetic.id)
  const kLists = await A.from('lifecycle_steps').select('id')
  rec('admin', 'Kinetic', 'Kinetic has no RKS lifecycle steps', !kLists.error && (kLists.data ?? []).length === 0, `saw ${(kLists.data ?? []).length}`)
  await setActive(A, rks.id)

  const { data: fx } = await A.from('ff_shipments').select('id, booking_type, lc_done').eq('is_test', true).limit(1)
  const sh = fx?.[0]
  if (!sh) {
    rec('admin', 'RKS', 'phase 4 fixture (a test shipment in RKS)', false, 'no is_test shipment in RKS')
  } else {
    await A.from('ff_shipments').update({ booking_type: 'Export' }).eq('id', sh.id)
    // The test booking may have been worked by hand since the last run: put it back at 0% first (Closed is unticked before the rest).
    const { data: live } = await A.from('ff_lifecycle_ticks').select('id').eq('ff_shipment_id', sh.id).is('unticked_at', null).order('ticked_at', { ascending: false })
    for (const tk of live ?? []) await A.rpc('untick_ff_step', { p_tick: tk.id, p_reason: 'role test reset' })
    const { data: steps } = await A.rpc('ff_steps_for', { p_ff: sh.id })
    const first = steps[0].id
    const closing = steps.find((s) => s.is_closing).id
    const asRole = async (role) => { const l = await login(role); if (!l.c) { rec(role, 'RKS', 'sign in', false, l.missing ? 'credentials not set' : l.error); return null } await setActive(l.c, rks.id); return l.c }
    const today = new Date().toISOString().slice(0, 10)
    const fin = await asRole('finance')
    if (fin) {
      const { error } = await fin.rpc('tick_ff_step', { p_ff: sh.id, p_step: first, p_date: today, p_note: null })
      rec('finance', 'RKS', 'cannot tick a lifecycle step', !!error && /Only Operations/.test(error.message), error?.message ?? 'finance ticked a step!')
      const { count } = await fin.from('ff_lifecycle_ticks').select('*', { count: 'exact', head: true })
      rec('finance', 'RKS', 'can read the lifecycle', count !== null, 'finance cannot read ticks')
      const w = await fin.from('ff_lifecycle_ticks').insert({ tenant_id: rks.id, ff_shipment_id: sh.id, step_id: first, step_name: 'x', direction: 'Export', done_on: today })
      rec('finance', 'RKS', 'cannot write a tick directly', !!w.error, 'a direct insert into ticks was accepted')
    }
    const ops = await asRole('ops')
    if (ops) {
      let r = await ops.rpc('tick_ff_step', { p_ff: sh.id, p_step: first, p_date: '2999-01-01', p_note: null })
      rec('ops', 'RKS', 'a future date is refused', !!r.error && /future/.test(r.error.message), r.error?.message ?? 'future date accepted')
      r = await ops.rpc('tick_ff_step', { p_ff: sh.id, p_step: first, p_date: '2020-01-01', p_note: null })
      rec('ops', 'RKS', 'a date before the booking is refused', !!r.error && /before the booking date/.test(r.error.message), r.error?.message ?? 'old date accepted')
      r = await ops.rpc('tick_ff_step', { p_ff: sh.id, p_step: closing, p_date: today, p_note: null })
      rec('ops', 'RKS', 'Closed is refused while steps are open', !!r.error && /last step can be ticked/.test(r.error.message), r.error?.message ?? 'Closed accepted early')
      r = await ops.from('ff_shipments').update({ lc_done: 9, lc_stage: 'Closed' }).eq('id', sh.id)
      rec('ops', 'RKS', 'the lifecycle cannot be written directly', !!r.error && /only when a step is ticked/.test(r.error.message), r.error?.message ?? 'direct lifecycle write accepted')
      r = await ops.rpc('tick_ff_step', { p_ff: sh.id, p_step: first, p_date: today, p_note: 'role test' })
      rec('ops', 'RKS', 'can tick a step', !r.error, r.error?.message)
      // Phase 3: hazardous cargo raises an Admin approval (the approvals type list must allow it)
      await A.from('ff_shipments').update({ hazmat_status: 'Non-Haz' }).eq('id', sh.id)
      const hz = await A.from('ff_shipments').update({ hazmat_status: 'Haz' }).eq('id', sh.id)
      rec('admin', 'RKS', 'hazardous cargo can be switched on and raises an approval', !hz.error, hz.error?.message)
      const { data: hzA } = await A.from('approvals').select('id').eq('entity_type', 'hazardous_cargo').eq('entity_id', sh.id).eq('status', 'Pending')
      rec('admin', 'RKS', 'the hazardous cargo approval is waiting for an Admin', (hzA ?? []).length > 0, `saw ${(hzA ?? []).length}`)
      for (const x of hzA ?? []) await A.from('approvals').update({ status: 'Rejected' }).eq('id', x.id)
      await A.from('ff_shipments').update({ hazmat_status: 'Non-Haz' }).eq('id', sh.id)
      const { data: tk } = await A.from('ff_lifecycle_ticks').select('id').eq('ff_shipment_id', sh.id).is('unticked_at', null).limit(1)
      const tickId = tk?.[0]?.id
      r = await ops.rpc('untick_ff_step', { p_tick: tickId, p_reason: 'test' })
      rec('ops', 'RKS', 'cannot untick', !!r.error && /Only Documentation and Admin/.test(r.error.message), r.error?.message ?? 'ops unticked')
      const doc = await asRole('documentation')
      if (doc && tickId) {
        r = await doc.rpc('untick_ff_step', { p_tick: tickId, p_reason: '' })
        rec('documentation', 'RKS', 'unticking needs a reason', !!r.error && /reason is required/.test(r.error.message), r.error?.message ?? 'no-reason untick accepted')
        r = await doc.rpc('untick_ff_step', { p_tick: tickId, p_reason: 'role test cleanup' })
        rec('documentation', 'RKS', 'can untick with a reason', !r.error, r.error?.message)
      }
    }
    const { data: after } = await A.from('ff_shipments').select('lc_done, lc_stage').eq('id', sh.id).single()
    rec('admin', 'RKS', 'after tick and untick the booking is back at 0', after?.lc_done === 0 && after?.lc_stage === 'Not started', JSON.stringify(after))
    await A.from('ff_shipments').update({ booking_type: sh.booking_type }).eq('id', sh.id)
  }
}

// ── RKS Phase 5 (migration 0162): documents ─────────────────────────────────────────────────────
{
  const A = admin.c
  await setActive(A, rks.id)
  const { data: fx } = await A.from('ff_shipments').select('id, booking_type').eq('is_test', true).limit(1)
  const sh = fx?.[0]
  if (!sh) {
    rec('admin', 'RKS', 'phase 5 fixture (a test shipment in RKS)', false, 'no is_test shipment in RKS')
  } else {
    await A.from('ff_shipments').update({ booking_type: 'Import' }).eq('id', sh.id)
    const pdf = Buffer.from('%PDF-1.4\n% role test file\n')
    const mk = (slot) => `${rks.id}/${sh.id}/${slot}/${Date.now()}-${Math.random().toString(36).slice(2, 6)}-role-test.pdf`
    const asRole = async (role) => { const l = await login(role); if (!l.c) { rec(role, 'RKS', 'sign in', false, l.missing ? 'credentials not set' : l.error); return null } await setActive(l.c, rks.id); return l.c }
    const uploadAs = async (c, slot) => {
      const path = mk(slot)
      const up = await c.storage.from('ff-doc-files').upload(path, pdf, { contentType: 'application/pdf', upsert: false })
      if (up.error) return { error: up.error.message, path }
      const r = await c.rpc('add_ff_doc_file', { p_ff: sh.id, p_slot: slot, p_path: path, p_name: 'role-test.pdf', p_size: pdf.length, p_type: 'application/pdf' })
      return { error: r.error?.message, version: r.data, path }
    }
    const ids = []
    const t0 = new Date(Date.now() - 2000).toISOString()
    const ops = await asRole('ops')
    if (ops) {
      const r1 = await uploadAs(ops, 'MBL')
      rec('ops', 'RKS', 'can upload a document', !r1.error, r1.error)
      const r2 = await uploadAs(ops, 'MBL')
      rec('ops', 'RKS', 'a second upload is a new version', !r2.error && r2.version === r1.version + 1, `v${r1.version} then v${r2.version} ${r2.error ?? ''}`)
      const d = await ops.rpc('delete_ff_doc_file', { p_id: '00000000-0000-0000-0000-000000000000', p_reason: 'x' })
      rec('ops', 'RKS', 'cannot delete a document', !!d.error && /Only an Admin/.test(d.error.message), d.error?.message ?? 'ops deleted')
      const g = await ops.rpc('issue_ff_document', { p_ff: sh.id, p_kind: 'CAN', p_expected: 'x', p_revision: 0, p_payload: {}, p_path: mk('CAN'), p_name: 'x.pdf', p_size: 1 })
      rec('ops', 'RKS', 'cannot issue a CAN', !!g.error && /Only Documentation and Admin/.test(g.error.message), g.error?.message ?? 'ops issued')
    }
    const fin = await asRole('finance')
    if (fin) {
      const r = await uploadAs(fin, 'DO')
      rec('finance', 'RKS', 'cannot upload a document', !!r.error, 'finance uploaded')
      const { data } = await fin.from('ff_doc_files').select('id').eq('ff_shipment_id', sh.id)
      rec('finance', 'RKS', 'can see the documents', (data ?? []).length > 0, 'finance sees none')
      const { data: ob } = await A.from('ff_doc_files').select('storage_path').eq('ff_shipment_id', sh.id).is('deleted_at', null).limit(6)
      let s = { error: { message: 'no file' } }
      for (const o of ob ?? []) { s = await fin.storage.from('ff-doc-files').createSignedUrl(o.storage_path, 30); if (!s.error) break }
      rec('finance', 'RKS', 'can open a file by signed link', !s.error, s.error?.message)
    }
    const doc = await asRole('documentation')
    if (doc) {
      const r = await uploadAs(doc, 'CI_PL')
      rec('documentation', 'RKS', 'can upload a document', !r.error, r.error)
      const g = await doc.rpc('issue_ff_document', { p_ff: sh.id, p_kind: 'CAN', p_expected: 'RKS/CAN/x', p_revision: 0, p_payload: { consignee_name: '', eta_pod: '', pod: '', containers: [] }, p_path: mk('CAN'), p_name: 'x.pdf', p_size: 1 })
      rec('documentation', 'RKS', 'a CAN without its required fields is refused', !!g.error && /required/i.test(g.error.message), g.error?.message ?? 'issued with no consignee')
      const g2 = await doc.rpc('issue_ff_document', { p_ff: sh.id, p_kind: 'FREIGHT_CERT', p_expected: 'RKS/FC/x', p_revision: 0, p_payload: { bl_no: 'X', containers: [{ no: 'A' }], freight: [{ a: 1 }] }, p_path: mk('FREIGHT_CERT'), p_name: 'x.pdf', p_size: 1 })
      rec('documentation', 'RKS', 'a stale number is refused and takes no number', !!g2.error && /moved on/.test(g2.error.message), g2.error?.message ?? 'issued with a wrong number')
    }
    // a booking that is not an Import cannot issue a CAN
    await A.from('ff_shipments').update({ booking_type: 'Export' }).eq('id', sh.id)
    if (doc) {
      const g = await doc.rpc('issue_ff_document', { p_ff: sh.id, p_kind: 'CAN', p_expected: 'x', p_revision: 0, p_payload: { consignee_name: 'A', eta_pod: 'B', pod: 'C', containers: [{ no: 'A' }] }, p_path: mk('CAN'), p_name: 'x.pdf', p_size: 1 })
      rec('documentation', 'RKS', 'a CAN is refused on an Export booking', !!g.error && /Import bookings only/.test(g.error.message), g.error?.message ?? 'CAN issued on Export')
    }
    // company wall: a Kinetic-only person cannot see or open an RKS file
    const ko = await login('kinetic_only')
    if (ko.c) {
      await setActive(ko.c, kinetic.id)
      const { data: ob } = await A.from('ff_doc_files').select('storage_path').eq('ff_shipment_id', sh.id).limit(1)
      const s = await ko.c.storage.from('ff-doc-files').createSignedUrl(ob?.[0]?.storage_path ?? 'x', 30)
      rec('kinetic_only', 'Kinetic', 'cannot open an RKS file by signed link', !!s.error, 'a Kinetic user got a link to an RKS file')
      const { data: rows } = await ko.c.from('ff_doc_files').select('id')
      rec('kinetic_only', 'Kinetic', 'sees none of RKS documents', (rows ?? []).length === 0, `saw ${(rows ?? []).length}`)
    }
    // Admin delete is soft and needs a reason. Only files this test uploaded are removed: an issued CAN or Freight Certificate (a real number) is never touched.
    const { data: mine } = await A.from('ff_doc_files').select('id').eq('ff_shipment_id', sh.id).eq('kind', 'upload').gte('uploaded_at', t0)
    for (const r of mine ?? []) ids.push(r.id)
    const noReason = await A.rpc('delete_ff_doc_file', { p_id: ids[0], p_reason: '' })
    rec('admin', 'RKS', 'deleting a document needs a reason', !!noReason.error && /reason is required/.test(noReason.error.message), noReason.error?.message ?? 'no-reason delete accepted')
    for (const id of ids) await A.rpc('delete_ff_doc_file', { p_id: id, p_reason: 'role test cleanup' })
    const { data: left } = await A.from('ff_doc_files').select('id').eq('ff_shipment_id', sh.id)
    rec('admin', 'RKS', 'a deleted document leaves the list', (left ?? []).filter((x) => ids.includes(x.id)).length === 0, `${(left ?? []).length} still listed`)
    await A.from('ff_shipments').update({ booking_type: sh.booking_type }).eq('id', sh.id)
  }
}

// ── Spec v3 Phase 1 (migration 0178): safety. Every department tries to read what it should not, as itself, through real RLS ──
{
  const A = admin.c
  await setActive(A, rks.id)
  const DEPTS = ['ops', 'finance', 'sales', 'documentation', 'hr', 'management', 'mnr']
  // seed one row in each HR and payroll table (test ids, removed at the end)
  const eid = 'roletest-emp-' + Date.now()
  const seeds = [
    await A.from('employees').insert({ id: eid, tenant_id: rks.id, data: { name: 'Role Test', salary: 1 } }),
    await A.from('employee_pay').insert({ employee_id: eid, tenant_id: rks.id, salary_monthly_inr: 1 }),
    await A.from('payroll_runs').insert({ id: eid, tenant_id: rks.id, data: { month: 'x' } }),
    await A.from('leave_requests').insert({ id: eid, tenant_id: rks.id, data: { days: 1 } }),
  ]
  rec('admin', 'RKS', 'phase 1 fixture: HR and payroll test rows were seeded', seeds.every((s) => !s.error), seeds.map((s) => s.error?.message).filter(Boolean).join('; '))
  const HR_TABLES = [['employees', ['admin', 'hr']], ['employee_pay', ['admin', 'hr']], ['payroll_runs', ['admin', 'hr']], ['leave_requests', ['admin', 'hr']]]
  const mkExport = []
  for (const role of DEPTS) {
    const l = await login(role)
    if (!l.c) { rec(role, 'RKS', 'phase 1 sign in', false, l.missing ? 'credentials not set' : l.error); continue }
    const c = l.c
    await setActive(c, rks.id)
    const { data: me } = await c.auth.getUser()
    // HR and payroll tables: only Admin and HR read them
    for (const [t, allowed] of HR_TABLES) {
      const { data, error } = await c.from(t).select('*').limit(50)
      const seen = (data ?? []).length
      const should = allowed.includes(role)
      rec(role, 'RKS', `${t}: ${should ? 'can read' : 'sees nothing'}`, should ? !error && seen > 0 : !error && seen === 0, `saw ${seen} rows ${error?.message ?? ''}`)
    }
    // approvals: only your own requests (an Admin or Approver sees the queue)
    const { data: ap } = await c.from('approvals').select('id, requested_by_user')
    const foreign = (ap ?? []).filter((r) => r.requested_by_user !== me.user.id).length
    const { data: mem } = await c.from('memberships').select('is_approver').eq('user_id', me.user.id).eq('tenant_id', rks.id)
    const approver = !!mem?.[0]?.is_approver
    rec(role, 'RKS', approver ? 'approvals: an Approver sees the queue' : 'approvals: sees only their own requests', approver ? (ap ?? []).length > 0 : foreign === 0, `${foreign} rows of other people`)
    // the email outbox: only your own messages
    const { data: ob } = await c.from('notification_outbox').select('recipient_user')
    const others = (ob ?? []).filter((r) => r.recipient_user !== me.user.id).length
    rec(role, 'RKS', 'email outbox: sees only their own messages', others === 0, `${others} other people's messages`)
    // nothing company-owned of the other company shows in RKS
    for (const t of ['vendors', 'surveyors', 'cfs', 'empty_depots', 'portal_accounts']) {
      const { data } = await c.from(t).select('tenant_id').neq('tenant_id', rks.id).limit(5)
      rec(role, 'RKS', `${t}: no Kinetic rows in RKS`, (data ?? []).length === 0, `saw ${(data ?? []).length} other-company rows`)
    }
    // the audit trail is Admin only and the export log is Admin only
    const { data: al } = await c.from('audit_log').select('id').limit(1)
    rec(role, 'RKS', 'audit trail: cannot read', (al ?? []).length === 0, 'a department read the audit trail')
    const { data: el } = await c.from('export_log').select('id').limit(1)
    rec(role, 'RKS', 'export log: cannot read', (el ?? []).length === 0, 'a department read the export log')
    const ex = await c.rpc('log_export', { p_kind: 'csv', p_what: 'role test ' + role, p_rows: 1 })
    rec(role, 'RKS', 'an export is logged', !ex.error, ex.error?.message)
    const direct = await c.from('export_log').insert({ tenant_id: rks.id, user_id: me.user.id, kind: 'csv', what: 'forged' })
    rec(role, 'RKS', 'cannot write the export log directly', !!direct.error, 'a direct insert into the export log was accepted')
    const forgedAudit = await c.from('audit_log').insert({ tenant_id: rks.id, table_name: 'x', action: 'INSERT' })
    rec(role, 'RKS', 'cannot write the audit trail directly', !!forgedAudit.error, 'a direct insert into the audit trail was accepted')
    const accept = await c.rpc('data_use_needed', { p_version: 'v1' })
    rec(role, 'RKS', 'data-use check runs', !accept.error, accept.error?.message)
    mkExport.push(role)
  }
  // the Admin sees every export logged above, and cannot change or delete one
  const { data: logged } = await A.from('export_log').select('id, what').like('what', 'role test %')
  rec('admin', 'RKS', 'the export log shows every export made above', (logged ?? []).length >= mkExport.length, `${(logged ?? []).length} of ${mkExport.length}`)
  if (logged?.[0]) {
    await A.from('export_log').update({ what: 'changed' }).eq('id', logged[0].id)
    await A.from('export_log').delete().eq('id', logged[0].id)
    const { data: still } = await A.from('export_log').select('what').eq('id', logged[0].id)
    rec('admin', 'RKS', 'an Admin cannot edit or delete an export log row', still?.[0]?.what === logged[0].what, `row is now ${JSON.stringify(still)}`)
  }
  // audit rows are immutable even for an Admin, by direct request
  const { data: arow } = await A.from('audit_log').select('id, action').order('changed_at', { ascending: false }).limit(1)
  if (arow?.[0]) {
    const up = await A.from('audit_log').update({ action: 'TAMPERED' }).eq('id', arow[0].id)
    const del = await A.from('audit_log').delete().eq('id', arow[0].id)
    const { data: still } = await A.from('audit_log').select('action').eq('id', arow[0].id)
    rec('admin', 'RKS', 'an Admin cannot edit an audit row', still?.[0]?.action === arow[0].action && !!up.error, up.error?.message ?? 'update accepted')
    rec('admin', 'RKS', 'an Admin cannot delete an audit row', still?.length === 1 && !!del.error, del.error?.message ?? 'delete accepted')
  }
  // an audit row records who, what, new value, time and device (the latest row written by a signed-in person)
  const { data: lastAudit } = await A.from('audit_log').select('actor_id, action, table_name, changed_at, new_data').not('actor_id', 'is', null).not('new_data', 'is', null).order('changed_at', { ascending: false }).limit(1)
  rec('admin', 'RKS', 'an audit row has who, what, new value and time', !!lastAudit?.[0] && !!lastAudit[0].actor_id && !!lastAudit[0].action && !!lastAudit[0].changed_at && !!lastAudit[0].new_data, JSON.stringify(lastAudit?.[0] ?? null))
  // clean up the seeded rows
  await A.from('employee_pay').delete().eq('employee_id', eid)
  await A.from('employees').delete().eq('id', eid)
  await A.from('payroll_runs').delete().eq('id', eid)
  await A.from('leave_requests').delete().eq('id', eid)
}

// ── Spec v3 Phase 1 (migration 0179): margin and profit are refused by the SERVER to staff without Reports access ──
{
  const A = admin.c
  await setActive(A, rks.id)
  const { data: fx } = await A.from('ff_shipments').select('id').eq('is_test', true).limit(1)
  const sh = fx?.[0]
  if (!sh) {
    rec('admin', 'RKS', 'margin fixture (a test shipment in RKS)', false, 'no is_test shipment in RKS')
  } else {
    const seed = await A.from('ff_vendor_lines').insert({ tenant_id: rks.id, ff_shipment_id: sh.id, role: 'Carrier', buy_amount: 1 }).select('id').single()
    rec('admin', 'RKS', 'margin fixture: a vendor buy line was seeded', !seed.error, seed.error?.message)
    const seeIt = async (role) => { const l = await login(role); if (!l.c) return null; await setActive(l.c, rks.id); const { data } = await l.c.from('ff_vendor_lines').select('id, buy_amount').eq('ff_shipment_id', sh.id); return { c: l.c, n: (data ?? []).length } }
    for (const [role, should] of [['admin', true], ['finance', true], ['ops', true], ['management', true], ['sales', false], ['documentation', false], ['hr', false], ['mnr', false]]) {
      const r = await seeIt(role)
      if (!r) { rec(role, 'RKS', 'margin check sign in', false, 'could not sign in'); continue }
      rec(role, 'RKS', should ? 'can read vendor buy amounts' : 'cannot read vendor buy amounts (no margin from direct request)', should ? r.n > 0 : r.n === 0, `saw ${r.n} lines`)
    }
    // an Admin gives Sales the Reports tab: the buy amounts open; taken away again, they close
    const sl = await login('sales')
    const { data: su } = sl.c ? await sl.c.auth.getUser() : { data: null }
    const sp = su?.user ? { id: su.user.id } : null
    if (sp?.id) {
      await A.rpc('set_tab_grant', { p_user: sp.id, p_tab: 'reports', p_granted: true })
      const on = await seeIt('sales')
      rec('sales', 'RKS', 'with the Reports tab granted, buy amounts open', !!on && on.n > 0, `saw ${on?.n}`)
      await A.rpc('reset_tab_grants', { p_user: sp.id })
      const off = await seeIt('sales')
      rec('sales', 'RKS', 'with the grant removed, buy amounts close again', !!off && off.n === 0, `saw ${off?.n}`)
    } else rec('admin', 'RKS', 'margin check: could not find the sales test profile', false, 'no profile for TEST_SALES_EMAIL')
    if (seed.data?.id) await A.from('ff_vendor_lines').delete().eq('id', seed.data.id)
  }
}

// ── Spec v3 Phase 1 (migration 0180): the Reports tab answer comes from the server, and the data-use rule is enforced by the server ──
{
  const A = admin.c
  await setActive(A, rks.id)
  for (const [role, should] of [['admin', true], ['finance', false], ['management', true], ['documentation', false], ['sales', false], ['ops', false], ['hr', false]]) {
    const l = await login(role)
    if (!l.c) { rec(role, 'RKS', 'Reports tab check sign in', false, 'could not sign in'); continue }
    await setActive(l.c, rks.id)
    const r = await l.c.rpc('has_tab', { p_tab: 'reports' })
    rec(role, 'RKS', should ? 'the server says the Reports tab is on' : 'the server says the Reports tab is off (margin and profit exports refused)', !r.error && r.data === should, `has_tab(reports) = ${r.data} ${r.error?.message ?? ''}`)
  }
}

// ── Spec v3 Phase 2 (migrations 0181 and 0182): every RKS tab is enforced by the server; usernames, devices and sign-in codes ──
{
  const A = admin.c
  await setActive(A, rks.id)
  // B4 defaults: who reads Bookings (ff_shipments) and parties by direct request. Sales has no tabs; HR has only HR.
  const READ = [['admin', true], ['ops', true], ['finance', true], ['documentation', true], ['management', true], ['sales', false], ['hr', false]]
  for (const [role, should] of READ) {
    const l = await login(role)
    if (!l.c) { rec(role, 'RKS', 'tab check sign in', false, 'could not sign in'); continue }
    await setActive(l.c, rks.id)
    const s = await l.c.from('ff_shipments').select('id').limit(5)
    rec(role, 'RKS', should ? 'tab: can read bookings' : 'tab: no bookings without the Bookings tab (direct request)', !s.error && (should ? (s.data ?? []).length > 0 : (s.data ?? []).length === 0), `saw ${(s.data ?? []).length}`)
    const p = await l.c.from('parties').select('id').eq('tenant_id', rks.id).limit(5)
    rec(role, 'RKS', should ? 'tab: can read parties' : 'tab: no parties without a tab that needs them (direct request)', !p.error && (should ? (p.data ?? []).length > 0 : (p.data ?? []).length === 0), `saw ${(p.data ?? []).length}`)
  }
  // Master Data is written only with the Master tab: Ops (no Master tick) is refused by the server
  const ops = await login('ops')
  if (ops.c) {
    await setActive(ops.c, rks.id)
    const w = await ops.c.from('sea_ports').insert({ tenant_id: rks.id, name: 'ROLE TEST PORT' })
    rec('ops', 'RKS', 'tab: cannot write Master Data without the Master tab', !!w.error && denied(w.error), w.error?.message ?? 'a master write was accepted')
  }
  // an Admin ticks a tab for a person and it opens at once; un-ticking closes it (Sales, Bookings)
  const sl = await login('sales')
  const { data: su } = sl.c ? await sl.c.auth.getUser() : { data: null }
  if (su?.user) {
    await setActive(sl.c, rks.id)
    await A.rpc('set_tab_grant', { p_user: su.user.id, p_tab: 'freight', p_granted: true })
    const on = await sl.c.from('ff_shipments').select('id').limit(5)
    rec('sales', 'RKS', 'tab: a ticked Bookings tab opens bookings at once', !on.error && (on.data ?? []).length > 0, `saw ${(on.data ?? []).length}`)
    await A.rpc('reset_tab_grants', { p_user: su.user.id })
    const off = await sl.c.from('ff_shipments').select('id').limit(5)
    rec('sales', 'RKS', 'tab: removing the tick closes bookings again', !off.error && (off.data ?? []).length === 0, `saw ${(off.data ?? []).length}`)
  }
  // usernames: set by an Admin, unique, lower case; the sign-in screen looks up the email on the server
  const { data: au } = await A.auth.getUser()
  const uname = 'roletest.' + Date.now().toString(36)
  const set = await A.rpc('set_username', { p_user: au.user.id, p_username: uname.toUpperCase() })
  rec('admin', 'RKS', 'an Admin can set a username (stored lower case)', !set.error, set.error?.message)
  const anon = mk()
  const found = await anon.rpc('resolve_login', { p_identifier: uname })
  rec('anon', 'RKS', 'the server turns a username into its email', !found.error && typeof found.data === 'string' && found.data.includes('@'), `got ${JSON.stringify(found.data)} ${found.error?.message ?? ''}`)
  const bad = await A.rpc('set_username', { p_user: au.user.id, p_username: 'Bad Name!' })
  rec('admin', 'RKS', 'a badly formed username is refused', !!bad.error, 'a bad username was accepted')
  if (ops.c) {
    const { data: ou } = await ops.c.auth.getUser()
    const nonAdmin = await ops.c.rpc('set_username', { p_user: ou.user.id, p_username: 'not.allowed' })
    rec('ops', 'RKS', 'only an Admin can set a username', !!nonAdmin.error, 'a non-Admin set a username')
  }
  await A.rpc('set_username', { p_user: au.user.id, p_username: '' })
  // remembered devices: register, remembered, forgotten
  if (ops.c) {
    const key = 'roletest-' + Date.now()
    await ops.c.rpc('register_device', { p_key: key, p_label: 'role test', p_remember: true })
    const known = await ops.c.rpc('device_remembered', { p_key: key })
    rec('ops', 'RKS', 'a remembered device is known to the server', known.data === true, JSON.stringify(known.data))
    await ops.c.rpc('forget_device', { p_key: key })
    const gone = await ops.c.rpc('device_remembered', { p_key: key })
    rec('ops', 'RKS', 'Logout and forget deletes the device record', gone.data === false, JSON.stringify(gone.data))
    const direct = await ops.c.from('user_devices').insert({ user_id: (await ops.c.auth.getUser()).data.user.id, device_key: 'forged' })
    rec('ops', 'RKS', 'cannot write a device record directly', !!direct.error, 'a direct device insert was accepted')
  }
  // sign-in codes: off by default; nobody can read a code; five wrong tries lock it
  const on = await A.rpc('otp_enabled')
  rec('admin', 'RKS', 'the sign-in code (OTP) is OFF by default', on.data === false, JSON.stringify(on.data))
  const mn = await login('mnr')
  if (mn.c) {
    await setActive(mn.c, rks.id)
    const issued = await mn.c.rpc('issue_otp')
    rec('mnr', 'RKS', 'a code can be issued', !issued.error || /Wait a minute|Too many/.test(issued.error.message), issued.error?.message)
    const { data: ob } = await A.from('notification_outbox').select('id').eq('event_type', 'otp').limit(1)
    rec('admin', 'RKS', 'a sign-in code is never readable, not even by an Admin', (ob ?? []).length === 0, `${(ob ?? []).length} code rows visible`)
    let last = null
    for (let i = 0; i < 5; i++) last = await mn.c.rpc('verify_otp', { p_code: '000000', p_device: 'roletest-otp', p_label: null, p_remember: false })
    const sixth = await mn.c.rpc('verify_otp', { p_code: '000000', p_device: 'roletest-otp', p_label: null, p_remember: false })
    rec('mnr', 'RKS', 'five wrong codes lock it', !!sixth.error && /Too many|expired/.test(sixth.error.message), sixth.error?.message ?? JSON.stringify(sixth.data))
    void last
  }
}

// ── Spec v3 Phases 7 and 8 (migration 0196): documents, parties, agents, masters ──────────────────────────
{
  const A = admin.c
  await setActive(A, rks.id)
  const asRole = async (role) => { const l = await login(role); if (!l.c) { rec(role, 'RKS', 'sign in', false, l.missing ? 'credentials not set' : l.error); return null } await setActive(l.c, rks.id); return l.c }
  const ops = await asRole('ops'); const doc = await asRole('documentation'); const fin = await asRole('finance')
  const { data: fx } = await A.from('ff_shipments').select('id, ref, booking_type').eq('is_test', true).limit(1)
  const sh = fx?.[0]
  const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  if (!sh) rec('admin', 'RKS', 'phase 7 fixture (a test shipment in RKS)', false, 'no is_test shipment in RKS')
  else {
    const path = (slot) => `${rks.id}/${sh.id}/${slot}/${Date.now()}-p7.docx`
    // drafts
    if (doc) {
      const s = await doc.rpc('save_ff_doc_draft', { p_ff: sh.id, p_kind: 'JOB_ORDER', p_payload: { fields: [{ k: 'Customer', v: 'x', orig: 'x' }], containers: [], notes: '' } })
      rec('documentation', 'RKS', 'can save a document draft', !s.error, s.error?.message)
      const { data: dr } = await doc.from('ff_doc_drafts').select('id').eq('ff_shipment_id', sh.id).eq('slot', 'JOB_ORDER')
      rec('documentation', 'RKS', 'the saved draft can be read back', (dr ?? []).length === 1, `${(dr ?? []).length} drafts`)
      const d = await doc.rpc('discard_ff_doc_draft', { p_ff: sh.id, p_kind: 'JOB_ORDER' })
      rec('documentation', 'RKS', 'can discard a draft', !d.error, d.error?.message)
      const e = await doc.rpc('issue_ff_document', { p_ff: sh.id, p_kind: 'JOB_ORDER', p_expected: 'RKS/JO/x', p_revision: 0, p_payload: { fields: [] }, p_path: path('JOB_ORDER'), p_name: 'x.pdf', p_size: 1 })
      rec('documentation', 'RKS', 'a Job order with no details is refused', !!e.error && /no details/.test(e.error.message), e.error?.message ?? 'issued empty')
      const e2 = await doc.rpc('issue_ff_document', { p_ff: sh.id, p_kind: 'HBL_DRAFT', p_expected: 'RKS/HBLD/x', p_revision: 0, p_payload: { fields: [{ k: 'a', v: 'b' }] }, p_path: path('HBL_DRAFT'), p_name: 'x.pdf', p_size: 1 })
      rec('documentation', 'RKS', 'a stale number on the HBL draft is refused and takes no number', !!e2.error && /moved on/.test(e2.error.message), e2.error?.message ?? 'issued with a wrong number')
      const pv = await doc.rpc('ff_doc_number_preview', { p_kind: 'DO_REQUEST' })
      rec('documentation', 'RKS', 'the Delivery Order request has its own number series', typeof pv.data === 'string' && /^RKS\/DOR\/20\d\d-\d\d\/\d{4}$/.test(pv.data), String(pv.data ?? pv.error?.message))
    }
    if (ops) {
      const s = await ops.rpc('save_ff_doc_draft', { p_ff: sh.id, p_kind: 'JOB_ORDER', p_payload: {} })
      rec('ops', 'RKS', 'cannot save a document draft', !!s.error && /Only Documentation and Admin/.test(s.error.message), s.error?.message ?? 'ops saved a draft')
      const a = await ops.rpc('approve_ff_doc_file', { p_id: '00000000-0000-0000-0000-000000000000', p_approved: true })
      rec('ops', 'RKS', 'cannot approve a document', !!a.error && /Only Documentation and Admin/.test(a.error.message), a.error?.message ?? 'ops approved')
      const p = await ops.rpc('set_ff_doc_portal', { p_id: '00000000-0000-0000-0000-000000000000', p_visible: true })
      rec('ops', 'RKS', 'cannot change what the portal shows', !!p.error && /Only Documentation and Admin/.test(p.error.message), p.error?.message ?? 'ops changed it')
      // uploads: DOCX allowed, a wrong type and an oversize file refused, the name follows booking + type + version
      const up = await ops.storage.from('ff-doc-files').upload(path('SI'), Buffer.from('PK role test'), { contentType: DOCX, upsert: false })
      const r = up.error ? { error: { message: up.error.message } } : await ops.rpc('add_ff_doc_file', { p_ff: sh.id, p_slot: 'SI', p_path: path('SI'), p_name: 'si.docx', p_size: 12, p_type: DOCX })
      rec('ops', 'RKS', 'a DOCX can be uploaded', !r.error, r.error?.message)
      const big = await ops.rpc('add_ff_doc_file', { p_ff: sh.id, p_slot: 'SI', p_path: path('SI'), p_name: 'big.pdf', p_size: 16 * 1024 * 1024, p_type: 'application/pdf' })
      rec('ops', 'RKS', 'a file over 15 MB is refused by the server', !!big.error && /15 MB/.test(big.error.message), big.error?.message ?? 'accepted')
      const bad = await ops.rpc('add_ff_doc_file', { p_ff: sh.id, p_slot: 'SI', p_path: path('SI'), p_name: 'x.exe', p_size: 10, p_type: 'application/x-msdownload' })
      rec('ops', 'RKS', 'an unsupported file type is refused by the server', !!bad.error && /PDF, JPG, PNG, DOCX or XLSX/.test(bad.error.message), bad.error?.message ?? 'accepted')
      const { data: mine } = await A.from('ff_doc_files').select('id, file_name, slot, status').eq('ff_shipment_id', sh.id).eq('slot', 'SI').order('version', { ascending: false }).limit(1)
      const f = mine?.[0]
      if (f) {
        rec('ops', 'RKS', 'the stored name is booking no. + type + version', new RegExp(`^${sh.ref.replace(/[^A-Za-z0-9]+/g, '-')}_SI_v\\d+\\.docx$`).test(f.file_name), f.file_name)
        if (doc) {
          const ap = await doc.rpc('approve_ff_doc_file', { p_id: f.id, p_approved: true })
          rec('documentation', 'RKS', 'can approve an uploaded document', !ap.error, ap.error?.message)
          const po = await doc.rpc('set_ff_doc_portal', { p_id: f.id, p_visible: true })
          rec('documentation', 'RKS', 'can make a document visible to the portal', !po.error, po.error?.message)
        }
        await A.rpc('delete_ff_doc_file', { p_id: f.id, p_reason: 'role test cleanup' })
      }
      // an internal Job order is never visible to the portal
      const jo = await ops.storage.from('ff-doc-files').upload(path('JOB_ORDER'), Buffer.from('PK role test'), { contentType: DOCX, upsert: false })
      const jr = jo.error ? { error: jo.error } : await ops.rpc('add_ff_doc_file', { p_ff: sh.id, p_slot: 'JOB_ORDER', p_path: path('JOB_ORDER'), p_name: 'jo.docx', p_size: 12, p_type: DOCX })
      const { data: jf } = await A.from('ff_doc_files').select('id').eq('ff_shipment_id', sh.id).eq('slot', 'JOB_ORDER').eq('kind', 'upload').order('version', { ascending: false }).limit(1)
      if (!jr.error && jf?.[0]) {
        const pj = await A.rpc('set_ff_doc_portal', { p_id: jf[0].id, p_visible: true })
        rec('admin', 'RKS', 'a Job order can never be shown on the portal', !!pj.error && /internal/.test(pj.error.message), pj.error?.message ?? 'made visible')
        await A.rpc('delete_ff_doc_file', { p_id: jf[0].id, p_reason: 'role test cleanup' })
      }
    }
    const lg = await A.rpc('log_export', { p_kind: 'docx', p_what: 'role test', p_rows: null })
    rec('admin', 'RKS', 'a Word download is written to the export log', !lg.error, lg.error?.message)
  }

  // ── Parties: duplicates, merge, placeholders ──
  const { data: tp } = await A.from('parties').select('id, legal_name, display_name').eq('is_test', true).eq('tenant_id', rks.id).limit(1)
  const tparty = tp?.[0]
  if (tparty) {
    const dd = await A.rpc('party_duplicates', { p_name: tparty.legal_name || tparty.display_name, p_gstin: '' })
    rec('admin', 'RKS', 'the duplicate check finds a party with the same name', !dd.error && (dd.data ?? []).some((x) => x.id === tparty.id), dd.error?.message ?? 'not found')
    const same = await A.rpc('merge_parties', { p_keep: tparty.id, p_drop: tparty.id, p_reason: 'x' })
    rec('admin', 'RKS', 'a party cannot be merged into itself', !!same.error && /different/.test(same.error.message), same.error?.message ?? 'merged')
    const nr = await A.rpc('merge_parties', { p_keep: tparty.id, p_drop: '00000000-0000-0000-0000-000000000000', p_reason: '' })
    rec('admin', 'RKS', 'a merge needs a written reason', !!nr.error && /reason/.test(nr.error.message), nr.error?.message ?? 'merged')
  }
  const pm = await A.rpc('party_merge_proposals')
  rec('admin', 'RKS', 'the merge tool proposes pairs (and changes nothing)', !pm.error, pm.error?.message)
  for (const [role, c] of [['documentation', doc], ['ops', ops], ['finance', fin]]) {
    if (!c) continue
    const x = await c.rpc('party_merge_proposals')
    rec(role, 'RKS', 'cannot list merge proposals', !!x.error && /Only an Admin/.test(x.error.message), x.error?.message ?? 'listed')
    const m = await c.rpc('merge_parties', { p_keep: '00000000-0000-0000-0000-000000000000', p_drop: '00000000-0000-0000-0000-000000000001', p_reason: 'x' })
    rec(role, 'RKS', 'cannot merge parties', !!m.error && /Only an Admin/.test(m.error.message), m.error?.message ?? 'merged')
  }
  const ph = await A.from('parties').insert({ tenant_id: rks.id, code: 'ZZ-PH-' + Date.now(), legal_name: 'TO ORDER', display_name: 'TO ORDER', party_type: 'Local', roles: [], is_test: true })
  rec('admin', 'RKS', 'a placeholder such as TO ORDER cannot be made a party', !!ph.error && /not a party/.test(ph.error.message), ph.error?.message ?? 'created')
  if (!ph.error) await A.from('parties').delete().eq('tenant_id', rks.id).eq('legal_name', 'TO ORDER')

  // ── Agents: Active needs a country and a short code; agreed charges need a second Admin ──
  const stamp = Date.now().toString(36)
  const ag1 = await A.from('agents').insert({ tenant_id: rks.id, name: 'ZZTEST NOCODE ' + stamp, status: 'Active', review_status: 'Ready', is_test: true })
  rec('admin', 'RKS', 'an agent without country and short code cannot be made Active', !!ag1.error && /country and a short code/.test(ag1.error.message), ag1.error?.message ?? 'created Active')
  if (!ag1.error) await A.from('agents').delete().eq('tenant_id', rks.id).like('name', 'ZZTEST NOCODE%')
  const { data: ta } = await A.from('agents').select('id').eq('tenant_id', rks.id).eq('is_test', true).like('name', 'ZZTEST AGENT%').limit(1)
  const tagent = ta?.[0]
  if (tagent) {
    const row = { section: 'General', charge: 'Role test charge', size: 'Any', direction: 'Both', unit: 'Per container', currency: 'USD', rate: 1, valid_from: '2026-01-01' }
    if (doc) {
      const r = await doc.rpc('request_agent_charge_change', { p_agent: tagent.id, p_op: 'INSERT', p_charge: null, p_row: row, p_reason: 'role test' })
      rec('documentation', 'RKS', 'cannot ask to change agreed charges', !!r.error && /Only an Admin/.test(r.error.message), r.error?.message ?? 'asked')
      const w = await doc.from('agent_agreed_charges').insert({ tenant_id: rks.id, agent_id: tagent.id, charge: 'x', rate: 1, valid_from: '2026-01-01' })
      rec('documentation', 'RKS', 'cannot write agreed charges directly', !!w.error, 'documentation wrote a charge')
    }
    const bad = await A.rpc('request_agent_charge_change', { p_agent: tagent.id, p_op: 'INSERT', p_charge: null, p_row: { ...row, rate: -1 }, p_reason: 'role test' })
    rec('admin', 'RKS', 'a charge with a negative rate is refused', !!bad.error && /rate/i.test(bad.error.message), bad.error?.message ?? 'accepted')
    const nr = await A.rpc('request_agent_charge_change', { p_agent: tagent.id, p_op: 'INSERT', p_charge: null, p_row: row, p_reason: '' })
    rec('admin', 'RKS', 'a charge change needs a written reason', !!nr.error && /reason/i.test(nr.error.message), nr.error?.message ?? 'accepted')
    const ask = await A.rpc('request_agent_charge_change', { p_agent: tagent.id, p_op: 'INSERT', p_charge: null, p_row: row, p_reason: 'role test' })
    const waiting = !ask.error || /already waiting/.test(ask.error.message)
    rec('admin', 'RKS', 'an Admin can ask to add an agreed charge (it waits for a second Admin)', waiting, ask.error?.message)
    const { data: pend } = await A.from('approvals').select('id').eq('entity_type', 'agent_charges').eq('entity_id', tagent.id).eq('status', 'Pending').limit(1)
    if (pend?.[0]) {
      const self = await A.rpc('decide_agent_charge_change', { p_approval: pend[0].id, p_approve: true, p_reason: null })
      rec('admin', 'RKS', 'the Admin who asked cannot approve their own change', !!self.error && /second Admin/.test(self.error.message), self.error?.message ?? 'self-approved')
      const { data: cnt } = await A.from('agent_agreed_charges').select('id').eq('agent_id', tagent.id).eq('charge', 'Role test charge')
      rec('admin', 'RKS', 'the table does not change until a second Admin approves', (cnt ?? []).length === 0, `${(cnt ?? []).length} rows`)
      if (doc) {
        const d = await doc.rpc('decide_agent_charge_change', { p_approval: pend[0].id, p_approve: true, p_reason: null })
        rec('documentation', 'RKS', 'only an Admin can decide a charge change', !!d.error && /Only a second Admin/.test(d.error.message), d.error?.message ?? 'decided')
      }
    }
  }

  // ── Masters: Banks, Payment terms, Incoterms ──
  if (doc) {
    const dup = await doc.from('master_incoterms').insert({ tenant_id: rks.id, code: 'FOB', name: 'Free On Board again' })
    rec('documentation', 'RKS', 'a repeated Incoterm is refused before it can reach approval', !!dup.error && /already exists/.test(dup.error.message), dup.error?.message ?? 'accepted')
    const { data: rd } = await doc.from('master_banks').select('id')
    rec('documentation', 'RKS', 'can read the Banks master', Array.isArray(rd), 'not readable')
  }
  if (fin) {
    const x = await fin.from('master_payment_terms').insert({ tenant_id: rks.id, name: 'Net 30', days: 30 })
    rec('finance', 'RKS', 'cannot change a master without the Master tab', !!x.error, 'finance changed a master')
  }
  // ── Imported Inactive vendor records: Admin only, after reading the note ──
  if (doc) {
    const c = await doc.rpc('clear_vendor_review', { p_table: 'cfs', p_id: '00000000-0000-0000-0000-000000000000', p_read: true })
    rec('documentation', 'RKS', 'cannot clear an imported vendor record', !!c.error && /Only an Admin/.test(c.error.message), c.error?.message ?? 'cleared')
  }
  const nc = await A.rpc('clear_vendor_review', { p_table: 'cfs', p_id: '00000000-0000-0000-0000-000000000000', p_read: false })
  rec('admin', 'RKS', 'clearing a vendor record needs the reviewer note to be read first', !!nc.error && /read the reviewer note/.test(nc.error.message), nc.error?.message ?? 'cleared')

  // ── Phase 9: the SOA is Admin only, in the API and in the files ──
  const nonAdmins = [['operations', ops], ['documentation', doc], ['finance', fin]].filter(([, c]) => c)
  const fakeId = '00000000-0000-0000-0000-000000000000'
  for (const [label, c] of nonAdmins) {
    for (const t of ['soa_months', 'soa_lines', 'soa_dd', 'soa_uploads', 'soa_reopens']) {
      const r = await c.from(t).select('id').limit(1)
      rec(label, 'RKS', `cannot read ${t}`, !r.error && (r.data ?? []).length === 0, `${(r.data ?? []).length} rows`)
    }
    const w = await c.from('soa_months').insert({ tenant_id: rks.id, agent_id: fakeId, month: '2026-01-01' })
    rec(label, 'RKS', 'cannot write an SOA month directly', !!w.error, 'wrote a month')
    for (const [fn, args] of [['soa_open', { p_agent: fakeId, p_month: '2026-01-01' }], ['soa_exists', { p_agent: fakeId, p_month: '2026-01-01' }], ['soa_add_line', { p: { month_id: fakeId } }], ['soa_finalise', { p_month: fakeId }],
      ['soa_complete', { p_month: fakeId }], ['soa_reopen', { p_month: fakeId, p_reason: 'x' }], ['soa_attach_receipt', { p_month: fakeId, p_path: 'x', p_name: 'x' }], ['soa_accept_line', { p_line: fakeId, p_reason: 'x' }],
      ['soa_set_overhead', { p_line: fakeId, p_reason: 'x' }], ['soa_recheck', { p_month: fakeId }], ['soa_set_dd_slabs', { p_id: fakeId, p_slabs: [], p_commission: 0 }], ['soa_duplicates', { p_month: fakeId }]]) {
      const r = await c.rpc(fn, args)
      rec(label, 'RKS', `cannot call ${fn}`, !!r.error && /Admins only/i.test(r.error.message), r.error?.message ?? 'called')
    }
    const d = await c.rpc('decide_soa_reopen', { p_approval: fakeId, p_approve: true, p_reason: null })
    rec(label, 'RKS', 'cannot decide an SOA reopen', !!d.error, 'decided')
  }
  // files: an SOA file written by the Admin is neither readable nor writable by anyone else
  const probe = `${rks.id}/soa/role-test/probe-${Date.now()}.pdf`
  const up = await A.storage.from('ff-doc-files').upload(probe, new Blob(['%PDF-1.4 role test'], { type: 'application/pdf' }), { contentType: 'application/pdf' })
  rec('admin', 'RKS', 'can upload an SOA file', !up.error, up.error?.message)
  if (!up.error) {
    const rd = await A.storage.from('ff-doc-files').createSignedUrl(probe, 60)
    rec('admin', 'RKS', 'can open an SOA file', !rd.error, rd.error?.message)
    for (const [label, c] of nonAdmins) {
      const r = await c.storage.from('ff-doc-files').createSignedUrl(probe, 60)
      rec(label, 'RKS', 'cannot open an SOA file', !!r.error, 'opened the file')
      const dl = await c.storage.from('ff-doc-files').download(probe)
      rec(label, 'RKS', 'cannot download an SOA file', !!dl.error, 'downloaded')
      const w2 = await c.storage.from('ff-doc-files').upload(`${rks.id}/soa/role-test/nope-${Date.now()}.pdf`, new Blob(['%PDF-1.4 x'], { type: 'application/pdf' }), { contentType: 'application/pdf' })
      rec(label, 'RKS', 'cannot upload into the SOA folder', !!w2.error, 'uploaded')
    }
    await A.storage.from('ff-doc-files').remove([probe])
  }
  // rules on a Draft month: container number, checks before Finalise, receipt before Complete
  if (tagent) {
    const { data: mid } = await A.rpc('soa_open', { p_agent: tagent.id, p_month: '2026-03-01' })
    const base = { month_id: mid, section: 'A', kind: 'expense', charge: 'ZZ Role test charge', qty: 1, billed_usd: 10, extra: {} }
    const e1 = await A.rpc('soa_add_line', { p: { ...base, container_no: 'ABCD123' } })
    rec('admin', 'RKS', 'an SOA line with a malformed container number is refused', !!e1.error && /four letters/.test(e1.error.message), e1.error?.message ?? 'accepted')
    const e2 = await A.rpc('soa_add_line', { p: { ...base, container_no: 'CSQU3054380' } })
    rec('admin', 'RKS', 'an SOA line with a wrong container check digit is refused', !!e2.error && /check digit/.test(e2.error.message), e2.error?.message ?? 'accepted')
    const ok1 = await A.rpc('soa_add_line', { p: { ...base, container_no: 'CSQU3054383' } })
    rec('admin', 'RKS', 'a valid container number is accepted', !ok1.error, ok1.error?.message)
    const { data: ln } = await A.from('soa_lines').select('id, status').eq('month_id', mid)
    rec('admin', 'RKS', 'a charge with no agreed rate reads NO RATE or Not matched', (ln ?? []).every((l) => ['No agreed rate', 'Not matched'].includes(l.status)), JSON.stringify((ln ?? []).map((l) => l.status)))
    const f = await A.rpc('soa_finalise', { p_month: mid })
    rec('admin', 'RKS', 'Finalise is refused while a line is unmatched or has no rate', !!f.error && /not matched|NO RATE|previous balance/i.test(f.error.message), f.error?.message ?? 'finalised')
    const cpl = await A.rpc('soa_complete', { p_month: mid })
    rec('admin', 'RKS', 'a Draft SOA cannot be completed', !!cpl.error && /Finalised/.test(cpl.error.message), cpl.error?.message ?? 'completed')
    const rc = await A.rpc('soa_attach_receipt', { p_month: mid, p_path: `${rks.id}/soa/x/y.pdf`, p_name: 'y.pdf' })
    rec('admin', 'RKS', 'a receipt is attached only to a Finalised SOA', !!rc.error && /Finalised/.test(rc.error.message), rc.error?.message ?? 'attached')
    const ro = await A.rpc('soa_reopen', { p_month: mid, p_reason: 'role test' })
    rec('admin', 'RKS', 'a Draft SOA cannot be reopened', !!ro.error && /Finalised or Completed/.test(ro.error.message), ro.error?.message ?? 'reopened')
    const nr2 = await A.rpc('soa_accept_line', { p_line: ln?.[0]?.id ?? fakeId, p_reason: '' })
    rec('admin', 'RKS', 'accepting a difference needs a reason', !!nr2.error && /reason/i.test(nr2.error.message), nr2.error?.message ?? 'accepted')
    const ov = await A.rpc('soa_set_overhead', { p_line: ln?.[0]?.id ?? fakeId, p_reason: '' })
    rec('admin', 'RKS', 'marking Overhead needs a reason', !!ov.error && /reason/i.test(ov.error.message), ov.error?.message ?? 'marked')
    for (const l of ln ?? []) await A.rpc('soa_delete_line', { p_line: l.id })
    // a Completed SOA needs a second Admin to reopen
    const { data: done } = await A.from('soa_months').select('id').eq('agent_id', tagent.id).eq('status', 'Completed').limit(1)
    const { data: others } = await A.rpc('soa_other_admins')
    if (done?.[0] && (others ?? 0) > 0) {
      const r1 = await A.rpc('soa_reopen', { p_month: done[0].id, p_reason: 'role test' })
      rec('admin', 'RKS', 'reopening a Completed SOA goes to a second Admin and does not reopen it', r1.data === 'approval' || /already waiting/.test(r1.error?.message ?? ''), r1.error?.message ?? String(r1.data))
      const { data: still } = await A.from('soa_months').select('status').eq('id', done[0].id).single()
      rec('admin', 'RKS', 'the Completed SOA stays Completed until a second Admin approves', still?.status === 'Completed', still?.status)
      const { data: pa } = await A.from('approvals').select('id').eq('entity_type', 'soa_reopen').eq('entity_id', done[0].id).eq('status', 'Pending').limit(1)
      if (pa?.[0]) {
        const self = await A.rpc('decide_soa_reopen', { p_approval: pa[0].id, p_approve: true, p_reason: null })
        rec('admin', 'RKS', 'the Admin who asked cannot approve their own SOA reopen', !!self.error && /second Admin/.test(self.error.message), self.error?.message ?? 'self-approved')
      }
    }
  }
  // ── Phase 10: give-backs, carry-forward, agents to settle, year-end statement: Admin only, in the API and in the rules ──
  for (const [label, c] of nonAdmins) {
    for (const t of ['soa_giveback', 'soa_giveback_notes', 'agent_year_statement', 'soa_nothing_to_settle', 'soa_settle_email_queue']) {
      const r = await c.from(t).select('id').limit(1)
      rec(label, 'RKS', `cannot read ${t}`, !r.error && (r.data ?? []).length === 0, `${(r.data ?? []).length} rows`)
    }
    const w = await c.from('soa_giveback').insert({ tenant_id: rks.id, soa_id: fakeId, agent_id: fakeId, owed_amount: 1 })
    rec(label, 'RKS', 'cannot write a give-back directly', !!w.error, 'wrote a give-back')
    for (const [fn, args] of [['soa_gb_save', { p: { month_id: fakeId } }], ['soa_gb_preview', { p_month: fakeId, p_rows: [] }], ['soa_gb_delete', { p_id: fakeId }], ['soa_gb_import', { p_month: fakeId, p_rows: [], p_file_name: 'x' }],
      ['soa_gb_set_dispute', { p_id: fakeId, p_status: 'Disputed', p_note: 'x' }], ['soa_mark_prior', { p_line: fakeId, p_original: '2026-01-01' }], ['soa_carry_list', { p_month: fakeId }], ['soa_no_carry', { p_month: fakeId, p_reason: 'x' }],
      ['soa_agents_to_settle', {}], ['soa_mark_nothing', { p_agent: fakeId, p_month: '2026-01-01', p_reason: 'x' }], ['soa_year_statement_data', { p_agent: fakeId, p_fy: '2026-27' }],
      ['soa_year_stmt_record', { p_agent: fakeId, p_fy: '2026-27', p_path: 'x' }], ['soa_year_stmt_sign', { p_id: fakeId, p_path: 'x' }]]) {
      const r = await c.rpc(fn, args)
      rec(label, 'RKS', `cannot call ${fn}`, !!r.error && /Admins only/i.test(r.error.message), r.error?.message ?? 'called')
    }
    const d = await c.rpc('decide_soa_no_carry', { p_approval: fakeId, p_approve: true, p_reason: null })
    rec(label, 'RKS', 'cannot decide a do-not-carry request', !!d.error, 'decided')
  }
  const mailJob = await A.rpc('soa_settle_email_run', { p_today: '2026-12-07' })
  rec('admin', 'RKS', 'the email job cannot be called from the browser, even by an Admin', !!mailJob.error, 'ran the job')
  const { data: mailSetting } = await A.from('security_settings').select('value').eq('key', 'soa_settle_emails').maybeSingle()
  rec('admin', 'RKS', 'the Agents-to-settle emails setting exists and is OFF', mailSetting?.value === false, JSON.stringify(mailSetting))
  const { data: settleRows, error: settleErr } = await A.rpc('soa_agents_to_settle')
  rec('admin', 'RKS', 'Admin can list Agents to settle', !settleErr && Array.isArray(settleRows), settleErr?.message)
  if (tagent) {
    const nr = await A.rpc('soa_mark_nothing', { p_agent: tagent.id, p_month: '2026-10-01', p_reason: '' })
    rec('admin', 'RKS', 'Nothing to settle needs a reason', !!nr.error && /reason/i.test(nr.error.message), nr.error?.message ?? 'accepted')
    const nr2 = await A.rpc('soa_mark_nothing', { p_agent: tagent.id, p_month: '2026-10-01', p_reason: 'role test: no activity' })
    const { data: after } = await A.rpc('soa_agents_to_settle')
    rec('admin', 'RKS', 'a month marked Nothing to settle leaves the list', !nr2.error && !(after ?? []).some((r) => r.agent_id === tagent.id && r.month === '2026-10-01'), nr2.error?.message)
    const { data: yr, error: yerr } = await A.rpc('soa_year_statement_data', { p_agent: tagent.id, p_fy: '2026-27' })
    rec('admin', 'RKS', 'year-end data has 12 months, April to March', !yerr && (yr ?? []).length === 12 && (yr ?? [])[0].month === '2026-04-01', yerr?.message ?? String((yr ?? []).length))
    const bad = await A.rpc('soa_year_statement_data', { p_agent: tagent.id, p_fy: '2026' })
    const { data: anyDone } = await A.from('soa_months').select('agent_id, month').eq('status', 'Completed').limit(1)
    if (anyDone?.[0]) { const m0 = Number(anyDone[0].month.slice(5, 7)); const y0 = Number(anyDone[0].month.slice(0, 4)); const fy0 = `${m0 >= 4 ? y0 : y0 - 1}-${String(((m0 >= 4 ? y0 : y0 - 1) + 1) % 100).padStart(2, '0')}`
      const yd = await A.rpc('soa_year_statement_data', { p_agent: anyDone[0].agent_id, p_fy: fy0 })
      rec('admin', 'RKS', 'year-end data works for an agent with a Completed month', !yd.error && (yd.data ?? []).some((r) => r.status === 'Completed' && r.net_payable !== null), yd.error?.message) }
    rec('admin', 'RKS', 'a bad financial year is refused', !!bad.error, 'accepted')

    // give-back rules on a Draft month (G2, G9, G10, G12)
    const { data: jan } = await A.rpc('soa_open', { p_agent: tagent.id, p_month: '2026-01-01' })
    const { data: janRow } = await A.from('soa_months').select('status, opening_balance').eq('id', jan).single()
    if (janRow && ['Draft', 'Reopened'].includes(janRow.status)) {
      for (const g of (await A.from('soa_giveback').select('id').eq('soa_id', jan)).data ?? []) await A.rpc('soa_gb_delete', { p_id: g.id })
      const rd = { month_id: jan, type: 'Rate difference', booking_ref: 'RKSF9999999999', container_no: 'CSQU3054383', containers: 4, agent_rate: 920, line_billed: 950 }
      const pv = await A.rpc('soa_gb_preview', { p_month: jan, p_rows: [rd, { ...rd, line_billed: 920 }, { ...rd, container_no: 'ABCD123' }, { type: 'Other', booking_ref: 'RKSF9999999999', owed: 5 }, { type: 'Detention', container_no: 'CSQU3054383', days: 5, rate_per_day: 20 }] })
      const r = pv.data ?? []
      rec('admin', 'RKS', 'G7: agent rate 920, line billed 950, 4 containers shows Owed 120 and NOT MATCHED for an unknown booking', r[0]?.owed === 120 && r[0]?.chip === 'NOT MATCHED', JSON.stringify(r[0]))
      rec('admin', 'RKS', 'G2: line billed equal to the agent rate is SKIPPED (no row)', r[1]?.chip === 'SKIPPED', JSON.stringify(r[1]))
      rec('admin', 'RKS', 'G10: a bad container number is an ERROR', r[2]?.chip === 'ERROR', JSON.stringify(r[2]))
      rec('admin', 'RKS', 'G10: an Other row without a reason is an ERROR', r[3]?.chip === 'ERROR' && /reason/i.test(r[3]?.reason ?? ''), JSON.stringify(r[3]))
      rec('admin', 'RKS', 'G10: Detention 5 days at 20 shows Owed 100', r[4]?.owed === 100, JSON.stringify(r[4]))
      const noSave = await A.rpc('soa_gb_save', { p: { ...rd, line_billed: 920 } })
      rec('admin', 'RKS', 'a row with no difference is not saved', !!noSave.error, 'saved')
      const s1 = await A.rpc('soa_gb_save', { p: rd })
      const s2 = await A.rpc('soa_gb_save', { p: { month_id: jan, type: 'Detention', booking_ref: 'RKSF9999999999', container_no: 'CSQU3054383', days: 5, rate_per_day: 20 } })
      rec('admin', 'RKS', 'rate difference and detention rows are saved', !s1.error && !s2.error, s1.error?.message ?? s2.error?.message)
      const dup = await A.rpc('soa_gb_save', { p: { ...rd, container_no: 'CSQU3054383' } })
      rec('admin', 'RKS', 'the same container twice with the same type is refused', !!dup.error, 'saved twice')
      const dis = await A.rpc('soa_gb_set_dispute', { p_id: s2.data, p_status: 'Disputed', p_note: '' })
      rec('admin', 'RKS', 'a Disputed row needs a note', !!dis.error, 'accepted')
      const dis2 = await A.rpc('soa_gb_set_dispute', { p_id: s2.data, p_status: 'Disputed', p_note: 'agent says 3 days' })
      const { data: hist } = await A.from('soa_giveback_notes').select('status').eq('giveback_id', s2.data)
      rec('admin', 'RKS', 'G12: Disputed keeps a history entry', !dis2.error && (hist ?? []).length >= 1, dis2.error?.message)
      const op = await A.rpc('soa_set_opening', { p_month: jan, p_amount: 0 })
      const f0 = await A.rpc('soa_finalise', { p_month: jan })
      rec('admin', 'RKS', 'G12: Finalise with a Disputed row is refused without the tick', !!f0.error && /Disputed/.test(f0.error.message), f0.error?.message ?? 'finalised')
      const f1 = await A.rpc('soa_finalise', { p_month: jan, p_with_disputed: true })
      rec('admin', 'RKS', 'G4/G12: net payable deducts the Agreed give-back (120) and not the Disputed one', !op.error && !f1.error && Number(f1.data) === -120, f1.error?.message ?? String(f1.data))
      const lock = await A.rpc('soa_gb_save', { p: { ...rd, container_no: 'TCNU1234563' } })
      rec('admin', 'RKS', 'G5: after Finalise the give-backs are read-only', !!lock.error && /Finalised/.test(lock.error.message), lock.error?.message ?? 'saved')
      // G14 carry-forward: opening February brings January (unsettled) forward and carries the Disputed row
      const { data: feb } = await A.rpc('soa_open', { p_agent: tagent.id, p_month: '2026-02-01' })
      const { data: febRow } = await A.from('soa_months').select('status').eq('id', feb).single()
      if (['Draft', 'Reopened'].includes(febRow?.status)) {
        const { data: cl } = await A.rpc('soa_carry_list', { p_month: feb })
        rec('admin', 'RKS', 'G14: a Finalised SOA without a receipt is Brought forward into the next month', (cl ?? []).some((x) => x.soa_id === jan && Number(x.amount) === -120), JSON.stringify(cl))
        const { data: carried } = await A.from('soa_giveback').select('dispute_status, owed_amount').eq('soa_id', feb)
        rec('admin', 'RKS', 'G12: the Disputed row appears in next month as Disputed', (carried ?? []).some((x) => x.dispute_status === 'Disputed' && Number(x.owed_amount) === 100), JSON.stringify(carried))
        await A.rpc('soa_attach_receipt', { p_month: jan, p_path: `${rks.id}/soa/role-test/jan.pdf`, p_name: 'jan.pdf' })
        const cj = await A.rpc('soa_complete', { p_month: jan })
        rec('admin', 'RKS', 'G14: a carried SOA cannot be Completed on its own', !!cj.error && /carried forward/.test(cj.error.message), cj.error?.message ?? 'completed')
        const nc0 = await A.rpc('soa_no_carry', { p_month: jan, p_reason: '' })
        rec('admin', 'RKS', 'G14: Do not carry forward needs a reason', !!nc0.error, 'accepted')
        const ff = await A.rpc('soa_finalise', { p_month: feb, p_with_disputed: true })
        rec('admin', 'RKS', 'G14: next month net payable includes the Brought forward line', !ff.error && Number(ff.data) === -120, ff.error?.message ?? String(ff.data))
        await A.rpc('soa_reopen', { p_month: feb, p_reason: 'role test cleanup' })
      }
      // cleanup: reopen January and clear its rows so the test can run again
      await A.rpc('soa_reopen', { p_month: jan, p_reason: 'role test cleanup' })
      for (const g of (await A.from('soa_giveback').select('id').in('soa_id', [jan, ...(feb ? [feb] : [])])).data ?? []) await A.rpc('soa_gb_delete', { p_id: g.id })
    } else {
      rec('admin', 'RKS', 'January 2026 test SOA is not editable, give-back rules not exercised', true, `NOTE status ${janRow?.status}`)
    }
  }

  // ── Phase 11: approvals, Bin, period close, alerts, email jobs. Test data only; a real period is never closed (2019 and 2020 months have no data) ──
  for (const [label, c] of nonAdmins) {
    const bl = await c.rpc('bin_list')
    rec(label, 'RKS', 'the Bin shows nothing to a non-Admin', !bl.error && (bl.data ?? []).length === 0, `${(bl.data ?? []).length} rows`)
    for (const [fn, args] of [['bin_restore', { p_kind: 'booking', p_id: fakeId }], ['bin_purge', { p_kind: 'booking', p_id: fakeId, p_reason: 'x' }], ['close_period', { p_kind: 'month', p_start: '2020-01-01' }], ['reopen_period', { p_id: fakeId, p_reason: 'x' }], ['log_monthly_export', { p_month: '2020-01-01', p_path: 'x', p_rows: 0 }]]) {
      const r = await c.rpc(fn, args)
      rec(label, 'RKS', `cannot call ${fn}`, !!r.error, 'called')
    }
    for (const t of ['period_closes', 'email_queue', 'monthly_exports']) {
      if (t === 'period_closes' && label === 'finance') continue // Finance may read which periods are closed
      const r = await c.from(t).select('id').limit(1)
      rec(label, 'RKS', `cannot read ${t}`, !r.error && (r.data ?? []).length === 0, 'read rows')
    }
    const h = await c.rpc('record_history', { p_table: 'ff_shipments', p_record: fakeId })
    rec(label, 'RKS', 'History is empty for a non-Admin', !h.error && (h.data ?? []).length === 0, 'rows')
    const al = await c.rpc('rks_alerts')
    rec(label, 'RKS', 'can read their own alerts', !al.error && Array.isArray(al.data), al.error?.message)
  }
  for (const fn of ['digest_email_run', 'overdue_reminder_run']) {
    const r = await A.rpc(fn)
    rec('admin', 'RKS', `${fn} cannot be called from the browser, even by an Admin`, !!r.error, 'ran')
  }
  for (const k of ['alert_emails', 'overdue_emails', 'monthly_export_email']) {
    const { data: sv } = await A.from('security_settings').select('value').eq('key', k).maybeSingle()
    rec('admin', 'RKS', `email switch ${k} exists and is OFF`, sv?.value === false, JSON.stringify(sv))
  }
  const { data: matrix, error: mxe } = await A.rpc('approval_matrix')
  rec('admin', 'RKS', 'the approval matrix lists the types, with second-Admin ones marked', !mxe && (matrix ?? []).length >= 14 && (matrix ?? []).filter((m) => m.second_admin).length === 4, mxe?.message ?? String((matrix ?? []).length))
  const { data: al2, error: ale } = await A.rpc('rks_alerts')
  rec('admin', 'RKS', 'Admin can read alerts', !ale && Array.isArray(al2), ale?.message)
  const lock = await A.rpc('set_notification_pref', { p_type: 'invoice_unpaid', p_enabled: false, p_email: false })
  rec('admin', 'RKS', 'an Admin cannot switch off the unpaid-invoice alert', !!lock.error, 'switched off')
  // approval rules by direct request: a request is raised by the Admin, then decided as the same person
  const { data: tb } = await A.from('ff_shipments').select('ref').eq('is_test', true).is('deleted_at', null).limit(1)
  const tref = tb?.[0]?.ref ?? 'RKSF2627000001'
  const mk = await A.rpc('request_detention_waiver_release', { p_ref: tref, p_reason: 'role test' })
  rec('admin', 'RKS', 'early release of a detention waiver can be requested', !mk.error, mk.error?.message)
  const { data: apr } = await A.from('approvals').select('id').eq('entity_type', 'detention_waiver_early').eq('entity_ref', tref).eq('status', 'Pending').limit(1)
  if (apr?.[0]) {
    const own = await A.from('approvals').update({ status: 'Approved' }).eq('id', apr[0].id).select('id')
    const { data: still } = await A.from('approvals').select('status').eq('id', apr[0].id).single()
    rec('admin', 'RKS', 'nobody approves their own request (direct update)', still?.status === 'Pending', `${own.error?.message ?? 'no error'} / ${still?.status}`)
    const noReason = await A.from('approvals').update({ status: 'Rejected' }).eq('id', apr[0].id).select('id')
    const { data: still2 } = await A.from('approvals').select('status').eq('id', apr[0].id).single()
    rec('admin', 'RKS', 'a rejection needs a reason (direct update)', still2?.status === 'Pending', `${noReason.error?.message ?? 'no error'} / ${still2?.status}`)
    const withReason = await A.from('approvals').update({ status: 'Rejected', reject_reason: 'role test cleanup' }).eq('id', apr[0].id).select('id')
    rec('admin', 'RKS', 'a rejection with a reason is accepted', !withReason.error && (withReason.data ?? []).length === 1, withReason.error?.message)
  }
  // period close on months that hold no data
  const cm = await A.rpc('close_period', { p_kind: 'month', p_start: '2020-01-15' })
  rec('admin', 'RKS', 'an Admin can close a past month', !cm.error, cm.error?.message)
  const again = await A.rpc('close_period', { p_kind: 'month', p_start: '2020-01-01' })
  rec('admin', 'RKS', 'closing a closed month is refused', !!again.error, 'closed twice')
  const cur = await A.rpc('close_period', { p_kind: 'month', p_start: new Date().toISOString().slice(0, 10) })
  rec('admin', 'RKS', 'the current month cannot be closed', !!cur.error, 'closed')
  const yr = await A.rpc('close_period', { p_kind: 'year', p_start: '2019-04-01' })
  rec('admin', 'RKS', 'a year cannot be closed before every month is', !!yr.error && /every month/i.test(yr.error.message), yr.error?.message ?? 'closed')
  const { data: isClosed } = await A.rpc('period_is_closed', { p_tenant: rks.id, p_date: '2020-01-20' })
  rec('admin', 'RKS', 'a date inside a closed month reads as closed', isClosed === true, String(isClosed))
  const inv = await A.from('invoices').insert({ tenant_id: rks.id, invoice_date: '2020-01-20', doc_kind: 'Proforma', party_name: 'ZZTEST', currency: 'USD', is_test: true }).select('id')
  rec('admin', 'RKS', 'a closed month rejects a new invoice dated inside it', !!inv.error && /closed period/i.test(inv.error.message), inv.error?.message ?? 'inserted')
  if (!inv.error && inv.data?.[0]) await A.from('invoices').delete().eq('id', inv.data[0].id)
  const { data: pc } = await A.from('period_closes').select('id').eq('kind', 'month').eq('period_start', '2020-01-01').maybeSingle()
  if (pc) {
    const nr = await A.rpc('reopen_period', { p_id: pc.id, p_reason: '' })
    rec('admin', 'RKS', 'reopening needs a reason', !!nr.error, 'reopened')
    const ok = await A.rpc('reopen_period', { p_id: pc.id, p_reason: 'role test cleanup' })
    rec('admin', 'RKS', 'an Admin can reopen with a reason', !ok.error, ok.error?.message)
    const { data: au } = await A.from('audit_log').select('id').eq('action', 'PERIOD_REOPENED').eq('record_id', pc.id).limit(1)
    rec('admin', 'RKS', 'the reopen is in the audit trail', (au ?? []).length === 1, String((au ?? []).length))
    const { data: isClosed2 } = await A.rpc('period_is_closed', { p_tenant: rks.id, p_date: '2020-01-20' })
    rec('admin', 'RKS', 'after reopening the month is open again', isClosed2 === false, String(isClosed2))
  }
  const pg = await A.rpc('bin_purge', { p_kind: 'booking', p_id: fakeId, p_reason: '' })
  rec('admin', 'RKS', 'permanent removal needs a reason', !!pg.error && /reason/i.test(pg.error.message), pg.error?.message)
  const hist = await A.rpc('record_history', { p_table: 'approvals', p_record: apr?.[0]?.id ?? fakeId })
  rec('admin', 'RKS', 'Admin can read History', !hist.error, hist.error?.message)
  // ── Phase 12a: receipts and ageing, free-day tracker, quotations. Test invoice and test quotes only; a real invoice never takes a receipt ──
  for (const [label, c] of nonAdmins) {
    if (label !== 'finance') {
      const rr = await c.rpc('record_receipt', { p_invoice: fakeId, p_on: '2026-12-01', p_amount: 1, p_mode: 'Cash', p_reference: null, p_tds: 0, p_tds_cert: null, p_proof_path: null, p_proof_name: null, p_note: null })
      rec(label, 'RKS', 'cannot record a receipt', !!rr.error, 'recorded')
      const ag = await c.rpc('receivables_ageing', { p_include_test: true })
      rec(label, 'RKS', 'the ageing list is empty', !ag.error && (ag.data ?? []).length === 0, `${(ag.data ?? []).length} rows`)
      const ib = await c.rpc('invoice_balances', { p_ids: [fakeId] })
      rec(label, 'RKS', 'cannot read invoice balances', !ib.error && (ib.data ?? []).length === 0, 'rows')
      const rd = await c.from('invoice_receipts').select('id').limit(1)
      rec(label, 'RKS', 'cannot read receipts', !rd.error && (rd.data ?? []).length === 0, 'read rows')
    }
    const vr = await c.rpc('void_receipt', { p_id: fakeId, p_reason: 'x' })
    rec(label, 'RKS', 'cannot void a receipt', !!vr.error, 'voided')
    const sl = await c.from('line_detention_slabs').insert({ tenant_id: rks.id, line_name: 'ZZTEST LINE', from_day: 1, rate: 1 })
    rec(label, 'RKS', 'cannot change detention slab rates', !!sl.error, 'inserted')
    const dr = await c.from('invoice_receipts').insert({ tenant_id: rks.id, invoice_id: fakeId, received_on: '2026-12-01', amount: 1, currency: 'USD', mode: 'Cash' })
    rec(label, 'RKS', 'cannot write a receipt row directly', !!dr.error, 'inserted')
  }
  for (const fn of ['_invoice_settled', '_invoice_balance']) {
    const r = await A.rpc(fn, { p_inv: fakeId })
    rec('admin', 'RKS', `${fn} is not callable from the browser`, !!r.error, 'called')
  }
  const dd = await A.rpc('_detention_rows', { p_tenant: rks.id, p_test: true })
  rec('admin', 'RKS', '_detention_rows is not callable from the browser', !!dd.error, 'called')

  // the tracker: sorted by risk, readable by Operations and Admin
  const trk = await A.rpc('rks_detention_tracker', { p_include_test: true })
  rec('admin', 'RKS', 'the detention tracker answers', !trk.error && Array.isArray(trk.data), trk.error?.message)
  const ranks = (trk.data ?? []).map((r) => r.risk_rank)
  rec('admin', 'RKS', 'the tracker is sorted by risk', ranks.every((v, i) => i === 0 || ranks[i - 1] <= v), ranks.join(','))
  rec('admin', 'RKS', 'every tracker row counts days left as free days less days used', (trk.data ?? []).every((r) => r.days_used === null || r.free_days === null || r.days_left === r.free_days - r.days_used), 'mismatch')
  if (ops) { const ot = await ops.rpc('rks_detention_tracker', { p_include_test: true }); rec('operations', 'RKS', 'can read the detention tracker', !ot.error && Array.isArray(ot.data), ot.error?.message) }
  const slab = await A.from('line_detention_slabs').insert({ tenant_id: rks.id, line_name: 'ZZTEST LINE', from_day: 1, to_day: 3, rate: 10 }).select('id').single()
  rec('admin', 'RKS', 'an Admin can add a slab rate', !slab.error, slab.error?.message)
  if (slab.data) await A.from('line_detention_slabs').delete().eq('id', slab.data.id)

  // receipts on a TEST tax invoice
  // its own TEST invoice (is_test, party ZZTEST RECEIPTS): found again on the next run, made once; a real invoice never takes a receipt
  let { data: tinv } = await A.from('invoices').select('id, invoice_date, grand_total, currency, status').eq('is_test', true).eq('party_name', 'ZZTEST RECEIPTS').eq('doc_kind', 'Tax Invoice').is('deleted_at', null).limit(1)
  if (!tinv?.length) {
    const mkInv = await A.from('invoices').insert({ tenant_id: rks.id, doc_kind: 'Tax Invoice', type: 'AR', status: 'Approved', is_test: true, party_name: 'ZZTEST RECEIPTS', currency: 'USD', grand_total: 1000, total_inr: 1000, invoice_date: '2026-11-03', due_date: '2026-11-10', series: 'ZZTEST' }).select('id, invoice_date, grand_total, currency, status')
    rec('admin', 'RKS', 'a test Tax Invoice can be made for the receipt checks', !mkInv.error, mkInv.error?.message)
    tinv = mkInv.data
  }
  const ti = tinv?.[0]
  if (!ti || !fin) {
    rec('finance', 'RKS', 'receipt rules not exercised (no unpaid test Tax Invoice, or no Finance login)', true, 'NOTE skipped')
  } else {
    const total = Number(ti.grand_total)
    const rcpt = (c, o) => c.rpc('record_receipt', { p_invoice: ti.id, p_on: '2026-12-01', p_amount: 0, p_mode: 'Bank transfer', p_reference: 'ZZTEST-UTR', p_tds: 0, p_tds_cert: null, p_proof_path: null, p_proof_name: null, p_note: 'role test', ...o })
    const fut = await rcpt(fin, { p_on: '2099-01-01', p_amount: 1 })
    rec('finance', 'RKS', 'a receipt dated in the future is refused', !!fut.error && /future/.test(fut.error.message), fut.error?.message ?? 'recorded')
    const old = await rcpt(fin, { p_on: '2000-01-01', p_amount: 1 })
    rec('finance', 'RKS', 'a receipt before the invoice date is refused', !!old.error && /before the invoice/.test(old.error.message), old.error?.message ?? 'recorded')
    const big = await rcpt(fin, { p_amount: total + 1 })
    rec('finance', 'RKS', 'a receipt larger than the balance is refused', !!big.error && /more than the balance/.test(big.error.message), big.error?.message ?? 'recorded')
    const zero = await rcpt(fin, { p_amount: 0, p_tds: 0 })
    rec('finance', 'RKS', 'an empty receipt is refused', !!zero.error, 'recorded')
    const noref = await rcpt(fin, { p_amount: 1, p_reference: '' })
    rec('finance', 'RKS', 'a bank receipt needs a reference', !!noref.error && /reference/.test(noref.error.message), noref.error?.message ?? 'recorded')
    const badpath = await rcpt(fin, { p_amount: 1, p_proof_path: 'other/place/x.pdf' })
    rec('finance', 'RKS', 'a proof outside the receipts folder is refused', !!badpath.error, 'recorded')
    if (ops) { const o = await rcpt(ops, { p_amount: 1 }); rec('operations', 'RKS', 'Operations cannot record a receipt', !!o.error, 'recorded') }
    const part = await rcpt(fin, { p_amount: 100, p_tds: 10, p_tds_cert: 'ZZTEST-16A' })
    rec('finance', 'RKS', 'a part-payment with TDS is recorded', !part.error, part.error?.message)
    const b1 = await fin.rpc('invoice_balances', { p_ids: [ti.id] })
    const bal1 = Number(b1.data?.[0]?.balance)
    rec('finance', 'RKS', 'the balance is the total less cash and TDS', Math.abs(bal1 - (total - 110)) < 0.005, `${bal1} vs ${total - 110}`)
    const { data: st1 } = await A.from('invoices').select('status, paid_at').eq('id', ti.id).single()
    rec('finance', 'RKS', 'a part-payment leaves the invoice unpaid', st1?.status === 'Approved' && !st1?.paid_at, `${st1?.status}`)
    const ag2 = await fin.rpc('receivables_ageing', { p_include_test: true })
    const mine = (ag2.data ?? []).find((r) => r.invoice_id === ti.id)
    rec('finance', 'RKS', 'the ageing list shows the invoice with its balance', !!mine && Math.abs(Number(mine.balance) - (total - 110)) < 0.005, JSON.stringify(mine))
    rec('finance', 'RKS', 'the bucket matches the days past the due date', !!mine && mine.bucket === (mine.days_past_due <= 0 ? 'Not due' : mine.days_past_due <= 30 ? '0-30' : mine.days_past_due <= 60 ? '31-60' : mine.days_past_due <= 90 ? '61-90' : '90+'), `${mine?.days_past_due} ${mine?.bucket}`)
    const rest = await rcpt(fin, { p_amount: total - 110 })
    rec('finance', 'RKS', 'paying the balance is accepted', !rest.error, rest.error?.message)
    const { data: st2 } = await A.from('invoices').select('status, paid_at').eq('id', ti.id).single()
    rec('finance', 'RKS', 'the invoice becomes Paid when the balance is zero', st2?.status === 'Paid' && !!st2?.paid_at, `${st2?.status}`)
    const over = await rcpt(fin, { p_amount: 1 })
    rec('finance', 'RKS', 'nothing more can be received once it is paid', !!over.error, 'recorded')
    const { data: all } = await A.from('invoice_receipts').select('id, voided_at').eq('invoice_id', ti.id).is('voided_at', null)
    const fv = await fin.rpc('void_receipt', { p_id: all?.[0]?.id ?? fakeId, p_reason: 'x' })
    rec('finance', 'RKS', 'Finance cannot void a receipt (Admin only)', !!fv.error, 'voided')
    const nv = await A.rpc('void_receipt', { p_id: all?.[0]?.id ?? fakeId, p_reason: '' })
    rec('admin', 'RKS', 'voiding needs a reason', !!nv.error, 'voided')
    for (const r of all ?? []) await A.rpc('void_receipt', { p_id: r.id, p_reason: 'role test cleanup' })
    const { data: st3 } = await A.from('invoices').select('status, paid_at').eq('id', ti.id).single()
    rec('admin', 'RKS', 'voiding every receipt puts the invoice back to unpaid', st3?.status === 'Approved' && !st3?.paid_at, `${st3?.status}`)
    const b3 = await A.rpc('invoice_balances', { p_ids: [ti.id] })
    rec('admin', 'RKS', 'and restores the full balance', Math.abs(Number(b3.data?.[0]?.balance) - total) < 0.005, String(b3.data?.[0]?.balance))
  }
  // proof files live in <company>/receipts/ : Finance and Admin write, Operations and Documentation cannot read
  const rpath = `${rks.id}/receipts/roletest/proof.pdf`
  const upl = await A.storage.from('ff-doc-files').upload(rpath, new Blob(['%PDF-1.4 role test'], { type: 'application/pdf' }), { contentType: 'application/pdf' })
  rec('admin', 'RKS', 'an Admin can upload a receipt proof', !upl.error || /already exists/i.test(upl.error.message), upl.error?.message)
  for (const [label, c] of nonAdmins) {
    const dl = await c.storage.from('ff-doc-files').download(rpath)
    if (label === 'finance') rec(label, 'RKS', 'Finance can read a receipt proof', !dl.error, dl.error?.message)
    else rec(label, 'RKS', 'cannot read a receipt proof', !!dl.error, 'downloaded')
    if (label !== 'finance') {
      const w = await c.storage.from('ff-doc-files').upload(`${rks.id}/receipts/roletest/${label}.pdf`, new Blob(['x'], { type: 'application/pdf' }), { contentType: 'application/pdf' })
      rec(label, 'RKS', 'cannot upload a receipt proof', !!w.error, 'uploaded')
    }
  }

  // quotations: modes, loss-making approval, expiry, lost, proof folder
  if (ops) {
    const bad = await ops.rpc('new_quotation', { p_customer_id: null, p_customer_name: 'ZZTEST QUOTE CUSTOMER', p_mode: 'Multimodal', p_origin: 'Istanbul', p_destination: 'Nhava Sheva', p_valid_until: '2099-01-01' })
    rec('operations', 'RKS', 'a Multimodal quotation is refused', !!bad.error && /Sea FCL, Sea LCL, Air or Road/.test(bad.error.message), bad.error?.message ?? 'created')
    const mk = async (extra) => (await ops.rpc('new_quotation', { p_customer_id: null, p_customer_name: 'ZZTEST QUOTE CUSTOMER', p_mode: 'Road', p_origin: 'Istanbul', p_destination: 'Nhava Sheva', p_valid_until: '2099-01-01', p_payment_terms: 'Net 30', p_free_days: 14, p_detention_terms: 'role test', ...extra }))
    const q1 = await mk({})
    rec('operations', 'RKS', 'a Road quotation with terms and free days is accepted', !q1.error && !!q1.data, q1.error?.message)
    if (q1.data) {
      const { data: row } = await ops.from('quotations').select('payment_terms, free_days, detention_terms, mode').eq('id', q1.data).single()
      rec('operations', 'RKS', 'the terms and free days are saved on the quotation', row?.payment_terms === 'Net 30' && row?.free_days === 14 && row?.detention_terms === 'role test' && row?.mode === 'Road', JSON.stringify(row))
      await ops.from('quotation_lines').insert({ quotation_id: q1.data, kind: 'sell', description: 'Freight', amount: 100, currency: 'USD' })
      await ops.from('quotation_lines').insert({ quotation_id: q1.data, kind: 'cost', description: 'Freight cost', vendor_name: 'ZZTEST VENDOR', vendor_role: 'Carrier', amount: 150, currency: 'USD' })
      const sent = await ops.rpc('submit_quotation', { p_id: q1.data })
      rec('operations', 'RKS', 'a loss-making quotation waits for approval', !sent.error && sent.data === 'Awaiting approval', sent.error?.message ?? String(sent.data))
      const dec = await ops.rpc('decide_quotation_margin', { p_id: q1.data, p_approve: true, p_reason: null })
      rec('operations', 'RKS', 'Operations cannot approve the loss-making quotation', !!dec.error, 'approved')
      const rej = await A.rpc('decide_quotation_margin', { p_id: q1.data, p_approve: false, p_reason: 'role test cleanup' })
      rec('admin', 'RKS', 'an Admin can reject it with a reason', !rej.error, rej.error?.message)
    }
    const q2 = await mk({ p_mode: 'Sea FCL' })
    if (q2.data) {
      await ops.from('quotation_lines').insert({ quotation_id: q2.data, kind: 'sell', description: 'Freight', amount: 100, currency: 'USD' })
      await ops.from('quotation_lines').insert({ quotation_id: q2.data, kind: 'cost', description: 'Freight cost', vendor_name: 'ZZTEST VENDOR', vendor_role: 'Carrier', amount: 100, currency: 'USD' })
      const sent = await ops.rpc('submit_quotation', { p_id: q2.data })
      rec('operations', 'RKS', 'a quotation at zero margin is sent without approval', !sent.error && sent.data === 'Sent', sent.error?.message ?? String(sent.data))
      const edit = await ops.from('quotations').update({ origin: 'Changed' }).eq('id', q2.data).select('id')
      rec('operations', 'RKS', 'a sent quotation cannot be edited', !!edit.error, 'edited')
      const lost0 = await ops.rpc('mark_quotation_lost', { p_id: q2.data, p_reason: '' })
      rec('operations', 'RKS', 'marking lost needs a reason', !!lost0.error, 'lost')
      const lost = await ops.rpc('mark_quotation_lost', { p_id: q2.data, p_reason: 'role test' })
      rec('operations', 'RKS', 'a sent quotation can be marked lost', !lost.error, lost.error?.message)
      const again = await ops.rpc('mark_quotation_lost', { p_id: q2.data, p_reason: 'twice' })
      rec('operations', 'RKS', 'a lost quotation cannot be changed again', !!again.error, 'changed')
    }
    const q3 = await mk({ p_valid_until: new Date(Date.now() + 86400000).toISOString().slice(0, 10), p_mode: 'Air' })
    if (q3.data) {
      await A.from('quotations').update({ valid_until: '2020-01-01' }).eq('id', q3.data)
      const ex = await ops.rpc('expire_quotations')
      const { data: er } = await A.from('quotations').select('status').eq('id', q3.data).single()
      rec('operations', 'RKS', 'a quotation past its valid-till date becomes Expired by itself', !ex.error && er?.status === 'Expired', `${ex.error?.message ?? ''} ${er?.status}`)
    }
    const proofBad = q3.data ? await ops.rpc('attach_quotation_proof', { p_id: q3.data, p_path: 'other/place/x.pdf', p_name: 'x.pdf' }) : { error: { message: 'skipped' } }
    rec('operations', 'RKS', 'a quote proof outside the quotes folder is refused', !!proofBad.error, 'attached')
    for (const q of [q1.data, q2.data, q3.data].filter(Boolean)) await A.from('quotations').delete().eq('id', q)
  }
  if (doc) { const dq = await doc.rpc('new_quotation', { p_customer_id: null, p_customer_name: 'ZZTEST', p_mode: 'Air', p_origin: 'x', p_destination: 'y', p_valid_until: '2099-01-01' }); rec('documentation', 'RKS', 'Documentation cannot create a quotation', !!dq.error, 'created') }

  // a month close locks only closed bookings; only an Admin unlocks one, with a reason (migration 0205)
  const { data: ub } = await A.from('ff_shipments').select('id').eq('is_test', true).is('deleted_at', null).limit(1)
  const uid = ub?.[0]?.id ?? fakeId
  for (const [label, c] of nonAdmins) {
    const u = await c.rpc('unlock_booking', { p_id: uid, p_reason: 'role test' })
    rec(label, 'RKS', 'cannot unlock a booking', !!u.error, 'unlocked')
    const rl = await c.rpc('relock_booking', { p_id: uid })
    rec(label, 'RKS', 'cannot relock a booking', !!rl.error, 'relocked')
    const d = await c.from('ff_shipments').update({ period_unlocked_at: new Date().toISOString() }).eq('id', uid).select('id')
    rec(label, 'RKS', 'cannot unlock a booking by a direct update', !!d.error || (d.data ?? []).length === 0, 'updated')
  }
  const noWhy = await A.rpc('unlock_booking', { p_id: uid, p_reason: '' })
  rec('admin', 'RKS', 'unlocking needs a reason', !!noWhy.error, 'unlocked')
  const dA = await A.from('ff_shipments').update({ period_unlocked_at: new Date().toISOString() }).eq('id', uid).select('id')
  rec('admin', 'RKS', 'even an Admin cannot unlock by a direct update', !!dA.error, 'updated')
  if (uid !== fakeId) {
    const ok = await A.rpc('unlock_booking', { p_id: uid, p_reason: 'role test' })
    rec('admin', 'RKS', 'an Admin can unlock a booking with a reason', !ok.error, ok.error?.message)
    const { data: au } = await A.from('audit_log').select('id').eq('action', 'BOOKING_UNLOCKED').eq('record_id', uid).limit(1)
    rec('admin', 'RKS', 'the unlock is in the audit trail', (au ?? []).length === 1, String((au ?? []).length))
    const twice = await A.rpc('unlock_booking', { p_id: uid, p_reason: 'again' })
    rec('admin', 'RKS', 'an unlocked booking cannot be unlocked twice', !!twice.error, 'unlocked twice')
    const back = await A.rpc('relock_booking', { p_id: uid })
    rec('admin', 'RKS', 'an Admin can lock it again', !back.error, back.error?.message)
  }

  // ── Phase 12b: undo, carry-forward, costing review, send log, comments, tasks (migration 0208). Test booking only ──
  for (const [label, c] of nonAdmins) {
    const u = await c.rpc('undo_ff_tick', { p_ff: fakeId, p_step: fakeId })
    rec(label, 'RKS', 'undo_ff_tick refuses when there is nothing to undo', !!u.error, 'undone')
    const rv = await c.rpc('review_costing', { p_ff: fakeId, p_note: 'x' })
    rec(label, 'RKS', 'review_costing refuses a missing booking (and anyone without Reports)', !!rv.error, 'reviewed')
    const cf = await c.from('period_carry_forward').select('id').limit(1)
    rec(label, 'RKS', 'carried-forward lines are read only by Admin and Finance', !cf.error && (label === 'finance' || (cf.data ?? []).length === 0), 'read rows')
    const sl = await c.from('send_log').select('id').limit(1)
    rec(label, 'RKS', 'the send log is Admin only', !sl.error && (sl.data ?? []).length === 0, 'read rows')
    const cm = await c.rpc('add_record_comment', { p_table: 'ff_shipments', p_record: fakeId, p_body: 'role test', p_mentions: [] })
    rec(label, 'RKS', 'a comment on a missing record is refused', !!cm.error, 'posted')
    const mm = await c.rpc('mention_members')
    rec(label, 'RKS', 'staff can list colleagues to mention', !mm.error && (mm.data ?? []).length > 0, mm.error?.message)
    const ls = await c.rpc('log_send', { p_channel: 'whatsapp', p_table: 'ff_shipments', p_record: fakeId, p_kind: 'Booking', p_ref: 'ROLE TEST', p_to: '', p_subject: 'role test' })
    rec(label, 'RKS', 'staff can log a Send', !ls.error, ls.error?.message)
  }
  for (const key of ['customer_a', 'agent']) {
    const pc = portal[key]?.c
    if (!pc) continue
    for (const [fn, args] of [['mention_members', {}], ['log_send', { p_channel: 'email', p_table: 'x', p_record: fakeId, p_kind: 'x', p_ref: 'x', p_to: '', p_subject: '' }], ['add_record_comment', { p_table: 'ff_shipments', p_record: uid, p_body: 'x', p_mentions: [] }]]) {
      const r = await pc.rpc(fn, args)
      rec(key, 'RKS', `portal user cannot call ${fn}`, !!r.error, 'called')
    }
    const rc = await pc.from('record_comments').select('id').limit(1)
    rec(key, 'RKS', 'portal user cannot read comments', !rc.error && (rc.data ?? []).length === 0, 'read rows')
  }
  if (uid !== fakeId) {
    const { data: me } = await A.rpc('mention_members')
    const cm = await A.rpc('add_record_comment', { p_table: 'ff_shipments', p_record: uid, p_body: 'role test comment', p_mentions: (me ?? []).slice(0, 1).map((m) => m.user_id) })
    rec('admin', 'RKS', 'a comment with a mention can be posted on a test booking', !cm.error, cm.error?.message)
    const { data: rd } = await A.from('record_comments').select('id').eq('record_id', uid).limit(1)
    rec('admin', 'RKS', 'the comment is readable', (rd ?? []).length === 1, String((rd ?? []).length))
    const edit = await A.from('record_comments').update({ body: 'changed' }).eq('record_id', uid).select('id')
    rec('admin', 'RKS', 'comments cannot be edited', !!edit.error || (edit.data ?? []).length === 0, 'edited')
    const del = await A.from('record_comments').delete().eq('record_id', uid).select('id')
    rec('admin', 'RKS', 'comments cannot be deleted', !!del.error || (del.data ?? []).length === 0, 'deleted')
    const nr = await A.rpc('review_costing', { p_ff: uid, p_note: 'role test' })
    rec('admin', 'RKS', 'costing review refuses before the closing step (or records once)', !nr.error || /last lifecycle step|already reviewed/.test(nr.error.message), nr.error?.message)
  }
  const mkExp = await A.from('period_carry_forward').select('id').limit(1)
  rec('admin', 'RKS', 'Admin can read carried-forward lines', !mkExp.error, mkExp.error?.message)
  // ── Phone notifications (migration 0209): subscriptions, queue, Admin switch, server-only functions ──
  for (const [label, c] of nonAdmins) {
    const q = await c.from('push_queue').select('id').limit(1)
    rec(label, 'RKS', 'the push queue is Admin only', !q.error && (q.data ?? []).length === 0, 'read rows')
    const cf = await c.from('push_config').select('key').limit(1)
    rec(label, 'RKS', 'the push key table cannot be read', !!cf.error || (cf.data ?? []).length === 0, 'read rows')
    const keys = await c.from('push_subscriptions').select('p256dh').limit(1)
    rec(label, 'RKS', 'device keys cannot be read', !!keys.error, 'read keys')
    for (const [fn, args] of [['push_scan', {}], ['push_run', {}], ['_push_collect', { p_user: fakeId, p_ten: fakeId, p_status: 'Skipped' }], ['_is_test_user', { p_user: fakeId }]]) {
      const r = await c.rpc(fn, args)
      rec(label, 'RKS', `${fn} cannot be called from the browser`, !!r.error, 'called')
    }
    const sw = await c.rpc('set_phone_notifications', { p_on: false, p_test_only: true })
    rec(label, 'RKS', 'only an Admin can switch phone notifications', !!sw.error, 'switched')
    const bad = await c.rpc('push_subscribe', { p_endpoint: 'http://not-secure.example/x', p_p256dh: 'a', p_auth: 'b', p_label: 'role test', p_device_key: 'role-test' })
    rec(label, 'RKS', 'an insecure endpoint is refused', !!bad.error, 'saved')
    const ep = `https://push.example.invalid/role-test-${label}`
    const ok = await c.rpc('push_subscribe', { p_endpoint: ep, p_p256dh: 'role-test-key', p_auth: 'role-test-auth', p_label: 'role test device', p_device_key: 'role-test' })
    rec(label, 'RKS', 'staff can save their own device', !ok.error, ok.error?.message)
    const mine = await c.from('push_subscriptions').select('id, user_id').eq('label', 'role test device')
    rec(label, 'RKS', 'a person sees only their own devices', !mine.error && (mine.data ?? []).length === 1, String((mine.data ?? []).length))
    await c.rpc('push_unsubscribe', { p_endpoint: ep })
    const gone = await c.from('push_subscriptions').select('id').eq('label', 'role test device')
    rec(label, 'RKS', 'a device can be removed', !gone.error && (gone.data ?? []).length === 0, String((gone.data ?? []).length))
  }
  for (const key of ['customer_a', 'agent']) {
    const pc = portal[key]?.c
    if (!pc) continue
    const r = await pc.rpc('push_subscribe', { p_endpoint: 'https://push.example.invalid/portal', p_p256dh: 'a', p_auth: 'b', p_label: 'role test', p_device_key: 'x' })
    rec(key, 'RKS', 'portal user cannot save a phone device', !!r.error, 'saved')
  }
  {
    const { data: s0 } = await A.from('security_settings').select('value').eq('key', 'phone_notifications').maybeSingle()
    rec('admin', 'RKS', 'the phone notifications switch exists and starts test-users-only', !!s0 && s0.value?.test_only === true, JSON.stringify(s0?.value))
    const same = await A.rpc('set_phone_notifications', { p_on: s0?.value?.on ?? true, p_test_only: s0?.value?.test_only ?? true })
    rec('admin', 'RKS', 'Admin can set the switch (value left as it was)', !same.error, same.error?.message)
    const aq = await A.from('push_queue').select('id').limit(1)
    rec('admin', 'RKS', 'Admin can read the push queue', !aq.error, aq.error?.message)
  }
}

// ── Report ─────────────────────────────────────────────────────
const byRole = new Map()
for (const r of results) {
  const k = `${r.role} | ${r.company}`
  const e = byRole.get(k) ?? { pass: 0, fail: 0 }
  if (r.ok) e.pass++
  else e.fail++
  byRole.set(k, e)
}
console.log('\nRole | Company                          pass  fail')
for (const [k, e] of byRole) console.log(`${k.padEnd(34)} ${String(e.pass).padStart(4)}  ${String(e.fail).padStart(4)}  ${e.fail ? 'FAIL' : 'PASS'}`)
const fails = results.filter((r) => !r.ok)
const notes = results.filter((r) => r.ok && /KNOWN GAP|NOTE/.test(r.note))
if (notes.length) {
  console.log('\nNotes:')
  for (const n of notes) console.log(`  ${n.role} / ${n.company} / ${n.check}: ${n.note}`)
}
if (fails.length) {
  console.log('\nFailures:')
  for (const f of fails) console.log(`  ${f.role} / ${f.company} / ${f.check}: ${f.note}`)
}
console.log(`\n${results.length - fails.length}/${results.length} checks passed`)
process.exit(fails.length ? 1 : 0)
