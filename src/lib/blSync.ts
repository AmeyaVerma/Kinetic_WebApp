/**
 * 18 Dec (Siddharth): once the HBL and MBL are checked and nothing disagrees, "pull the data and fill in the booking details like container
 * infos and other things, cargo details etc", and "sync all data from the mbl hbl once checked into the bookings" (the backfill).
 *
 * The plan (what disagrees, what could not be confirmed, what would be filled) is blSyncPlan.ts. This file writes it:
 *   1. the booking fields, through bl_sync_apply (SQL 1370): only EMPTY fields, each logged with its value before and after in bl_sync_log;
 *   2. Container info, through fillContainersFromBls: containers printed anywhere on both documents, only empty seal, type, packages and weights;
 *   3. the Container info rows after the fill go back on the same log row, so the log holds the before and after of everything written.
 */
import { supabase } from './supabaseClient'
import { fillContainersFromBls, type FillResult } from './blRules'
import type { DocFile } from './ffDocs'
import { runBlCheck, type BlCheck } from './blReader'
import { OTHER_SHIPMENT, planBlSync, SYNC_FIELDS, SYNC_LABEL, type BookingNow, type Issue, type SyncPlan, type UseBl } from './blSyncPlan'
import { ownBlDetails } from './blOwn'
import type { BookingFacts } from './blCompare'
import type { BlRead } from './blParse'
import { shownNo } from './containerSlots'
import { READER_VERSION } from './blParse'

export interface SyncOutcome { written: Record<string, string>; refused: Record<string, string>; fill: FillResult | null; error: string | null; nothing: boolean }

const BOX_COLS = 'container_no, size_type, seal_no, packages, net_weight_kg, gross_weight_kg, tare_kg'

/** The booking's current values of the fields the BLs can fill. */
export async function bookingNow(ffId: string): Promise<BookingNow> {
  const { data } = await supabase.from('ff_shipments').select(SYNC_FIELDS.join(', ')).eq('id', ffId).maybeSingle()
  return (data as BookingNow | null) ?? {}
}

async function boxes(ffId: string) {
  const { data } = await supabase.from('ff_containers').select(BOX_COLS).eq('ff_shipment_id', ffId).order('created_at').order('id')
  return (data as Record<string, unknown>[] | null) ?? []
}

/** Would the fill write anything? (Avoids a log row every time the Documents tab opens.) */
export async function hasSomethingToSync(ffId: string, hbl: BlRead, second: BlRead, plan: SyncPlan): Promise<boolean> {
  if (Object.keys(plan.patch).length) return true
  return containersToAdd(ffId, hbl, second)
}

/**
 * The second document the HBL is checked against: the MBL's check, or (19 Dec) the SI's read when the booking has an SI and no MBL
 * (id null, key the SI file's id and the reader's version).
 */
/** kr/149: "Take the containers anyway", on a BL that looks like another shipment. Only Container info; with no second BL the HBL's own containers. */
export const takeContainers = (ffId: string, hbl: BlCheck, second: SecondDoc | null, plan: SyncPlan | null): Promise<SyncOutcome> =>
  applyBlSync(ffId, hbl, second ?? { id: null, read: hbl.read }, plan ?? { issues: [{ area: 'HBL', text: OTHER_SHIPMENT, slot: 'HBL' }], unconfirmed: [], notes: [], other: true, patch: {}, ready: false }, 'manual', { containersOnly: true })

export interface SecondDoc { id: string | null; read: BlRead; key?: string }

/**
 * Fills the booking from its HBL and MBL (or SI) as the plan says. source: auto (clean), manual (Fill anyway), backfill (Check and sync all).
 * containersOnly (19 Dec, Ameya: "add containers found anywhere on both BLs"): something on the booking disagrees, so no booking field is
 * filled, but the containers printed on both documents still go into Container info (logged the same way, with the discrepancies).
 */
const autoDone = new Map<string, Promise<SyncOutcome>>()
export async function applyBlSync(ffId: string, hbl: BlCheck, second: SecondDoc, plan: SyncPlan, source: 'auto' | 'manual' | 'backfill', opts?: { containersOnly?: boolean }): Promise<SyncOutcome> {
  const use = opts?.containersOnly ? { ...plan, patch: {} } : plan
  // 19 Dec: the fill runs by itself from the Documents tab and the BL check card; one pair of reads is filled once
  if (source === 'auto') {
    const key = `${ffId}:${hbl.id}:${second.id ?? second.key ?? ''}:${opts?.containersOnly ? 'c' : 'all'}`
    const had = autoDone.get(key)
    if (had) return had.then((o) => ({ ...o, nothing: true }))
    const p = applyNow(ffId, hbl, second, use, source, opts?.containersOnly ? plan.issues : null)
    autoDone.set(key, p)
    return p
  }
  return applyNow(ffId, hbl, second, use, source, opts?.containersOnly ? plan.issues : source === 'manual' ? plan.unconfirmed : null)
}
async function applyNow(ffId: string, hbl: BlCheck, second: SecondDoc, plan: SyncPlan, source: 'auto' | 'manual' | 'backfill', issues: Issue[] | null): Promise<SyncOutcome> {
  const before = await boxes(ffId)
  const { data, error } = await supabase.rpc('bl_sync_apply', {
    p_ff: ffId, p_patch: plan.patch, p_source: source, p_hbl_check: hbl.id, p_mbl_check: second.id, p_containers_before: before, p_issues: issues,
  })
  if (error) return { written: {}, refused: {}, fill: null, error: error.message, nothing: false }
  const res = data as { log_id: string; written: Record<string, string>; refused: Record<string, string> }
  const fill = await fillContainersFromBls(ffId, hbl.read, second.read)
  const after = await boxes(ffId)
  await supabase.from('bl_sync_log').update({ containers_after: after }).eq('id', res.log_id)
  const nothing = !Object.keys(res.written).length && !fill.filled.length && !fill.updated.length
  return { written: res.written, refused: res.refused, fill, error: fill.error, nothing }
}

/** 19 Dec: would the containers printed on both documents add or fill anything in Container info? */
export async function containersToAdd(ffId: string, hbl: BlRead, second: BlRead): Promise<boolean> {
  const dry = await fillContainersFromBls(ffId, hbl, second, true)
  return dry.filled.length + dry.updated.length > 0
}

/** One line on what was filled, for the card and the backfill list. */
export function outcomeText(o: SyncOutcome): string {
  const w = Object.keys(o.written).map((k) => SYNC_LABEL[k as keyof typeof SYNC_LABEL] ?? k)
  const parts: string[] = []
  if (w.length) parts.push(`filled ${w.join(', ')}`)
  if (o.fill?.filled.length) parts.push(`added containers ${o.fill.filled.join(', ')}`)
  if (o.fill?.updated.length) parts.push(`filled empty seal, type, packages or weights on ${o.fill.updated.join(', ')}`)
  if (Object.keys(o.refused).length) parts.push(`not filled: ${Object.entries(o.refused).map(([k, m]) => `${SYNC_LABEL[k as keyof typeof SYNC_LABEL] ?? k} (${m})`).join('; ')}`)
  if (o.fill?.held.length) parts.push(`containers not added or details left empty: ${o.fill.held.map((a) => a.no).join(', ')}`)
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

export interface BackfillRow { id: string; ref: string; status: 'synced' | 'nothing new' | 'discrepancies' | 'not confirmed' | 'could not read' | 'error'; detail: string[] }

/**
 * Check and sync all (Settings > Documents > BL check rules, Admin): every booking with a current HBL and MBL is read again (quietly: no
 * mail or bell), checked, and filled when clean. Bookings that disagree are listed with what differs; nothing is written to them.
 */
export async function backfillAll(onRow: (r: BackfillRow, i: number, n: number) => void, onProgress?: (m: string) => void, opts?: { staleOnly?: boolean; source?: 'auto' | 'backfill' }): Promise<BackfillRow[]> {
  const { data: files } = await supabase.from('ff_doc_files').select('id, ff_shipment_id, slot, version').in('slot', ['HBL', 'MBL']).is('deleted_at', null).neq('status', 'Superseded')
  const rowsF = (files as { id: string; ff_shipment_id: string; slot: string; version: number }[] | null) ?? []
  const by = new Map<string, Set<string>>()
  for (const f of rowsF) by.set(f.ff_shipment_id, (by.get(f.ff_shipment_id) ?? new Set()).add(f.slot))
  let ids = [...by].filter(([, s]) => s.has('HBL') && s.has('MBL')).map(([id]) => id)
  // 19 Dec (automatic sync): only bookings whose current HBL or MBL has no read by this reader yet
  if (opts?.staleOnly && ids.length) {
    const latest = new Map<string, string>()
    for (const f of [...rowsF].sort((a, b) => a.version - b.version)) if (ids.includes(f.ff_shipment_id)) latest.set(`${f.ff_shipment_id}:${f.slot}`, f.id)
    const { data: cs } = await supabase.from('bl_checks').select('doc_file_id, v:read->_v').in('doc_file_id', [...latest.values()])
    const fresh = new Set(((cs as { doc_file_id: string; v: number | null }[] | null) ?? []).filter((c) => Number(c.v ?? 0) >= READER_VERSION).map((c) => c.doc_file_id))
    ids = ids.filter((id) => !(fresh.has(latest.get(`${id}:HBL`) ?? '') && fresh.has(latest.get(`${id}:MBL`) ?? '')))
  }
  if (!ids.length) return []
  const { data: ships } = await supabase.from('ff_shipments').select(SHIP_COLS).in('id', ids).is('deleted_at', null).order('ref')
  const list = (ships as ShipRow[] | null) ?? []
  const out: BackfillRow[] = []
  for (const [i, s] of list.entries()) {
    const ref = s.ref ?? s.id
    const row = await oneBooking(s, (m) => onProgress?.(`${ref}: ${m}`), opts?.source ?? 'backfill').catch((e: unknown): BackfillRow => ({ id: s.id, ref, status: 'error', detail: [e instanceof Error ? e.message : String(e)] }))
    out.push(row); onRow(row, i, list.length)
  }
  return out
}

async function oneBooking(s: ShipRow, onProgress: (m: string) => void, source: 'auto' | 'backfill' = 'backfill'): Promise<BackfillRow> {
  const ref = s.ref ?? s.id
  const { data: fd } = await supabase.from('ff_doc_files')
    .select('id, slot, version, kind, status, visible_to_portal, approved_at, approved_by_name, file_name, content_type, size_bytes, storage_path, doc_number, revision, locked, payload, uploaded_by_name, uploaded_at')
    .eq('ff_shipment_id', s.id).in('slot', ['HBL', 'MBL']).is('deleted_at', null)
  const files = (fd as DocFile[] | null) ?? []
  const latest = (slot: 'HBL' | 'MBL'): DocFile | undefined => files.filter((x) => x.slot === slot && x.status !== 'Superseded').sort((a, b) => b.version - a.version)[0]
  const ship = { lineName: s.line_name ?? '', carrierName: s.carrier_name ?? '', hblNo: s.hbl_no ?? '', mblNo: s.mbl_no ?? '', bookingType: s.booking_type === 'Import' || s.booking_type === 'Export' ? (s.booking_type as 'Import' | 'Export') : null }
  const reads: Partial<Record<'HBL' | 'MBL', BlCheck>> = {}
  for (const slot of ['HBL', 'MBL'] as const) {
    const file = latest(slot)
    if (!file) return { id: s.id, ref, status: 'could not read', detail: [`no ${slot} file`] }
    const r = await runBlCheck(file, ship, onProgress, { quiet: true })
    if (r.error || !r.check) return { id: s.id, ref, status: 'could not read', detail: [`${slot}: ${r.error ?? 'not saved'}`] }
    if (r.check.read._scanned) return { id: s.id, ref, status: 'could not read', detail: [`${slot} is a scan with no readable text`] }
    reads[slot] = r.check
  }
  const h = reads.HBL!; const m = reads.MBL!
  const rows = await boxes(s.id)
  const plan = planBlSync(h.read, m.read, factsOf(s, rows), await bookingNow(s.id), ownBlDetails())
  if (plan.other) return { id: s.id, ref, status: 'discrepancies', detail: [OTHER_SHIPMENT, ...plan.issues.map((x) => `${x.area}: ${x.text}`)] }
  // 19 Dec: containers printed on both BLs go into Container info even when something else disagrees
  const boxesOnly = async (): Promise<string[]> => {
    if (!(await containersToAdd(s.id, h.read, m.read))) return []
    const o = await applyBlSync(s.id, h, m, plan, source, { containersOnly: true })
    return [`Container info: ${outcomeText(o)}`]
  }
  if (plan.issues.length) return { id: s.id, ref, status: 'discrepancies', detail: [...plan.issues.map((x) => `${x.area}: ${x.text}`), ...(await boxesOnly())] }
  if (plan.unconfirmed.length) return { id: s.id, ref, status: 'not confirmed', detail: [...plan.unconfirmed.map((x) => `${x.area}: ${x.text}`), ...(await boxesOnly())] }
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
 * 19 Dec (Siddharth: "the sync should be automatic"): in the background, once a session, an Admin's browser reads again every booking whose
 * HBL or MBL has no read by the current reader, and fills the clean ones (the same steps as Check and sync all, logged as 'auto'). The
 * result is kept on this browser for Settings > Documents. New uploads are read at once on upload, and a booking's Documents tab reads its
 * own BLs when opened, so this only catches up after the reader improves.
 */
export const AUTO_KEY = 'bl.autoSync.last'
export interface AutoRun { at: string; rows: BackfillRow[]; done: boolean }
let autoRunning = false
export async function autoSyncStale(): Promise<AutoRun | null> {
  if (autoRunning) return null
  autoRunning = true
  const run: AutoRun = { at: new Date().toISOString(), rows: [], done: false }
  const save = () => { try { localStorage.setItem(AUTO_KEY, JSON.stringify(run)) } catch { /* private mode */ } }
  try {
    await backfillAll((r) => { run.rows.push(r); save() }, undefined, { staleOnly: true, source: 'auto' })
    run.done = true
    if (run.rows.length) save()
    try { localStorage.setItem(`${AUTO_KEY}.checked`, run.at) } catch { /* private mode */ }
    return run
  } finally { autoRunning = false }
}
export function lastAutoCheck(): string | null { try { return localStorage.getItem(`${AUTO_KEY}.checked`) } catch { return null } }
export function lastAutoRun(): AutoRun | null {
  try { const v = localStorage.getItem(AUTO_KEY); return v ? (JSON.parse(v) as AutoRun) : null } catch { return null }
}
