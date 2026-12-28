// Health rules (F196 to F202): which calls are a person's action, when a page may refresh itself, the words shown, who a history line belongs to,
// and which old files a release brings along.   node tests/health/run.mjs
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ts from 'typescript'
import { isActionCall } from '../../src/lib/actionCalls.ts'
import { reasonText, refusedKey } from '../../src/lib/refusal.ts'
import { historyWho, bySystem, testBrowser } from '../../src/lib/historyWho.ts'
import { zohoLateText } from '../../src/lib/zohoLate.ts'
import { plan, safeName, keepOldAssets, KEEP_MS } from '../../scripts/keepOldAssets.ts'

let n = 0
const check = async (name, fn) => { await fn(); n++; console.log(`ok  ${name}`) }
/** A source file that also holds browser code, without its imports. */
const load = async (path, stubs = '') => {
  const src = readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replace(/^import .*$/gm, '')
  const out = ts.transpileModule(stubs + src, { compilerOptions: { module: 99, target: 99 } }).outputText
  return import('data:text/javascript,' + encodeURIComponent(out))
}
const U = 'https://x.supabase.co'
const rpc = (f) => isActionCall(`${U}/rest/v1/rpc/${f}`, 'POST')

await check("a person's actions are told from readings and from the app's own calls", () => {
  for (const f of ['tick_ff_step', 'save_invoice', 'rks_invoice_approval_decide', 'rks_invoice_approval_take_back', 'rks_invoice_approval_comment', 'pay_with_reason', 'decide_bank_match', 'rks_new_booking', 'rks_new_booking_once', 'save_invoice_once', 'set_grant', 'work_set_status', 'undo_ff_tick', 'purchase_doc_pay', 'void_receipt', 'rks_do_credit_yes', 'set_ff_container_dates', 'bl_learned_place_off', 'mfa_make_backup_codes', 'change_sailing_dates'])
    assert.ok(rpc(f), f)
  for (const f of ['ff_steps_for', 'rks_do_release_block', 'rks_release_hold', 'rks_alerts', 'record_history', 'rks_invoice_approval_list', 'rks_invoice_approval_count', 'link_suggestions', 'unpaid_release_invoices', 'maintenance_status', 'claim_invoice_edit', 'release_invoice_edit', 'notifications_mark_read', 'record_login', 'invoice_check'])
    assert.ok(!rpc(f), f)
  assert.ok(isActionCall(`${U}/rest/v1/ff_shipments?id=eq.1`, 'PATCH'))
  assert.ok(!isActionCall(`${U}/rest/v1/ff_shipments?id=eq.1`, 'GET'))
  assert.ok(!isActionCall(`${U}/rest/v1/client_errors`, 'POST'))
  assert.ok(!isActionCall(`${U}/rest/v1/profiles?id=eq.1`, 'PATCH'))
  assert.ok(isActionCall(`${U}/storage/v1/object/ff-doc-files/a.pdf`, 'POST'))
  assert.ok(!isActionCall(`${U}/storage/v1/object/sign/ff-doc-files/a.pdf`, 'POST'))
  assert.ok(!isActionCall(`${U}/auth/v1/token`, 'POST'))
})

await check('a page refreshes itself only when idle, saved and with no window open', async () => {
  const { mayRefresh, IDLE_MS } = await load('src/lib/busyPage.ts')
  const idle = { quietFor: IDLE_MS, saving: 0, unsaved: false, windowOpen: false }
  assert.ok(mayRefresh(idle))
  assert.ok(!mayRefresh({ ...idle, quietFor: IDLE_MS - 1 }))
  assert.ok(!mayRefresh({ ...idle, saving: 1 }))
  assert.ok(!mayRefresh({ ...idle, unsaved: true }))
  assert.ok(!mayRefresh({ ...idle, windowOpen: true }))
})

await check('text in a box that left the page still counts, until another page is opened; an old side panel counts as a window', async () => {
  // a small stand-in for the page: only what busyPage.ts touches
  const on = {}
  class El { constructor(v = '') { this.value = v; this.isConnected = true; this.placeholder = ''; this.type = 'text' } getAttribute() { return null } }
  let panels = []
  const listen = (n, f) => { (on[n] ??= []).push(f) }
  Object.assign(globalThis, { HTMLElement: El, HTMLInputElement: El, HTMLTextAreaElement: class {}, HTMLSelectElement: class {}, window: { addEventListener: listen, dispatchEvent: () => true },
    document: { addEventListener: listen, querySelector: () => null, querySelectorAll: () => panels, visibilityState: 'visible' }, getComputedStyle: (e) => e.style })
  const m = await load('src/lib/busyPage.ts', '/* page */\n')
  m.watchPage()
  const box = new El('a')
  on.focusin.forEach((f) => f({ target: box }))
  assert.ok(!m.typedHere())
  box.value = 'ab'; assert.ok(m.typedHere())
  box.isConnected = false; assert.ok(m.typedHere()); assert.ok(m.pageState().unsaved)
  m.newPage(); assert.ok(!m.typedHere())
  // a customer picked from the list under a "Search" box: a plain button, pressed while the box is in use, and nothing typed
  const search = new El(''); search.placeholder = 'Search or add a customer'
  on.focusin.forEach((f) => f({ target: search }))
  const press = (inHeader) => { const b = { closest: (q) => (q.startsWith('button') ? b : inHeader ? b : null) }; on.pointerdown.forEach((f) => f({ target: b })) }
  document.activeElement = null
  press(false); assert.ok(!m.pageState().unsaved) // a button above a plain list
  document.activeElement = search
  press(true); assert.ok(!m.typedHere()) // the top bar
  press(false); assert.ok(m.typedHere()); assert.ok(m.pageState().unsaved)
  m.newPage(); assert.ok(!m.pageState().unsaved)
  // a date taken from the calendar
  const day = new El('2026-12-25'); day.type = 'date'
  on.input.forEach((f) => f({ target: day })); assert.ok(m.typedHere())
  m.newPage()
  on.paste.forEach((f) => f({ clipboardData: { files: [1] } })); assert.ok(m.typedHere())
  m.newPage()
  assert.ok(!m.windowOpen())
  panels = [{ style: { pointerEvents: 'none' }, getClientRects: () => [1] }]; assert.ok(!m.windowOpen())
  panels = [{ style: { pointerEvents: 'auto' }, getClientRects: () => [1] }]; assert.ok(m.windowOpen())
  for (const k of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'getComputedStyle']) delete globalThis[k]
})

await check('the connection bar says what is certain and what is not', async () => {
  const { connectionWords } = await load('src/lib/connectionNote.ts')
  assert.equal(connectionWords(true, { certain: true }, false), 'No connection. Your last action was not saved.')
  assert.match(connectionWords(false, { certain: false }, false), /may not have been saved/)
  assert.match(connectionWords(false, { certain: false }, true), /Check whether .* before you do it again/)
  assert.match(connectionWords(false, { certain: true }, true), /do it again/)
  assert.equal(connectionWords(false, null, true), 'Back online')
})

await check('the error log keeps the reason, and no values from the address', () => {
  assert.equal(reasonText('{"code":"P0001","message":"No invoice has been issued for this booking yet."}'), 'No invoice has been issued for this booking yet.')
  assert.equal(reasonText('{"code":"57014","message":"canceling statement due to statement timeout","hint":null}'), 'canceling statement due to statement timeout (57014)')
  assert.equal(reasonText('<html>502</html>'), 'The server answered with an error page.')
  assert.equal(reasonText(''), null)
  assert.equal(refusedKey(`${U}/rest/v1/ff_shipments?customer_name=eq.Someone`, 'patch'), 'PATCH ff_shipments')
  assert.equal(refusedKey(`${U}/storage/v1/object/ff-doc-files/x/secret name.pdf`, 'POST'), 'POST file ff-doc-files')
})

await check('a test run or data fix is not put on the person', () => {
  const l = { actor_id: 'u', action: 'UPDATE', changed_at: '2026-12-20T10:00:00Z', old_data: {}, new_data: {} }
  assert.equal(historyWho({ ...l, device: 'Mozilla/5.0 (Windows NT 10.0)' }, 'Asha'), 'Asha')
  assert.equal(historyWho({ ...l, device: 'Mozilla/5.0 HeadlessChrome Test-Agent/1.0' }, 'Asha'), "By system (Asha's login)")
  assert.equal(historyWho({ ...l, device: null }, 'Asha'), "By system (Asha's login)")
  assert.equal(historyWho({ ...l, device: 'By system: 3400 fix' }, 'Asha'), "By system (Asha's login)")
  assert.ok(!bySystem({ ...l, device: 'Deno/2.1 (SupabaseEdgeRuntime)' })) // the person's own press of a Zoho button
  assert.ok(!bySystem({ ...l, device: null, new_data: { event: 'Customer PO set' } }))
  assert.ok(!bySystem({ ...l, device: null, changed_at: '2026-12-13T05:00:00Z' })) // not noted yet on every line
  assert.ok(!bySystem({ ...l, action: 'DELETE', device: null, old_data: null, new_data: { reason: 'x' } })) // one of our own functions
  assert.equal(historyWho({ ...l, actor_id: null }, undefined), 'By system')
  assert.ok(testBrowser('x Test-Agent/1.0')); assert.ok(!testBrowser(null))
})

await check('the Zoho note', () => {
  const now = Date.parse('2026-12-25T10:00:00Z')
  assert.match(zohoLateText({ last_ok: '2026-12-25T07:30:00Z', reason: null }, now), /for 2 hours\./)
  assert.match(zohoLateText({ last_ok: '2026-12-22T09:00:00Z', reason: null }, now), /for 3 days\./)
  assert.match(zohoLateText({ last_ok: null, reason: null }, now), /yet/)
})

await check('readers of the same steps share one reading while it runs, never one from before a save', async () => {
  const { shareWhileRunning } = await load('src/lib/bookingSteps.ts', 'const supabase = {};')
  const share = shareWhileRunning()
  let asked = 0
  const read = () => { asked++; return new Promise((r) => setTimeout(() => r(asked), 5)) }
  await Promise.all([share('b|0', read), share('b|0', read), share('b|0', read), share('b|1', read)])
  assert.equal(asked, 2)
  await share('b|0', read)
  assert.equal(asked, 3) // nothing is kept once it has answered
})

await check('which old files a release brings along', () => {
  const now = 1_000_000_000_000
  const p = plan({ at: 0, files: ['assets/A-1.js', 'assets/same.js', '../etc/passwd', 'assets/../x.js', 'index.html'], kept: { 'assets/old.js': now + 1000, 'assets/gone.js': now - 1 } }, new Set(['assets/same.js']), now)
  assert.deepEqual(p, [['assets/A-1.js', now + KEEP_MS], ['assets/old.js', now + 1000]])
  assert.ok(!safeName('assets/x/../../y.js'))
})

await check('a release really brings them, and goes on when the site has no list or does not answer', async () => {
  const files = { '/assets/A-old.js': 'old', '/build-files.json': JSON.stringify({ at: 1, files: ['assets/A-old.js', 'assets/missing.js', 'assets/B-new.js'], kept: {} }) }
  let mode = 'ok'
  const srv = http.createServer((q, r) => {
    if (mode === 'hang') return
    const path = q.url.split('?')[0]
    if (mode === 'html' || !files[path]) { r.writeHead(path.startsWith('/assets/') ? 404 : 200, { 'content-type': 'text/html' }); return r.end('<html>') }
    r.writeHead(200, { 'content-type': path.endsWith('json') ? 'application/json' : 'text/javascript' }); r.end(files[path])
  })
  await new Promise((r) => srv.listen(0, r))
  const site = `http://127.0.0.1:${srv.address().port}`
  const dist = mkdtempSync(join(tmpdir(), 'dist-')); mkdirSync(join(dist, 'assets')); writeFileSync(join(dist, 'assets/B-new.js'), 'new')
  assert.equal((await keepOldAssets(dist, site)).kept, 1)
  assert.equal(readFileSync(join(dist, 'assets/A-old.js'), 'utf8'), 'old')
  assert.equal(readFileSync(join(dist, 'assets/B-new.js'), 'utf8'), 'new')
  const made = JSON.parse(readFileSync(join(dist, 'build-files.json'), 'utf8'))
  assert.deepEqual(made.files, ['assets/B-new.js']); assert.ok(made.kept['assets/A-old.js'] > Date.now())
  for (const m of ['html', 'hang']) {
    mode = m
    const d = mkdtempSync(join(tmpdir(), 'dist-')); mkdirSync(join(d, 'assets'))
    assert.equal((await keepOldAssets(d, site, 300)).kept, 0)
    assert.ok(existsSync(join(d, 'build-files.json')))
  }
  srv.closeAllConnections(); srv.close()
})

console.log(`\nhealth: ${n} checks passed`)
