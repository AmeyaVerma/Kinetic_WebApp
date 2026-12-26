// Compares every function that our files change with the ERP function before them, comments taken out, and fails when code of the ERP is gone.
// It catches a "--" mark in the middle of a line (the rest of the line is then a comment) and a rule dropped by mistake. What goes on purpose stands in GONE.
// Usage: PGHOST=<socket folder> node tests/portal/erp-code-kept.mjs <database before> <database after>
import { execFileSync } from 'node:child_process'
const [before, after] = process.argv.slice(2)
const read = (db) => new Map(execFileSync('psql', ['-qXAt', '-R', '\x1e', '-F', '\x1f', '-d', db, '-c',
  "select replace(p.oid::regprocedure::text, 'public.', ''), pg_get_functiondef(p.oid) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind <> 'a'"], { maxBuffer: 1 << 28 }).toString()
  .split('\x1e').filter((x) => x.includes('\x1f')).map((x) => x.split('\x1f')))
/** the words of a function without its comments; a text in quotes is one word */
export const words = (sql) => {
  const out = [], re = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"[^"]*"|[A-Za-z_][\w$]*|\d+(?:\.\d+)?|\$\w*\$|[<>=!|:~*]+|\S/g
  for (const [w] of sql.matchAll(re)) if (!w.startsWith('--') && !w.startsWith('/*')) out.push(/^['"]/.test(w) ? w : w.toLowerCase())
  return out
}
/** the runs of words of a that are missing in b */
const gone = (a, b) => {
  const n = a.length, m = b.length, w = m + 1, t = new Uint16Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * w + j] = a[i] === b[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
  const runs = []; let run = []
  for (let i = 0, j = 0; i < n;) {
    if (j < m && a[i] === b[j]) { if (run.length) runs.push(run); run = []; i++; j++ } else if (j >= m || t[(i + 1) * w + j] >= t[i * w + j + 1]) run.push(a[i++]); else j++
  }
  if (run.length) runs.push(run)
  return runs
}
// What we take out on purpose: the ERP code itself, by function. Only these words may be missing there.
const ME = "from public.portal_accounts pa where pa.user_id = auth.uid() and pa.tenant_id = public.auth_tenant_id() limit 1" // now _portal_me(), which also knows "view as customer"
const ADMINS = "m.user_id from public.memberships m where m.tenant_id = th.tenant_id and m.role = 'admin'" // now _portal_alert()
const GONE = {
  'portal_role()': ME, 'portal_party_id()': ME, 'portal_kind()': ME, 'rks_portal_is_test_login()': ME, 'rks_portal_home()': `(select pa.portal_role ${ME})`,
  'portal_kyc_add(text,text,text,date)': ADMINS, 'tg_portal_message_to_staff()': ADMINS,
  'rks_portal_document_file(uuid)': 'id in (select x.id from public.rks_portal_documents() x)', // older closed shipments open too; the same tests stand in the function
  'portal_new_thread(text,text,text,jsonb,uuid)': 'select x.id into v_ship from public.rks_portal_shipments() x where x.ref = btrim(p_ref)',
  'rks_portal_hbl_drafts()': "(d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded'), (r.status = 'Waiting' and coalesce(v_role, 'Admin') in ('Admin', 'Operations', 'Booker')) order by r.sent_at", // now _portal_draft_open(); rule 15
  // the order of a list is now a column number, because NVOCC rows are added
  'rks_portal_documents()': 'order by d.uploaded_at', 'rks_portal_shipments()': 'order by f.created_at', 'rks_portal_detention()': 'order by d.risk_rank, d.free_ends_on, d.ref, d.container_no',
  'rks_portal_shipment(text)': 'return null; is_rks_tenant', 'portal_profile()': 'is_rks_tenant', // now the NVOCC booking; now _portal_rules_on
  'rks_portal_statement(date,date)': 'is_rks_tenant', // now _portal_no_statement(), the same answer for RKS
  // the call for one invoice hands over to the call for several, which has every one of these checks and more
  'rks_portal_report_payment(uuid,date,numeric,text,text)': '*',
  'release_blocked_reason(uuid,uuid)': 'unpaid_release_invoices', // now _unpaid_release_full: the open one gives a portal login nothing
  'rks_portal_decide_hbl_draft(uuid,boolean,text)': "'Only the customer can answer an HBL draft.'", 'tg_portal_hbl_draft_sent()': "'/documents' 'HBL draft ready for '", 'tg_portal_doc_sent()': "'HBL'", // the drafts page has the buttons; Kinetic says BL
  // 3802 on 3760: a portal login gets nothing at all here (_portal_fenced), 3760 gave it its own bookings only (_portal_not_mine)
  'unpaid_release_invoices(uuid,uuid)': '_portal_not_mine p_booking , p_ff',
  // 3844 on 3761: staff choose the customer on the approval, so they are not sent to Parties to correct a name
  'approve_booking_request(uuid,text)': `'The agent asks for the shipper "%", and there is not exactly one party with that name. Add it in Parties, or correct the name there, and approve again.' , coalesce ( nullif ( trim ( v_p - >> 'customerName' ) , '' ) , 'not given' )`,
  // 3824: the rate per day is not told to anybody through this old customer call
  'kl_customer_box_clock(uuid)': `(select case when k.size_group like '40%' or k.size_group like '45%' then s.rate_40 else s.rate_20 end from public.dnd_tariff_slabs s where z.ok and public._kl_portal_money() and s.tariff_id = k.tariff_id
    and s.from_day <= greatest(1, k.free_days - k.slab_base_days + 1) and (s.to_day is null or s.to_day >= greatest(1, k.free_days - k.slab_base_days + 1)) order by s.from_day desc limit 1), (select t.currency from public.dnd_tariffs t where t.id = k.tariff_id)`,
}
const A = read(before), B = read(after); let bad = 0, n = 0
for (const [f, a] of A) {
  const b = f === 'release_blocked_reason(uuid,uuid)' && B.has('_release_blocked_full(uuid,uuid)') ? B.get('_release_blocked_full(uuid,uuid)').replace('_release_blocked_full', 'release_blocked_reason') : B.get(f)
  if (a === b) continue
  n++
  if (!b) { console.log(`FAIL ${f} is gone`); bad = 1; continue }
  const runs = GONE[f] === '*' ? [] : gone(words(a), words(b)).filter((r) => { const ok = new Set(words(GONE[f] ?? '')); return !r.every((x) => ok.has(x)) }).map((r) => r.join(' '))
  if (runs.length) { bad = 1; console.log(`FAIL ${f} lost: ${runs.join('  |  ')}`) }
}
console.log(`${bad ? 'FAIL' : 'PASS'} ${n} changed functions keep the code of the ERP`)
process.exit(bad)
