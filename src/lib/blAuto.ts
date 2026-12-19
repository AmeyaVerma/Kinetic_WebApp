/**
 * 19 Dec (Siddharth): "the sync should be automatic".
 * On the booking's Documents tab, with no button pressed:
 *   1. an HBL or MBL (or, 19 Dec, its draft or the SI) that has no read yet, or was read by an older reader (READER_VERSION), is read again (quietly: no mail or bell);
 *   2. once both are read and nothing disagrees, the booking's empty fields and Container info are filled (blSync.ts, logged before/after).
 * An upload is read at once as before. Each file is read again at most once a session, so opening the tab twice does not read it twice.
 * The server cannot read the BL files by itself, so this runs in the browser of whoever opens the booking (or Settings > Check and sync all).
 */
import { supabase } from './supabaseClient'
import { listBlChecks, runBlCheck, type BlCheck } from './blReader'
import { READER_VERSION } from './blParse'
import { planBlSync, type SyncPlan } from './blSyncPlan'
import { applyBlSync, bookingNow, hasSomethingToSync, type SyncOutcome } from './blSync'
import { RKS_DETAILS } from './blOwnDetails'
import { shownNo } from './containerSlots'
import type { BookingFacts } from './blCompare'
import type { DocFile } from './ffDocs'
import type { FfShipment } from './types'
import { pickBl, slotWord, type BlPick } from './blPick'

/**
 * last: the read of each side of the pair now picked (pickBl: final over draft, the SI when there is no MBL), keyed HBL and MBL; the
 * MBL side holds the SI's read when pick.against is SI. pick says which files those are.
 */
export interface BlState { checks: BlCheck[]; last: { HBL: BlCheck | null; MBL: BlCheck | null }; plan: SyncPlan | null; pick: BlPick<DocFile> }

/** The final BL of a slot, else its newest draft (the side the check reads). */
export const latestBl = (files: DocFile[], slot: 'HBL' | 'MBL'): DocFile | undefined => pickBl(files)[slot]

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

/** The last read of each side (of the files now picked), and the plan (discrepancies, unconfirmed, the fill). */
export async function blState(f: FfShipment, files: DocFile[], rks: boolean): Promise<BlState> {
  const pick = pickBl(files)
  if (!f.dbId) return { checks: [], last: { HBL: null, MBL: null }, plan: null, pick }
  const [checks, boxes, now] = await Promise.all([listBlChecks(f.dbId), boxesOf(f.dbId), bookingNow(f.dbId)])
  const lastOf = (side: 'HBL' | 'MBL') => {
    const file = pick[side]
    return file ? checks.find((c) => c.doc_file_id === file.id) ?? null : null
  }
  const last = { HBL: lastOf('HBL'), MBL: lastOf('MBL') }
  const h = last.HBL?.read; const m = last.MBL?.read
  const plan = h && m && !h._scanned && !m._scanned ? planBlSync(h, m, factsOf(f, boxes), now, rks ? RKS_DETAILS : null, { finals: pick.finals, against: pick.against }) : null
  return { checks, last, plan, pick }
}

const tried = new Set<string>()
/** Reads again, by itself, the picked HBL and MBL (or draft, or SI) with no read of its own or a read by an older reader. True when something was read. */
export async function readStale(f: FfShipment, files: DocFile[], state: BlState, onProgress?: (slot: 'HBL' | 'MBL', m: string) => void): Promise<boolean> {
  let any = false
  for (const side of ['HBL', 'MBL'] as const) {
    const file = pickBl(files)[side]
    const c = state.last[side]
    if (!file || (c && c.doc_file_id === file.id && (c.read._v ?? 0) >= READER_VERSION)) continue
    const key = `${file.id}:${READER_VERSION}`
    if (tried.has(key)) continue
    tried.add(key)
    onProgress?.(side, `Reading the ${slotWord(file.slot)}…`)
    const r = await runBlCheck(file, f, (m) => onProgress?.(side, m), { quiet: true })
    onProgress?.(side, '')
    if (r.check) any = true
  }
  return any
}

/** Fills the booking from its BLs when nothing disagrees and everything is confirmed. */
export async function fillIfClean(f: FfShipment, state: BlState): Promise<SyncOutcome | null> {
  const { plan, last } = state
  // drafts are checked but never fill the booking: only the final HBL with the final MBL (or with the SI)
  if (!f.dbId || !plan?.fillable || !last.HBL || !last.MBL) return null
  if (!(await hasSomethingToSync(f.dbId, last.HBL.read, last.MBL.read, plan))) return null
  const o = await applyBlSync(f.dbId, last.HBL, last.MBL, plan, 'auto')
  if (o.error === 'Not allowed.' || o.nothing) return null
  return o
}
