// 19 Dec (Ameya): the RKS BL checker runs by itself, every 20 seconds, with nobody's browser open. SQL 1640 (tables, work lists, the
// server's doors into save_bl_check and bl_sync_apply) and 1641 (the 20-second schedule, which calls this only when there is work).
//
// Each run is kept small, because the server stops a function after about 2 seconds of CPU time (the first live runs on 19 Dec read
// 4 PDFs and were stopped): it reads at most one file, then checks up to 5 bookings. The schedule calls again 20 seconds later while
// work is waiting. Before a file is read it is marked 'error: reading started', so a file that the server cannot finish is tried again
// only after an hour (bl_auto_files_todo) and does not stop the other files.
//   1. reads the newest HBL, MBL and SI of open RKS bookings that this reader version has not read yet. Digital PDFs only: a scan, a photo,
//      or an import BL whose RKS details are printed as a picture needs OCR, which only a browser runs, so it is recorded and left for the
//      app to read when the booking is opened. An HBL or MBL read is saved as a BL check (quietly: no mail or bell), an SI read in
//      bl_auto_reads.
//   2. checks every booking whose pair of reads (HBL with MBL, or HBL with SI when there is no MBL) or whose details changed: when nothing
//      disagrees, empty booking fields are filled; containers printed on both documents go into Container info in any case. Every write is
//      logged in bl_sync_log (source 'server') with before and after. Closed and deleted bookings are never touched.
// verify_jwt is OFF: the call is checked against the key in bl_auto_config, which only the database can read.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { getDocumentProxy } from 'npm:unpdf@1.9.1'
import { linesFromItems, parseBl, type BlField, type BlRead } from '../_shared/bl/blParse.ts'
import { applyShown, sameLayout, type TeachField } from '../_shared/bl/blTeach.ts'
import type { BoxRow } from '../_shared/bl/blPair.ts'
import { isScan, pdfLines, textInBox, type PdfDoc } from './reader.ts'
import { ownDetailsOf, type OwnDetails } from '../_shared/bl/blOwnDetails.ts'
import { decide, decideOneDoc, needsOurOcr, READER_VERSION, SHIP_COLS, type ShipRow } from './work.ts'
import type { DocSlot } from '../_shared/bl/blPair.ts'

const BUDGET_MS = 60_000
const FILES_PER_RUN = 1
const BOOKINGS_PER_RUN = 5
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const BOX_COLS = 'id, container_no, size_type, seal_no, packages, net_weight_kg, gross_weight_kg, tare_kg'

interface FileTodo { doc_file_id: string; ff_shipment_id: string; slot: 'HBL' | 'MBL' | 'SI' | 'HBL_DRAFT' | 'MBL_DRAFT'; storage_path: string; content_type: string | null; file_name: string; tenant_id: string }
interface OneDocTodo { ff_shipment_id: string; tenant_id: string; hbl_check_id: string | null; mbl_check_id: string | null; hbl_draft_read_id: string | null; mbl_draft_read_id: string | null; source_key: string }
interface BookingTodo { ff_shipment_id: string; tenant_id: string; hbl_check_id: string; second_slot: 'MBL' | 'SI'; mbl_check_id: string | null; si_read_id: string | null; pair_key: string }

/** Compares two keys in constant time, so a wrong key cannot be narrowed down by timing. */
function same(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const body = await req.json().catch(() => ({})) as { selftest?: boolean }
  const local = Deno.env.get('BL_LOCAL_SELFTEST') === '1' && body.selftest
  if (!local) {
    const { data: k } = await db.from('bl_auto_config').select('value').eq('key', 'cron_key').maybeSingle()
    const given = req.headers.get('x-bl-key') ?? ''
    if (!same(given, k?.value ?? '')) return json({ error: 'Not allowed' }, 401)
  }
  // a check that the deployed code is the code in the repo: its own SHA-256 and a fixed reading, compared with the same run locally
  if (body.selftest) return json(await selftest())

  const { data: runId, error: re } = await db.rpc('bl_auto_run_start', { p_version: READER_VERSION })
  if (re) return json({ error: re.message }, 500)
  if (!runId) return json({ busy: true })
  const started = Date.now()
  const left = () => BUDGET_MS - (Date.now() - started)
  const summary: string[] = []
  let filesRead = 0; let checked = 0; let filled = 0; let fatal: string | null = null
  try {
    const { data: files } = await db.rpc('bl_auto_files_todo', { p_version: READER_VERSION, p_limit: 50 })
    const todo = (files as FileTodo[] | null) ?? []
    // a booking with a file still to be read by this reader waits for that read, so it is never filled from an older read
    const done = new Set<string>()
    const waits = (ff: string) => todo.some((f) => f.ff_shipment_id === ff && !done.has(f.doc_file_id))
    for (const f of todo.slice(0, FILES_PER_RUN)) {
      if (left() < 30_000) break
      const r = await readOne(db, f).catch((e: unknown) => ({ outcome: 'error' as const, detail: e instanceof Error ? e.message : String(e) }))
      filesRead++
      if (r.outcome !== 'error') done.add(f.doc_file_id)
      summary.push(`${f.slot} ${f.file_name}: ${r.outcome}${r.detail ? ` (${r.detail})` : ''}`)
    }
    const { data: books } = await db.rpc('bl_auto_bookings_todo', { p_limit: BOOKINGS_PER_RUN })
    for (const b of (books as BookingTodo[] | null) ?? []) {
      if (left() < 10_000) break
      if (waits(b.ff_shipment_id)) continue
      const o = await checkOne(db, b).catch((e: unknown) => ({ status: 'error' as const, wrote: false, ref: b.ff_shipment_id, detail: [e instanceof Error ? e.message : String(e)] }))
      checked++
      if (o.wrote) filled++
      summary.push(`${o.ref}: ${o.status}`)
    }
    // 19 Dec (Ameya: "even if any one hbl or mbl is there for now, just add the containers"): bookings with no read HBL and MBL pair get
    // their containers from the one document they have, or from an HBL and MBL where one is a draft (SQL 1660). bl_auto_config
    // one_doc_fill: 'preview' records what would be added in bl_auto_one_doc and writes nothing; 'on' writes; anything else skips this.
    const { data: cfg } = await db.from('bl_auto_config').select('value').eq('key', 'one_doc_fill').maybeSingle()
    const mode = (cfg as { value?: string } | null)?.value
    if (mode === 'preview' || mode === 'on') {
      const { data: ones } = await db.rpc('bl_auto_one_doc_todo', { p_limit: BOOKINGS_PER_RUN })
      for (const b of (ones as OneDocTodo[] | null) ?? []) {
        if (left() < 10_000) break
        if (waits(b.ff_shipment_id)) continue
        const o = await oneDocOne(db, b, mode).catch((e: unknown) => ({ status: 'error', wrote: false, ref: b.ff_shipment_id, detail: e instanceof Error ? e.message : String(e) }))
        checked++
        if (o.wrote) filled++
        summary.push(`${o.ref}: one document, ${o.status}`)
      }
    }
  } catch (e) {
    fatal = e instanceof Error ? e.message : String(e)
  }
  await db.from('bl_auto_runs').update({ finished_at: new Date().toISOString(), files_read: filesRead, bookings_checked: checked, bookings_filled: filled, summary: summary.slice(0, 60), error: fatal }).eq('id', runId)
  return json({ files: filesRead, bookings: checked, filled, error: fatal })
})

/** Reads one file and records what came of it. */
async function readOne(db: SupabaseClient, f: FileTodo): Promise<{ outcome: string; detail?: string }> {
  const record = async (outcome: string, extra: Record<string, unknown> = {}) => {
    const { error } = await db.from('bl_auto_reads').upsert({ tenant_id: f.tenant_id, ff_shipment_id: f.ff_shipment_id, doc_file_id: f.doc_file_id, slot: f.slot, reader_version: READER_VERSION, outcome, read_by: 'server', created_at: new Date().toISOString(), ...extra }, { onConflict: 'doc_file_id,reader_version' })
    if (error) throw new Error(error.message)
  }
  const isPdf = (f.content_type ?? '').includes('pdf') || /\.pdf$/i.test(f.file_name)
  // marked first: if the server stops this run while the PDF is being read, the file waits an hour instead of stopping every run
  if (isPdf) await record('error', { detail: 'reading started but not finished (the server may have stopped the run)' })
  if (!isPdf) { await record('skipped', { detail: 'not a PDF: read by OCR when the booking is opened' }); return { outcome: 'skipped' } }
  const { data: blob, error: de } = await db.storage.from('ff-doc-files').download(f.storage_path)
  if (de || !blob) { await record('error', { detail: `could not download: ${de?.message ?? 'no file'}` }); return { outcome: 'error', detail: 'download' } }
  const doc = (await getDocumentProxy(new Uint8Array(await blob.arrayBuffer()))) as unknown as PdfDoc
  const lines = await pdfLines(doc)
  if (isScan(lines)) { await record('scanned', { detail: 'a scan: read by OCR when the booking is opened' }); return { outcome: 'scanned' } }

  const { data: ship } = await db.from('ff_shipments').select('booking_type, hbl_no, mbl_no, line_name, carrier_name').eq('id', f.ff_shipment_id).maybeSingle()
  const s = (ship ?? {}) as { booking_type?: string | null; hbl_no?: string | null; mbl_no?: string | null; line_name?: string | null; carrier_name?: string | null }
  const lineKey = (s.line_name || s.carrier_name || '').trim().toUpperCase()
  let extra: Partial<Record<BlField, string[]>> = {}
  if (lineKey) {
    const { data } = await db.from('bl_profiles').select('labels').eq('line_key', lineKey).maybeSingle()
    extra = ((data as { labels?: Partial<Record<BlField, string[]>> } | null)?.labels) ?? {}
  }
  let { read } = parseBl(lines, extra, { blNo: f.slot === 'HBL' ? s.hbl_no : f.slot === 'MBL' ? s.mbl_no : null })
  if (needsOurOcr(read, f.slot, s.booking_type ?? null, await ownOf(db, f.tenant_id))) { await record('needs_ocr', { detail: 'our details are not in the PDF text: read by OCR when the booking is opened' }); return { outcome: 'needs_ocr' } }

  // places a person showed on an earlier BL of the same layout (SQL 1498), read from the PDF's text; a place with no text needs OCR
  if ((f.slot === 'HBL' || f.slot === 'MBL') && read._layout_key) {
    const { data: hints } = await db.from('bl_layout_hints').select('id, layout_key, field, page, x0, y0, x1, y1').eq('slot', f.slot)
    for (const h of ((hints as { id: string; layout_key: string; field: string; page: number; x0: number; y0: number; x1: number; y1: number }[] | null) ?? []).filter((x) => sameLayout(x.layout_key, read._layout_key!))) {
      const t = await textInBox(doc, h.page, { x0: Number(h.x0), y0: Number(h.y0), x1: Number(h.x1), y1: Number(h.y1) })
      if (t.replace(/\s/g, '').length < 3) { await record('needs_ocr', { detail: 'a place shown on this layout has no PDF text: read by OCR when the booking is opened' }); return { outcome: 'needs_ocr' } }
      read = applyShown(read, f.slot, h.field as TeachField, t)
      read._taught = read._taught?.map((x) => (x.field === h.field ? { ...x, hint: h.id } : x))
    }
  }
  read._method = 'text'
  // an SI, HBL draft or MBL draft is kept in bl_auto_reads (only a final HBL or MBL is a BL check)
  if (f.slot !== 'HBL' && f.slot !== 'MBL') { await record('read', { method: 'text', read, detail: null }); return { outcome: 'read' } }
  const { data: saved, error: se } = await db.rpc('bl_auto_save_check', { p_file: f.doc_file_id, p_read: read, p_method: 'text' })
  if (se) { await record('error', { detail: se.message }); return { outcome: 'error', detail: se.message } }
  await record('read', { method: 'text', check_id: (saved as { id: string }).id, detail: null })
  return { outcome: 'read' }
}

/** Whose details an import's BLs must carry: RKS's on an RKS booking, Kinetic's on a Kinetic freight job (SQL 4013). */
const owners = new Map<string, OwnDetails | null>()
async function ownOf(db: SupabaseClient, tenant: string): Promise<OwnDetails | null> {
  if (!owners.has(tenant)) {
    const { data, error } = await db.from('tenants').select('portal_code').eq('id', tenant).maybeSingle()
    if (error) throw new Error(`company of the booking: ${error.message}`)
    owners.set(tenant, ownDetailsOf((data as { portal_code: string | null } | null)?.portal_code))
  }
  return owners.get(tenant) ?? null
}

/** Checks one booking and fills what may be filled. */
async function checkOne(db: SupabaseClient, b: BookingTodo): Promise<{ status: string; wrote: boolean; ref: string }> {
  const [{ data: ship }, { data: boxes }, { data: hc }, second] = await Promise.all([
    db.from('ff_shipments').select(SHIP_COLS).eq('id', b.ff_shipment_id).maybeSingle(),
    db.from('ff_containers').select(BOX_COLS).eq('ff_shipment_id', b.ff_shipment_id).order('created_at'),
    db.from('bl_checks').select('read').eq('id', b.hbl_check_id).maybeSingle(),
    b.second_slot === 'MBL'
      ? db.from('bl_checks').select('read').eq('id', b.mbl_check_id!).maybeSingle()
      : db.from('bl_auto_reads').select('read').eq('id', b.si_read_id!).maybeSingle(),
  ])
  const s = ship as ShipRow | null
  const ref = s?.ref ?? b.ff_shipment_id
  const state = async (status: string, detail: string[], logId: string | null) => {
    const prev = await db.from('bl_auto_state').select('status, detail, log_id').eq('ff_shipment_id', b.ff_shipment_id).maybeSingle()
    const p = prev.data as { status: string; detail: string[]; log_id: string | null } | null
    // a fill stays the booking's last news until something new comes up (the fill itself changes the booking, so it is checked again)
    const keep = status === 'nothing new' && p && (p.status === 'synced' || p.status === 'containers added')
    await db.from('bl_auto_state').upsert({ ff_shipment_id: b.ff_shipment_id, tenant_id: b.tenant_id, pair_key: b.pair_key, second_slot: b.second_slot,
      status: keep ? p!.status : status, detail: keep ? p!.detail : detail, log_id: keep ? p!.log_id : logId, checked_at: new Date().toISOString() }, { onConflict: 'ff_shipment_id' })
  }
  const hbl = (hc as { read: BlRead } | null)?.read; const other = (second.data as { read: BlRead } | null)?.read
  if (!s || s.deleted_at || s.lc_closed || !hbl || !other) { await state('not confirmed', ['the booking or a read is no longer there'], null); return { status: 'skipped', wrote: false, ref } }
  const rows = (boxes as BoxRow[] | null) ?? []
  const d = decide(hbl, other, b.second_slot, s, rows, await ownOf(db, b.tenant_id))
  if (!Object.keys(d.patch).length && !d.ops.length) { await state(d.status, d.detail, null); return { status: d.status, wrote: false, ref } }

  const { data: res, error } = await db.rpc('bl_auto_sync_apply', { p_ff: b.ff_shipment_id, p_patch: d.patch, p_hbl_check: b.hbl_check_id, p_mbl_check: b.mbl_check_id, p_containers_before: rows, p_issues: d.issues })
  if (error) { await state('error', [error.message], null); return { status: 'error', wrote: false, ref } }
  const out = res as { log_id: string; written: Record<string, string>; refused: Record<string, string> }
  const detail = [...d.detail]
  if (Object.keys(out.written).length) detail.push(`filled: ${Object.keys(out.written).join(', ')}`)
  if (Object.keys(out.refused).length) detail.push(`not filled: ${Object.entries(out.refused).map(([k, m]) => `${k} (${m})`).join('; ')}`)
  for (const op of d.ops) {
    const r = op.kind === 'insert'
      ? await db.from('ff_containers').insert({ ff_shipment_id: b.ff_shipment_id, tenant_id: b.tenant_id, ...op.fill })
      : await db.from('ff_containers').update(op.patch).eq('id', op.id).eq('ff_shipment_id', b.ff_shipment_id)
    detail.push(r.error ? `container ${op.no} not written: ${r.error.message}` : `container ${op.no} ${op.kind === 'insert' ? 'added' : 'filled'}`)
  }
  const { data: after } = await db.from('ff_containers').select(BOX_COLS).eq('ff_shipment_id', b.ff_shipment_id).order('created_at')
  await db.from('bl_sync_log').update({ containers_after: after ?? [] }).eq('id', out.log_id)
  await state(d.status, detail, out.log_id)
  return { status: d.status, wrote: true, ref }
}

/** A booking with no read HBL and MBL pair: what its one document (or its HBL and MBL, one a draft) would add, and in 'on' mode the writes. */
async function oneDocOne(db: SupabaseClient, b: OneDocTodo, mode: 'preview' | 'on'): Promise<{ status: string; wrote: boolean; ref: string }> {
  const one = (table: string, id: string | null) => (id ? db.from(table).select('read').eq('id', id).maybeSingle() : Promise.resolve({ data: null }))
  const [{ data: ship }, { data: boxes }, h, m, hd, md] = await Promise.all([
    db.from('ff_shipments').select('id, ref, deleted_at, lc_closed, number_of_containers').eq('id', b.ff_shipment_id).maybeSingle(),
    db.from('ff_containers').select(BOX_COLS).eq('ff_shipment_id', b.ff_shipment_id).order('created_at'),
    one('bl_checks', b.hbl_check_id), one('bl_checks', b.mbl_check_id), one('bl_auto_reads', b.hbl_draft_read_id), one('bl_auto_reads', b.mbl_draft_read_id),
  ])
  const s = ship as { ref: string | null; deleted_at: string | null; lc_closed: boolean | null; number_of_containers: string | null } | null
  const ref = s?.ref ?? b.ff_shipment_id
  const save = async (row: { status: string; docs: string[]; boxes: unknown[]; flags: string[]; detail: string[]; log_id?: string | null }) => {
    const { error } = await db.from('bl_auto_one_doc').upsert({ ff_shipment_id: b.ff_shipment_id, tenant_id: b.tenant_id, source_key: b.source_key, mode, log_id: null, ...row, checked_at: new Date().toISOString() }, { onConflict: 'ff_shipment_id' })
    if (error) throw new Error(error.message)
  }
  if (!s || s.deleted_at || s.lc_closed) { await save({ status: 'nothing new', docs: [], boxes: [], flags: [], detail: ['the booking is closed or deleted'] }); return { status: 'skipped', wrote: false, ref } }
  const readOf = (x: { data: unknown }) => ((x.data as { read?: BlRead } | null)?.read ?? null)
  const reads: Partial<Record<DocSlot, BlRead | null>> = { HBL: readOf(h), MBL: readOf(m), HBL_DRAFT: readOf(hd), MBL_DRAFT: readOf(md) }
  const rows = (boxes as BoxRow[] | null) ?? []
  const d = decideOneDoc(reads, rows, s.number_of_containers)
  if (!d) { await save({ status: 'nothing new', docs: [], boxes: [], flags: [], detail: ['no document with readable text'] }); return { status: 'nothing new', wrote: false, ref } }
  if (mode === 'preview' || !d.ops.length) { await save({ status: d.status, docs: d.from, boxes: d.boxes, flags: d.flags, detail: d.detail }); return { status: d.status, wrote: false, ref } }

  const issues = [
    { area: 'Containers from', text: `the ${d.from.join(' and ').replace(/_DRAFT/g, ' draft')}`, slot: 'both', key: 'one_doc:from' },
    ...d.flags.map((t, i) => ({ area: 'Container on one document only', text: t, slot: 'both', key: `one_doc:${i}` })),
  ]
  const { data: log, error: le } = await db.from('bl_sync_log').insert({ tenant_id: b.tenant_id, ff_shipment_id: b.ff_shipment_id, booking_ref: s.ref, source: 'server', hbl_check_id: b.hbl_check_id, mbl_check_id: b.mbl_check_id,
    before: {}, after: {}, refused: {}, containers_before: rows, issues }).select('id').single()
  if (le) { await save({ status: 'error', docs: d.from, boxes: d.boxes, flags: d.flags, detail: [`not written: ${le.message}`] }); return { status: 'error', wrote: false, ref } }
  const detail: string[] = []
  let wrote = false
  for (const op of d.ops) {
    const r = op.kind === 'insert'
      ? await db.from('ff_containers').insert({ ff_shipment_id: b.ff_shipment_id, tenant_id: b.tenant_id, ...op.fill })
      : await db.from('ff_containers').update(op.patch).eq('id', op.id).eq('ff_shipment_id', b.ff_shipment_id)
    if (!r.error) wrote = true
    detail.push(r.error ? `container ${op.no} not written: ${r.error.message}` : `container ${op.no} ${op.kind === 'insert' || !rows.find((x) => x.id === (op as { id?: string }).id)?.container_no ? 'added' : 'empty details filled'}`)
  }
  const { data: after } = await db.from('ff_containers').select(BOX_COLS).eq('ff_shipment_id', b.ff_shipment_id).order('created_at')
  const logId = (log as { id: string }).id
  await db.from('bl_sync_log').update({ containers_after: after ?? [] }).eq('id', logId)
  await save({ status: wrote ? 'containers added' : 'error', docs: d.from, boxes: d.boxes, flags: d.flags, detail: [...detail, ...d.detail.filter((x) => x.startsWith('Container on one document only'))], log_id: logId })
  return { status: wrote ? 'containers added' : 'error', wrote, ref }
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
async function selftest(): Promise<{ version: number; source: string; reading: string }> {
  let source: string
  try { source = hex(await crypto.subtle.digest('SHA-256', await Deno.readFile(new URL(import.meta.url)))) } catch (e) { source = `unreadable: ${e instanceof Error ? e.message : String(e)}` }
  const it = (x: number, y: number, str: string) => ({ str, transform: [1, 0, 0, 1, x, y], width: str.length * 5 })
  const h = parseBl(linesFromItems([it(40, 800, 'SHİPPER'), it(40, 788, 'ACME EXPORTS PVT LTD'), it(320, 800, 'B/L NO: RKSHBL7'), it(40, 760, 'CONSIGNEE'), it(40, 748, 'BRIGHT IMPORTS LLP'),
    it(40, 640, 'OCEAN VESSEL'), it(200, 640, 'VOYAGE NO'), it(320, 640, 'PORT OF LOADING'), it(40, 628, 'MSC ANNA'), it(200, 628, '412W'), it(320, 628, 'NHAVA SHEVA, INDIA'),
    it(40, 600, 'MSCU1234566 SEAL: ML778899 40HC 600 CARTONS 26.100,000 KGS'), it(40, 560, 'FREIGHT PREPAID  HS CODE: 0306.17  SAID TO CONTAIN FROZEN SHRIMP'), it(40, 400, 'REMARK TGHU3970206')], 1)).read
  const d = decide(h, { ...h, bl_no: 'MEDU1' }, 'MBL', { id: 'x', tenant_id: 't', ref: 'R', booking_type: 'Export', shipper: 'Acme Exports', consignee: 'Bright Imports' } as ShipRow, [])
  const { _layout, _text, ...rest } = h
  return { version: READER_VERSION, source, reading: hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify({ rest, textLen: _text?.length, layoutLen: _layout?.length, d: [d.status, d.patch, d.ops] })))) }
}
