/**
 * 18 Dec (Siddharth): once the HBL and MBL are checked and nothing disagrees, "pull the data and fill in the booking details like container
 * infos and other things, cargo details etc", and "sync all data from the mbl hbl once checked into the bookings" (the backfill).
 *
 * The plan (what disagrees, what could not be confirmed, what would be filled) is blSyncPlan.ts. This file writes it:
 *   1. the booking fields, through bl_sync_apply (SQL 1370): only EMPTY fields, each logged with its value before and after in bl_sync_log;
 *   2. Container info, through fillContainersFromBls: containers on both BLs that agree, only empty seal, type, packages and weights;
 *   3. the Container info rows after the fill go back on the same log row, so the log holds the before and after of everything written.
 */
import { supabase } from './supabaseClient'
import { fillContainersFromBls, type FillResult } from './blRules'
import type { DocFile } from './ffDocs'
import { runBlCheck, type BlCheck } from './blReader'
import { planBlSync, SYNC_FIELDS, SYNC_LABEL, type BookingNow, type Issue, type SyncPlan, type UseBl } from './blSyncPlan'
import { RKS_DETAILS } from './blOwnDetails'
import type { BookingFacts } from './blCompare'
import type { BlRead } from './blParse'
import { shownNo } from './containerSlots'
import { READER_VERSION } from './blParse'
import { useAuthStore } from '../store/useAuthStore'
import { BL_FILE_SLOTS, pickBl, slotWord } from './blPick'

export interface SyncOutcome { written: Record<string, string>; refused: Record<string, string>; fill: FillResult | null; error: string | null; nothing: boolean }

const BOX_COLS = 'container_no, size_type, seal_no, packages, net_weight_kg, gross_weight_kg'

/** The booking's current values of the fields the BLs can fill. */
export async function bookingNow(ffId: string): Promise<BookingNow> {
  const { data } = await supabase.from('ff_shipments').select(SYNC_FIELDS.join(', ')).eq('id', ffId).maybeSingle()
  return (data as BookingNow | null) ?? {}
}

async function boxes(ffId: string) {
  const { data } = await supabase.from('ff_containers').select(BOX_COLS).eq('ff_shipment_id', ffId).order('created_at')
  return (data as Record<string, unknown>[] | null) ?? []
}

/** Would the fill write anything? (Avoids a log row every time the Documents tab opens.) */
export async function hasSomethingToSync(ffId: string, hbl: BlRead, mbl: BlRead, plan: SyncPlan): Promise<boolean> {
  if (Object.keys(plan.patch).length) return true
  const dry = await fillContainersFromBls(ffId, hbl, mbl, true)
  return dry.filled.length + dry.updated.length > 0
}

/** Fills the booking from its HBL and MBL as the plan says. source: auto (clean), manual (Fill anyway), backfill (Check and sync all). */
const autoDone = new Map<string, Promise<SyncOutcome>>()
export async function applyBlSync(ffId: string, hbl: BlCheck, mbl: BlCheck, plan: SyncPlan, source: 'auto' | 'manual' | 'backfill'): Promise<SyncOutcome> {
  // 19 Dec: the fill runs by itself from the Documents tab and the BL check card; one pair of reads is filled once
  if (source === 'auto') {
    const key = `${ffId}:${hbl.id}:${mbl.id}`
    const had = autoDone.get(key)
    if (had) return had.then((o) => ({ ...o, nothing: true }))
    const p = applyNow(ffId, hbl, mbl, plan, source)
    autoDone.set(key, p)
    return p
  }
  return applyNow(ffId, hbl, mbl, plan, source)
}
async function applyNow(ffId: string, hbl: BlCheck, mbl: BlCheck, plan: SyncPlan, source: 'auto' | 'manual' | 'backfill'): Promise<SyncOutcome> {
  const before = await boxes(ffId)
  const issues: Issue[] | null = source === 'manual' ? plan.unconfirmed : null
  const { data, error } = await supabase.rpc('bl_sync_apply', {
    p_ff: ffId, p_patch: plan.patch, p_source: source, p_hbl_check: hbl.id, p_mbl_check: mbl.id, p_containers_before: before, p_issues: issues,
  })
  if (error) return { written: {}, refused: {}, fill: null, error: error.message, nothing: false }
  const res = data as { log_id: string; written: Record<string, string>; refused: Record<string, string> }
  const fill = await fillContainersFromBls(ffId, hbl.read, mbl.read)
  const after = await boxes(ffId)
  await supabase.from('bl_sync_log').update({ containers_after: after }).eq('id', res.log_id)
  const nothing = !Object.keys(res.written).length && !fill.filled.length && !fill.updated.length
  return { written: res.written, refused: res.refused, fill, error: fill.error, nothing }
}

/** One line on what was filled, for the card and the backfill list. */
export function outcomeText(o: SyncOutcome): string {
  const w = Object.keys(o.written).map((k) => SYNC_LABEL[k as keyof typeof SYNC_LABEL] ?? k)
  const parts: string[] = []
  if (w.length) parts.push(`filled ${w.join(', ')}`)
  if (o.fill?.filled.length) parts.push(`added containers ${o.fill.filled.join(', ')}`)
  if (o.fill?.updated.length) parts.push(`filled empty seal, type, packages or weights on ${o.fill.updated.join(', ')}`)
  if (Object.keys(o.refused).length) parts.push(`not filled: ${Object.entries(o.refused).map(([k, m]) => `${SYNC_LABEL[k as keyof typeof SYNC_LABEL] ?? k} (${m})`).join('; ')}`)
  if (o.fill?.held.length) parts.push(`containers left alone: ${o.fill.held.map((a) => a.no).join(', ')}`)
  if (o.error) parts.push(`stopped: ${o.error}`)
  return parts.join('; ') || 'nothing new to fill'
}

interface ShipRow {
  id: string; ref: string | null; booking_type: string | null; hbl_no: string | null; mbl_no: string | null; shipper: string | null; consignee: string | null
  notify_party: string | null; vessel_name: string | null; voyage_no: string | null; port_of_loading: string | null; origin: string | null; destination: string | null
  fpod: string | null; packages: string | null; gross_weight_kg: string | null; net_weight_kg: number | null; hbl_freight_terms: string | null; mbl_freight_terms: string | null
  line_name: string | null; carrier_name: string | null
}
const SHIP_COLS = 'id, ref, booking_type, hbl_no, mbl_no, shipper, consignee, notify_party, vessel_name, voyage_no, port_of_loading, origin, destination, fpod, packages, gross_weight_kg, net_weight_kg, hbl_freight_terms, mbl_freight_terms, line_name, carrier_name'

function factsOf(s: ShipRow, rows: Record<string, unknown>[]): BookingFacts {
  return {
    hblNo: s.hbl_no, mblNo: s.mbl_no, shipper: s.shipper, consignee: s.consignee, notifyParty: s.notify_party, vessel: s.vessel_name, voyage: s.voyage_no,
    pol: s.port_of_loading || s.origin, pod: s.destination, fpod: s.fpod, packages: s.packages, grossKg: s.gross_weight_kg, netKg: s.net_weight_kg,
    freightTerms: { HBL: s.hbl_freight_terms, MBL: s.mbl_freight_terms }, bookingType: s.booking_type === 'Import' || s.booking_type === 'Export' ? s.booking_type : null,
    containers: rows.map((c) => ({ no: shownNo(c.container_no as string | null), seal: c.seal_no as string | null, packages: c.packages as string | null, gross_kg: c.gross_weight_kg as number | null, net_kg: c.net_weight_kg as number | null, type: c.size_type as string | null })),
  }
}

export interface BackfillRow { id: string; ref: string; status: 'synced' | 'nothing new' | 'checked' | 'discrepancies' | 'not confirmed' | 'could not read' | 'error' | 'stopped'; detail: string[]; filesKey?: string }

/**
 * 19 Dec (Ameya's screenshot: 13 bookings "could not read: no HBL file" though every one has its HBL). The server answers for the company
 * last picked in ANY tab (auth_tenant_id reads profiles.active_tenant_id), so when another tab switches company part way through, the
 * reads come back empty. Before each booking the run checks the server still answers for this tab's company, and stops with that reason.
 */
export const SWITCHED = 'The company was switched in another tab, so the check stopped here instead of reading the wrong company. It carries on when RKS is open again.'
export async function companyStillOurs(): Promise<string | null> {
  const want = useAuthStore.getState().activeCompanyId
  if (!want) return null
  const { data, error } = await supabase.rpc('auth_tenant_id')
  if (error || !data) return null
  return data !== want ? SWITCHED : null
}

/**
 * Check and sync all (Settings > Documents > BL check rules, Admin): every booking with a current HBL and MBL (19 Dec: or their drafts, or
 * the SI in place of the MBL) is read again (quietly: no
 * mail or bell), checked, and filled when clean. Bookings that disagree are listed with what differs; nothing is written to them.
 */
export async function backfillAll(rks: boolean, onRow: (r: BackfillRow, i: number, n: number) => void, onProgress?: (m: string) => void, opts?: { staleOnly?: boolean; source?: 'auto' | 'backfill'; skip?: Set<string>; guard?: () => Promise<string | null> }): Promise<BackfillRow[]> {
  const guard = opts?.guard ?? companyStillOurs
  const stop = (msg: string): BackfillRow[] => { const r: BackfillRow = { id: 'stopped', ref: 'Stopped', status: 'stopped', detail: [msg] }; onRow(r, 0, 1); return [r] }
  const first = await guard()
  if (first) return stop(first)
  // 19 Dec (Ameya): the final HBL, else its draft, against the final MBL, else its draft, else the SI (blPick.ts)
  const { data: files } = await supabase.from('ff_doc_files').select('id, ff_shipment_id, slot, version').in('slot', [...BL_FILE_SLOTS]).is('deleted_at', null).neq('status', 'Superseded')
  const rowsF = (files as { id: string; ff_shipment_id: string; slot: string; version: number }[] | null) ?? []
  const by = new Map<string, typeof rowsF>()
  for (const f of rowsF) by.set(f.ff_shipment_id, [...(by.get(f.ff_shipment_id) ?? []), f])
  const picks = new Map([...by].map(([id, fs]) => [id, pickBl(fs)]))
  let ids = [...picks].filter(([, p]) => p.HBL && p.MBL).map(([id]) => id)
  const keyOf = (id: string) => `${picks.get(id)?.HBL?.id ?? ''}:${picks.get(id)?.MBL?.id ?? ''}`
  // 19 Dec (runs every 20 seconds): a booking whose same HBL and MBL could not be read or filled lately is not tried again each time
  if (opts?.skip?.size) ids = ids.filter((id) => !opts.skip!.has(`${id}:${keyOf(id)}`))
  // 19 Dec (automatic sync): only bookings whose current HBL or MBL has no read by this reader yet
  if (opts?.staleOnly && ids.length) {
    const { data: cs } = await supabase.from('bl_checks').select('doc_file_id, v:read->_v').in('doc_file_id', ids.flatMap((id) => [picks.get(id)?.HBL?.id ?? '', picks.get(id)?.MBL?.id ?? '']))
    const fresh = new Set(((cs as { doc_file_id: string; v: number | null }[] | null) ?? []).filter((c) => Number(c.v ?? 0) >= READER_VERSION).map((c) => c.doc_file_id))
    ids = ids.filter((id) => !(fresh.has(picks.get(id)?.HBL?.id ?? '') && fresh.has(picks.get(id)?.MBL?.id ?? '')))
  }
  if (!ids.length) return []
  const { data: ships } = await supabase.from('ff_shipments').select(SHIP_COLS).in('id', ids).is('deleted_at', null).order('ref')
  const list = (ships as ShipRow[] | null) ?? []
  const out: BackfillRow[] = []
  for (const [i, s] of list.entries()) {
    const ref = s.ref ?? s.id
    const before = await guard()
    if (before) { const r: BackfillRow = { id: 'stopped', ref: 'Stopped', status: 'stopped', detail: [before] }; out.push(r); onRow(r, i, list.length); break }
    const row = await oneBooking(s, rks, (m) => onProgress?.(`${ref}: ${m}`), opts?.source ?? 'backfill').catch((e: unknown): BackfillRow => ({ id: s.id, ref, status: 'error', detail: [e instanceof Error ? e.message : String(e)] }))
    // a file that was there a moment ago and now is not: check the company again before saying the booking has no file
    if (row.status !== 'synced' && row.status !== 'nothing new' && row.status !== 'checked' && row.status !== 'discrepancies' && row.status !== 'not confirmed') {
      const after = await guard()
      if (after) { const r: BackfillRow = { id: 'stopped', ref: 'Stopped', status: 'stopped', detail: [after] }; out.push(r); onRow(r, i, list.length); break }
    }
    row.filesKey = keyOf(s.id)
    out.push(row); onRow(row, i, list.length)
  }
  return out
}

async function oneBooking(s: ShipRow, rks: boolean, onProgress: (m: string) => void, source: 'auto' | 'backfill' = 'backfill'): Promise<BackfillRow> {
  const ref = s.ref ?? s.id
  const { data: fd } = await supabase.from('ff_doc_files')
    .select('id, slot, version, kind, status, visible_to_portal, approved_at, approved_by_name, file_name, content_type, size_bytes, storage_path, doc_number, revision, locked, payload, uploaded_by_name, uploaded_at')
    .eq('ff_shipment_id', s.id).in('slot', [...BL_FILE_SLOTS]).is('deleted_at', null)
  const pick = pickBl((fd as DocFile[] | null) ?? [])
  const ship = { lineName: s.line_name ?? '', carrierName: s.carrier_name ?? '', hblNo: s.hbl_no ?? '', mblNo: s.mbl_no ?? '', bookingType: s.booking_type === 'Import' || s.booking_type === 'Export' ? (s.booking_type as 'Import' | 'Export') : null }
  const reads: Partial<Record<'HBL' | 'MBL', BlCheck>> = {}
  for (const side of ['HBL', 'MBL'] as const) {
    const file = pick[side]
    if (!file) return { id: s.id, ref, status: 'could not read', detail: [side === 'HBL' ? 'no HBL or HBL draft file' : 'no MBL, MBL draft or SI file'] }
    const w = slotWord(file.slot)
    const r = await runBlCheck(file, ship, onProgress, { quiet: true })
    if (r.error || !r.check) return { id: s.id, ref, status: 'could not read', detail: [`${w}: ${r.error ?? 'not saved'}`] }
    if (r.check.read._scanned) return { id: s.id, ref, status: 'could not read', detail: [`${w} is a scan with no readable text`] }
    reads[side] = r.check
  }
  const h = reads.HBL!; const m = reads.MBL!
  const pair = `${slotWord(pick.HBL!.slot)} against ${slotWord(pick.MBL!.slot)}`
  const rows = await boxes(s.id)
  const plan = planBlSync(h.read, m.read, factsOf(s, rows), await bookingNow(s.id), rks ? RKS_DETAILS : null, { finals: pick.finals, against: pick.against })
  if (plan.issues.length) return { id: s.id, ref, status: 'discrepancies', detail: [`checked ${pair}`, ...plan.issues.map((x) => `${x.area}: ${x.text}`)] }
  if (plan.unconfirmed.length) return { id: s.id, ref, status: 'not confirmed', detail: [`checked ${pair}`, ...plan.unconfirmed.map((x) => `${x.area}: ${x.text}`)] }
  // drafts (or a draft with a final) are checked but never fill the booking: that waits for the finals
  if (!plan.fillable) return { id: s.id, ref, status: 'checked', detail: [`${pair}: nothing disagrees. The booking is filled once the finals are in.`] }
  if (!(await hasSomethingToSync(s.id, h.read, m.read, plan))) return { id: s.id, ref, status: 'nothing new', detail: ['the booking already has everything the BLs give'] }
  const o = await applyBlSync(s.id, h, m, plan, source)
  return { id: s.id, ref, status: o.error ? 'error' : 'synced', detail: [outcomeText(o)] }
}

/** The last fill of this booking from its BLs, for the card. */
export async function lastSync(ffId: string): Promise<{ source: string; after: Record<string, string>; refused: Record<string, string>; created_by_name: string | null; created_at: string } | null> {
  const { data } = await supabase.from('bl_sync_log').select('source, after, refused, created_by_name, created_at').eq('ff_shipment_id', ffId).order('created_at', { ascending: false }).limit(1).maybeSingle()
  return (data as never) ?? null
}


/**
 * 19 Dec (Siddharth: "an option to solve it"): the BL is right and the booking is wrong, so the BL's value goes on the booking (or on one
 * container's seal). bl_use_value (SQL 1499) changes that one field, logs it before and after in bl_sync_log (source use_bl), and every
 * booking guard still runs as the person. Returns the line to show, or an error.
 */
export async function takeBlValue(ffId: string, use: UseBl, checkId: string | null): Promise<{ msg?: string; error?: string }> {
  const { data, error } = await supabase.rpc('bl_use_value', { p_ff: ffId, p_field: use.field, p_value: use.value, p_container: use.container ?? null, p_check: checkId })
  if (error) return { error: error.message }
  const before = (data as { before: string | null } | null)?.before
  const what = use.field === 'seal_no' ? `Seal of ${use.container}` : SYNC_LABEL[use.field as keyof typeof SYNC_LABEL] ?? use.field
  return { msg: `${what} changed from ${before?.trim() ? before : '(empty)'} to ${use.value}, as the BL says. The change is logged.` }
}

/**
 * 19 Dec (Siddharth: "the sync should be automatic"; Ameya: "it should always run automatically in 20 seconds"). In the background, in
 * the browser of anyone at RKS who can use Check BL: 20 seconds after RKS opens and every 20 seconds after that (BlAutoSync.tsx), every
 * booking whose HBL or MBL has no read by the current reader is read again and the clean ones filled (logged as 'auto').
 *   - One browser at a time: bl_auto_claim (SQL 1620) gives this browser the turn for 3 minutes and is renewed before each booking, so two
 *     people with RKS open never read the same BLs. A browser without the turn does nothing but that one call.
 *   - No loop: a booking whose same files could not be read or filled is noted (bl_auto_tried) and left for 6 hours.
 *   - Before SQL 1620 is on the database, bl_auto_claim does not exist and nothing runs.
 * The last run that did something is kept on this browser for Settings > Documents.
 */
export const AUTO_KEY = 'bl.autoSync.last'
export interface AutoRun { at: string; rows: BackfillRow[]; done: boolean }
let autoRunning = false
const LEASE_SECS = 180
export async function autoSyncStale(rks: boolean): Promise<AutoRun | null> {
  if (autoRunning) return null
  autoRunning = true
  let held = false
  try {
    const claim = await supabase.rpc('bl_auto_claim', { p_secs: LEASE_SECS })
    if (claim.error || claim.data !== true) return null
    held = true
    const run: AutoRun = { at: new Date().toISOString(), rows: [], done: false }
    const save = () => { try { localStorage.setItem(AUTO_KEY, JSON.stringify(run)) } catch { /* private mode */ } }
    const { data: tries } = await supabase.rpc('bl_auto_recent_tries', { p_version: READER_VERSION, p_hours: 6 })
    const skip = new Set(((tries as { ff_shipment_id: string; files_key: string }[] | null) ?? []).map((t) => `${t.ff_shipment_id}:${t.files_key}`))
    const guard = async (): Promise<string | null> => {
      const sw = await companyStillOurs()
      if (sw) return sw
      const again = await supabase.rpc('bl_auto_claim', { p_secs: LEASE_SECS })
      return again.error || again.data !== true ? 'Another browser took over the automatic check.' : null
    }
    await backfillAll(rks, (r) => {
      run.rows.push(r); save()
      if (r.status !== 'synced' && r.status !== 'nothing new' && r.status !== 'checked' && r.status !== 'stopped' && r.filesKey) {
        void supabase.rpc('bl_auto_tried', { p_ff: r.id, p_files_key: r.filesKey, p_version: READER_VERSION, p_outcome: r.status, p_detail: r.detail.join('; ') })
      }
    }, undefined, { staleOnly: true, source: 'auto', skip, guard })
    run.done = !run.rows.some((r) => r.status === 'stopped')
    if (run.rows.length) save()
    try { localStorage.setItem(`${AUTO_KEY}.checked`, run.at) } catch { /* private mode */ }
    return run
  } finally {
    if (held) await supabase.rpc('bl_auto_release').then(() => undefined, () => undefined)
    autoRunning = false
  }
}
export function lastAutoCheck(): string | null { try { return localStorage.getItem(`${AUTO_KEY}.checked`) } catch { return null } }
export function lastAutoRun(): AutoRun | null {
  try { const v = localStorage.getItem(AUTO_KEY); return v ? (JSON.parse(v) as AutoRun) : null } catch { return null }
}
