// Smoke test: open EVERY booking, freight shipment, party, vessel, container and agent record, on EVERY tab, as the TEST
// admin in each company, in a real (headless) browser. Fails on any uncaught exception, any "failed to load" error card,
// or an empty main area. One record with an empty optional field must never blank a screen (hotfix, 28 Nov 2026).
//
//   node tests/smoke/run.mjs                 (starts `vite preview` on the built dist/ itself)
//   SMOKE_URL=http://localhost:5176 node tests/smoke/run.mjs   (use a server that is already running)
//   SMOKE_LIMIT=15 node tests/smoke/run.mjs  (records per kind per company; default 40)
//
// Needs Chrome or Edge, and TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD (from .env.test, git-ignored). The sign-in is done
// through the API and handed to the page as a session, so no password is ever typed into the app. Run it ALONE: it
// switches the test admin's active company, as the role test does.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'

for (const f of ['.env.local', '.env.test']) {
  if (!fs.existsSync(f)) continue
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}
const SB_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const SB_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
const LIMIT = Number(process.env.SMOKE_LIMIT || 40)
const COMPANIES = [
  { name: 'Kinetic', id: '346b813c-572d-487a-ba55-e800f04753fd' },
  { name: 'RKS', id: '1aca8f16-a17c-4a99-96a9-a67302d0a430' },
]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const procs = []
const cleanup = () => { for (const p of procs) { try { p.kill() } catch { /* gone */ } } }
process.on('exit', cleanup)

if (!SB_URL || !SB_KEY || !process.env.TEST_ADMIN_EMAIL || !process.env.TEST_ADMIN_PASSWORD) {
  console.error('Missing SUPABASE_URL / SUPABASE_ANON_KEY / TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD')
  process.exit(2)
}

// ── Chrome ───────────────────────────────────────────────────────
const CHROMES = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].filter(Boolean)
const chrome = CHROMES.find((p) => fs.existsSync(p))
if (!chrome) { console.error('No Chrome or Edge found (set CHROME=path)'); process.exit(2) }

// ── App server ───────────────────────────────────────────────────
let BASE = process.env.SMOKE_URL
if (!BASE) {
  const port = 4399
  const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(port), '--strictPort'], { stdio: 'ignore' })
  procs.push(vite)
  BASE = `http://localhost:${port}`
  for (let i = 0; i < 40; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* not yet */ } await sleep(500) }
}

// ── Sign in (API), pick records ──────────────────────────────────
const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } })
const { data: auth, error: authErr } = await sb.auth.signInWithPassword({ email: process.env.TEST_ADMIN_EMAIL, password: process.env.TEST_ADMIN_PASSWORD })
if (authErr) { console.error('Sign-in failed:', authErr.message); process.exit(2) }
const session = auth.session
// the test admin accepts the data-use rule here (the server answers nothing until an RKS staff member has, migration 0180)
if ((await sb.rpc('data_use_needed', { p_version: 'v1' })).data === true) await sb.rpc('accept_data_use', { p_version: 'v1' })
const projectRef = new URL(SB_URL).hostname.split('.')[0]

async function records(tenantId) {
  await sb.from('profiles').update({ active_tenant_id: tenantId }).eq('id', session.user.id)
  const pick = async (table, cols, order) => {
    const { data } = await sb.from(table).select(cols).eq('tenant_id', tenantId).order(order, { ascending: true }).limit(LIMIT)
    return data ?? []
  }
  const out = []
  for (const r of await pick('bookings', 'booking_ref', 'created_at')) out.push({ kind: 'booking', path: `/nvocc/${encodeURIComponent(r.booking_ref)}` })
  for (const r of await pick('ff_shipments', 'ref', 'created_at')) out.push({ kind: 'shipment', path: `/freight/${encodeURIComponent(r.ref)}` })
  for (const r of await pick('parties', 'code', 'created_at')) if (r.code) out.push({ kind: 'party', path: `/master/parties/${encodeURIComponent(r.code)}` })
  for (const r of await pick('containers', 'container_no', 'created_at')) out.push({ kind: 'container', path: `/master/containers/fleet/${encodeURIComponent(r.container_no)}` })
  const { data: vs } = await sb.from('vessels').select('id').order('created_at', { ascending: true }).limit(LIMIT)
  for (const r of vs ?? []) out.push({ kind: 'vessel', path: `/master/vessels/${r.id}` })
  out.push({ kind: 'agents', path: '/master/agents' })
  if (tenantId === COMPANIES[1].id) for (const path of ['/home', '/freight', '/agents', '/approvals', '/soa', '/work', '/settings', '/master', '/admin/users', '/accounts', '/accounts/ageing', '/reports', '/tracker', '/detention', '/freight/quotations']) out.push({ kind: 'rks-screen', path })
  out.push({ kind: 'lines', path: '/master/lines' })
  out.push({ kind: 'lifecycle-steps', path: '/master/lifecycle-steps' })
  return out
}

// ── DevTools protocol over the built-in WebSocket ────────────────
const port = 9333 + Math.floor(Math.random() * 400)
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-smoke-'))
procs.push(spawn(chrome, [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--headless=new', '--no-first-run', '--disable-gpu', '--window-size=1400,1000', 'about:blank'], { stdio: 'ignore' }))
let targets = null
for (let i = 0; i < 60 && !targets; i++) {
  try { const t = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (t.find((x) => x.type === 'page')) targets = t } catch { /* not yet */ }
  if (!targets) await sleep(300)
}
if (!targets) { console.error('Chrome did not start'); process.exit(2) }
const ws = new WebSocket(targets.find((x) => x.type === 'page').webSocketDebuggerUrl)
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
let id = 0
const waiting = new Map()
let exceptions = []
let consoleErrors = []   // console errors and failed requests (HTTP 400 and up, except an expired sign-in) seen on the page (C18)
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data)
  if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id) }
  else if (msg.method === 'Network.responseReceived') {
    const r = msg.params.response
    if (r.status >= 400 && r.status !== 401 && /supabase\.co/.test(r.url)) consoleErrors.push('HTTP ' + r.status + ' ' + r.url.replace(/^https:\/\/[^/]+/, '').slice(0, 140))
  } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error' && !/Failed to load resource/.test(msg.params.entry.text)) {
    consoleErrors.push('console: ' + msg.params.entry.text.slice(0, 160))
  } else if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails
    exceptions.push(d.exception?.description?.split('\n')[0] || d.text)
  }
}
const send = (method, params = {}) => new Promise((res) => { const i = ++id; waiting.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value
await send('Runtime.enable')
await send('Page.enable')
await send('Network.enable')
await send('Log.enable')

const failures = []
let visited = 0
let tabsOpened = 0

const PAGE_STATE = `(() => {
  const main = document.querySelector('main');
  const alert = document.querySelector('[role=alert]');
  const text = (main ? main.innerText : document.body.innerText).trim();
  return { empty: !main || text.length < 15, alert: alert ? alert.innerText.slice(0, 200) : '', loading: /^Loading/i.test(text) && text.length < 40 };
})()`
const TAB_BUTTONS = `Array.from(document.querySelectorAll('div.flex.flex-wrap.border-b button')).map((b, i) => ({ i, label: b.innerText.trim().replace(/\\s+/g, ' ') }))`

async function settle() {
  for (let i = 0; i < 24; i++) {
    const s = await evaluate(PAGE_STATE)
    if (s && !s.empty && !s.loading) return s
    await sleep(500)
  }
  return evaluate(PAGE_STATE)
}

for (const company of COMPANIES) {
  const recs = await records(company.id)
  // The session and the company choice reach the page before any of its own script runs.
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { localStorage.setItem(${JSON.stringify(`sb-${projectRef}-auth-token`)}, ${JSON.stringify(JSON.stringify(session))}); sessionStorage.setItem('kinetic.pickedCompany', ${JSON.stringify(company.id)}); } catch (e) {}`,
  })
  console.log(`\n${company.name}: ${recs.length} pages to open`)
  for (const rec of recs) {
    exceptions = []
    consoleErrors = []
    await send('Page.navigate', { url: BASE + rec.path })
    await sleep(600)
    const s = await settle()
    visited++
    const here = `${company.name} ${rec.kind} ${rec.path}`
    if (exceptions.length) failures.push(`${here}: exception on open: ${exceptions[0]}`)
    else if (s.empty) failures.push(`${here}: empty main area`)
    else if (s.alert) failures.push(`${here}: error card: ${s.alert.replace(/\s+/g, ' ')}`)
    if (company.name === 'RKS' && consoleErrors.length) failures.push(`${here}: console error: ${[...new Set(consoleErrors)].slice(0, 3).join(' | ')}`)

    const tabs = (await evaluate(TAB_BUTTONS)) ?? []
    for (const t of tabs) {
      exceptions = []
      await evaluate(`document.querySelectorAll('div.flex.flex-wrap.border-b button')[${t.i}]?.click()`)
      await sleep(700)
      const ts = await settle()
      tabsOpened++
      const where = `${here} [tab ${t.label}]`
      if (exceptions.length) failures.push(`${where}: exception: ${exceptions[0]}`)
      else if (ts.empty) failures.push(`${where}: empty main area`)
      else if (ts.alert) failures.push(`${where}: error card: ${ts.alert.replace(/\s+/g, ' ')}`)
    }
  }
}

// ── Regression (S1, 30 Nov 2026): the RKS Approvals list AND the sidebar badge must show a pending approval for the Admin ──
// The new bell once stopped loading approvals, so the queue was silently empty. Seed one pending approval, look at both, remove it.
{
  const rks = COMPANIES.find((c) => c.name === 'RKS')
  const SUMMARY = 'SMOKE approvals regression ' + Date.now()
  await sb.from('profiles').update({ active_tenant_id: rks.id }).eq('id', session.user.id)
  const { data: seeded, error: seedErr } = await sb.from('approvals').insert({ tenant_id: rks.id, entity_type: 'master_change', entity_id: 'smoke-regression', summary: SUMMARY, requested_by: 'Smoke test', status: 'Pending' }).select('id').single()
  if (seedErr) failures.push('approvals regression: could not seed a pending approval: ' + seedErr.message)
  else {
    exceptions = []
    await send('Page.navigate', { url: BASE + '/approvals' })
    await sleep(600)
    let seen = { list: false, badge: 0 }
    for (let i = 0; i < 24; i++) {
      seen = (await evaluate(`(() => { const main = document.querySelector('main'); const b = document.querySelector('a[href="/approvals"] span.rounded-badge'); return { list: !!main && main.innerText.includes(${JSON.stringify(SUMMARY)}), badge: b ? Number(b.innerText.trim()) || 0 : 0 } })()`)) ?? seen
      if (seen.list && seen.badge >= 1) break
      await sleep(500)
    }
    if (!seen.list) failures.push('approvals regression: the RKS Approvals list does not show the pending approval')
    if (seen.badge < 1) failures.push('approvals regression: the sidebar Approvals badge shows ' + seen.badge + ', expected at least 1')
    console.log(`
Approvals regression: list ${seen.list ? 'shows' : 'MISSING'} the pending approval, sidebar badge ${seen.badge}`)
    await sb.from('approvals').delete().eq('id', seeded.id)
    await sb.from('notifications').delete().eq('title', 'Approval waiting').like('body', SUMMARY + '%')
  }
}

try { ws.close() } catch { /* closed */ }
cleanup()
try { fs.rmSync(profile, { recursive: true, force: true }) } catch { /* in use */ }
console.log(`\nOpened ${visited} pages and ${tabsOpened} tabs in both companies.`)
if (failures.length) {
  console.log(`\n${failures.length} FAILED:`)
  for (const f of failures) console.log('  ' + f)
  process.exit(1)
}
console.log('All pages and tabs drew without an exception or an empty screen.')
process.exit(0)
