/**
 * 19 Dec (Siddharth): "the sync should be automatic".
 * On the booking's Documents tab, with no button pressed:
 *   1. an HBL or MBL that has no read yet, or was read by an older reader (READER_VERSION), is read again (quietly: no mail or bell);
 *   2. once both are read and nothing disagrees, the booking's empty fields and Container info are filled (blSync.ts, logged before/after).
 * An upload is read at once as before. Each file is read again at most once a session, so opening the tab twice does not read it twice.
 * 19 Dec (Ameya: "run automatically every 20 seconds"): the server now reads digital (text) PDFs by itself every 20 seconds
 * (supabase/functions/bl-auto-check, SQL 1640 and 1641), with nobody's browser open. Scans and photos need OCR, which only a browser runs,
 * so they are still read here when the booking is opened (or by Settings > Check and sync all).
 */
import { supabase } from './supabaseClient'
import { listBlChecks, loadLayoutHints, readBlFile, runBlCheck, type BlCheck } from './blReader'
import { unusedHints } from './blTeach'
import { READER_VERSION, type BlRead } from './blParse'
import { planBlSync, planHblSi, type SyncPlan } from './blSyncPlan'
import { applyBlSync, bookingNow, containersToAdd, hasSomethingToSync, type SecondDoc, type SyncOutcome } from './blSync'
import { RKS_DETAILS } from './blOwnDetails'
import { shownNo } from './containerSlots'
import type { BookingFacts } from './blCompare'
import type { DocFile } from './ffDocs'
import type { FfShipment } from './types'

/**
 * second: what the HBL is checked against. The MBL when one is uploaded; otherwise (19 Dec, Ameya: "when we have SI draft, thaat means only
 * HBL will be uploaded, so check the HBL agaisnt the SI draft") the SI, read from the server's automatic check (bl_auto_reads, SQL 1640)
 * or, when the server has not read it yet, in this browser.
 */
export interface BlState { checks: BlCheck[]; last: { HBL: BlCheck | null; MBL: BlCheck | null }; si: { file: DocFile; read: BlRead } | null; second: 'MBL' | 'SI' | null; plan: SyncPlan | null }

export const latestBl = (files: DocFile[], slot: 'HBL' | 'MBL' | 'SI'): DocFile | undefined =>
  files.filter((x) => x.slot === slot && x.status !== 'Superseded').sort((a, b) => b.version - a.version)[0]

export function factsOf(f: FfShipment, containers: BookingFacts['containers']): BookingFacts {
  return {
    hblNo: f.hblNo, mblNo: f.mblNo, shipper: f.shipper, consignee: f.consignee, notifyParty: f.notifyParty, vessel: f.vesselName, voyage: f.voyageNo,
    pol: f.portOfLoading || f.origin, pod: f.destination, fpod: f.fpod, packages: f.packages, grossKg: f.grossWeightKg, netKg: f.netWeightKg,
    freightTerms: { HBL: f.hblFreightTerms, MBL: f.mblFreightTerms }, bookingType: f.bookingType ?? null, containers,
  }
}

async function boxesOf(ffId: string): Promise<BookingFacts['containers']> {
  const { data } = await supabase.from('ff_containers').select('container_no, size_type, seal_no, packages, net_weight_kg, gross_weight_kg').eq('ff_shipment_id', ffId).order('created_at')
  return ((data as { container_no: string | null; size_type: string | null; seal_no: string | null; packages: string | null; net_weight_kg: number | null; gross_weight_kg: number | null }[] | null) ?? [])
    .map((c) => ({ no: shownNo(c.container_no), seal: c.seal_no, packages: c.packages, gross_kg: c.gross_weight_kg, net_kg: c.net_weight_kg, type: c.size_type }))
}

const siReads = new Map<string, Promise<BlRead | null>>()
/** The SI's read: the server's (bl_auto_reads, by the current reader), else read here once a session and kept for the server (bl_si_read_save). */
export function siReadOf(file: DocFile, f: FfShipment): Promise<BlRead | null> {
  const key = `${file.id}:${READER_VERSION}`
  const had = siReads.get(key)
  if (had) return had
  const p = (async () => {
    const { data, error } = await supabase.from('bl_auto_reads').select('read, reader_version').eq('doc_file_id', file.id).eq('outcome', 'read').gte('reader_version', READER_VERSION).order('reader_version', { ascending: false }).limit(1).maybeSingle()
    if (!error && data) return (data as { read: BlRead }).read
    const got = await readBlFile(file, f)
    if ('error' in got) return null
    // kept for the server and the next visit (SQL 1640); a missing function (not applied yet) is ignored
    void Promise.resolve(supabase.rpc('bl_si_read_save', { p_file: file.id, p_read: got.read, p_method: got.method, p_version: READER_VERSION })).catch(() => undefined)
    return got.read
  })().catch(() => null)
  siReads.set(key, p)
  return p
}

/** The last read of each BL (of the file now uploaded), and the plan (discrepancies, unconfirmed, the fill). */
export async function blState(f: FfShipment, files: DocFile[], rks: boolean): Promise<BlState> {
  if (!f.dbId) return { checks: [], last: { HBL: null, MBL: null }, si: null, second: null, plan: null }
  const [checks, boxes, now] = await Promise.all([listBlChecks(f.dbId), boxesOf(f.dbId), bookingNow(f.dbId)])
  const lastOf = (slot: 'HBL' | 'MBL') => {
    const file = latestBl(files, slot)
    return checks.find((c) => c.slot === slot && (!file || c.doc_file_id === file.id)) ?? null
  }
  const last = { HBL: lastOf('HBL'), MBL: lastOf('MBL') }
  const h = last.HBL?.read
  const own = rks ? RKS_DETAILS : null
  const siFile = latestBl(files, 'MBL') ? undefined : latestBl(files, 'SI')
  if (siFile) {
    const read = h && !h._scanned ? await siReadOf(siFile, f) : null
    const si = read ? { file: siFile, read } : null
    const plan = h && si && !si.read._scanned ? planHblSi(h, si.read, factsOf(f, boxes), now, own) : null
    return { checks, last, si, second: 'SI', plan }
  }
  const m = last.MBL?.read
  const plan = h && m && !h._scanned && !m._scanned ? planBlSync(h, m, factsOf(f, boxes), now, own) : null
  return { checks, last, si: null, second: latestBl(files, 'MBL') ? 'MBL' : null, plan }
}

/** The second document as the fill takes it: the MBL's check, or the SI's read. */
export function secondOf(state: BlState): SecondDoc | null {
  if (state.second === 'SI') return state.si ? { id: null, read: state.si.read, key: `si:${state.si.file.id}:${READER_VERSION}` } : null
  return state.last.MBL
}

const tried = new Set<string>()
/** Reads again, by itself, an uploaded HBL/MBL with no read of its own or a read by an older reader. Returns true when something was read. */
export async function readStale(f: FfShipment, files: DocFile[], state: BlState, onProgress?: (slot: 'HBL' | 'MBL', m: string) => void): Promise<boolean> {
  let any = false
  for (const slot of ['HBL', 'MBL'] as const) {
    const file = latestBl(files, slot)
    const c = state.last[slot]
    if (!file) continue
    // 19 Dec (Ameya: "make sure the system learns this"): a BL read before a place was shown for its layout is read again with it
    let fresh: string[] = []
    if (c && c.doc_file_id === file.id && (c.read._v ?? 0) >= READER_VERSION) {
      fresh = unusedHints(c.read, c.created_at, await loadLayoutHints(slot).catch(() => []))
      if (!fresh.length) continue
    }
    const key = `${file.id}:${READER_VERSION}:${fresh.join(',')}`
    if (tried.has(key)) continue
    tried.add(key)
    onProgress?.(slot, fresh.length ? `Reading the ${slot} again with the places shown on BLs printed the same way…` : `Reading the ${slot}…`)
    const r = await runBlCheck(file, f, (m) => onProgress?.(slot, m), { quiet: true, keep: fresh.length ? (c?.read._taught ?? []).filter((t) => !t.hint) : undefined })
    onProgress?.(slot, '')
    if (r.check) any = true
  }
  return any
}

/**
 * Fills the booking from its BLs when nothing disagrees and everything is confirmed. 19 Dec (Ameya: "add containers found anywhere on both
 * BLs"): when something disagrees, the containers printed on both documents still go into Container info.
 */
export async function fillIfClean(f: FfShipment, state: BlState): Promise<SyncOutcome | null> {
  const { plan, last } = state
  const second = secondOf(state)
  if (!f.dbId || !plan || !last.HBL || !second) return null
  let o: SyncOutcome
  if (plan.ready) {
    if (!(await hasSomethingToSync(f.dbId, last.HBL.read, second.read, plan))) return null
    o = await applyBlSync(f.dbId, last.HBL, second, plan, 'auto')
  } else {
    if (!(await containersToAdd(f.dbId, last.HBL.read, second.read))) return null
    o = await applyBlSync(f.dbId, last.HBL, second, plan, 'auto', { containersOnly: true })
  }
  if (o.error === 'Not allowed.' || o.nothing) return null
  return o
}
