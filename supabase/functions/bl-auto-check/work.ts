// 19 Dec: what the server's automatic check does with one booking, decided from its reads and what the booking holds now. Pure, so it runs
// in tests (tests/booking/bl-auto-server.test.mjs). The edge function (index.ts) carries it out.
import { READER_VERSION, type BlRead } from '../_shared/bl/blParse.ts'
import { RKS_DETAILS, type OwnDetails } from '../_shared/bl/blOwnDetails.ts'
import type { BookingFacts } from '../_shared/bl/blCompare.ts'
import { OTHER_SHIPMENT, otherShipment, planBlSync, planHblSi, type BookingNow, type SyncPlan } from '../_shared/bl/blSyncPlan.ts'
import { containerFillOps, containersOnBoth, DOC_NAME, oneDocOnly, oneDocPlan, oneDocText, type BoxOp, type BoxRow, type DocSlot } from '../_shared/bl/blPair.ts'

export { READER_VERSION }

/** The booking columns the check reads (the BL fields it can fill, and the facts it compares). */
export const SHIP_COLS = 'id, tenant_id, ref, booking_type, hbl_no, mbl_no, hbl_date, mbl_date, shipper, consignee, notify_party, vessel_name, voyage_no, port_of_loading, origin, destination, fpod, packages, package_type, gross_weight_kg, net_weight_kg, commodity, hs_code, hbl_freight_terms, mbl_freight_terms, number_of_containers, line_name, carrier_name, lc_closed, deleted_at'
export type ShipRow = Record<string, string | number | boolean | null> & { id: string; tenant_id: string; ref: string | null; booking_type: string | null }

const STAND_IN = /^TBAZ9\d{6}$/
const shownNo = (no: unknown): string | null => { const s = String(no ?? '').trim(); return s && !STAND_IN.test(s.toUpperCase()) ? s : null }
const str = (v: unknown): string | null => (v == null || v === '' ? null : String(v))

export function factsOf(s: ShipRow, rows: BoxRow[]): BookingFacts {
  return {
    hblNo: str(s.hbl_no), mblNo: str(s.mbl_no), shipper: str(s.shipper), consignee: str(s.consignee), notifyParty: str(s.notify_party), vessel: str(s.vessel_name), voyage: str(s.voyage_no),
    pol: str(s.port_of_loading) || str(s.origin), pod: str(s.destination), fpod: str(s.fpod), packages: str(s.packages), grossKg: str(s.gross_weight_kg), netKg: s.net_weight_kg as number | null,
    freightTerms: { HBL: str(s.hbl_freight_terms), MBL: str(s.mbl_freight_terms) }, bookingType: s.booking_type === 'Import' || s.booking_type === 'Export' ? s.booking_type : null,
    containers: rows.map((c) => ({ no: shownNo(c.container_no), seal: c.seal_no, packages: c.packages, gross_kg: c.gross_weight_kg, net_kg: c.net_weight_kg, type: c.size_type })),
  }
}

export type Status = 'synced' | 'containers added' | 'nothing new' | 'discrepancies' | 'not confirmed'
export interface Decision {
  plan: SyncPlan | null
  /** booking fields to fill (empty fields only; the server's bl_sync_apply skips any that are no longer empty) */
  patch: SyncPlan['patch']
  /** Container info writes */
  ops: BoxOp[]
  /** what to log as the reason only containers were filled */
  issues: SyncPlan['issues'] | null
  status: Status
  detail: string[]
}

/** One booking: the HBL against the MBL (or the SI when there is no MBL), the fill when clean, and containers printed on both always. */
export function decide(hbl: BlRead, second: BlRead, secondSlot: 'MBL' | 'SI', ship: ShipRow, rows: BoxRow[], own: OwnDetails | null = RKS_DETAILS): Decision {
  if (hbl._scanned || second._scanned) return { plan: null, patch: {}, ops: [], issues: null, status: 'not confirmed', detail: [`the ${hbl._scanned ? 'HBL' : secondSlot} is a scan: it is read by OCR when the booking is opened`] }
  const now = Object.fromEntries(Object.entries(ship)) as BookingNow
  const facts = factsOf(ship, rows)
  const plan = secondSlot === 'SI' ? planHblSi(hbl, second, facts, now, own) : planBlSync(hbl, second, facts, now, own)
  const on = containersOnBoth(hbl, second)
  const ops = containerFillOps(rows, on.both)
  const list = (xs: SyncPlan['issues']) => xs.map((x) => `${x.area}: ${x.text}`)
  // kr/149: a BL of another shipment gives nothing, its containers neither; a person can still take them
  if (plan.other) return { plan, patch: {}, ops: [], issues: null, status: 'discrepancies', detail: [OTHER_SHIPMENT, ...list(plan.issues)] }
  // 19 Dec (Ameya: "if a container is just on one bl Flag it"): never added, always recorded with the booking's check
  const have = new Set(rows.map((r) => String(r.container_no ?? '').replace(/\s+/g, '').toUpperCase()))
  const oneDoc = oneDocOnly(on, secondSlot)
  const flags = oneDoc.map((b) => `Container on one document only: ${oneDocText(b, have.has(b.no))}`)
  const flagIssues: SyncPlan['issues'] = oneDoc.map((b) => ({ area: 'Container on one document only', text: oneDocText(b, have.has(b.no)), slot: b.on === 'HBL' ? 'HBL' : b.on === 'MBL' ? 'MBL' : 'both', key: `one_doc:${b.no}` }))
  if (plan.ready) {
    const patch = plan.patch
    const any = Object.keys(patch).length > 0 || ops.length > 0
    return { plan, patch, ops, issues: any && flagIssues.length ? flagIssues : null, status: any ? 'synced' : 'nothing new', detail: [...flags, ...(any ? [] : ['the booking already has everything the documents give'])] }
  }
  const status: Status = plan.issues.length ? 'discrepancies' : 'not confirmed'
  const detail = [...flags, ...list(plan.issues), ...list(plan.unconfirmed)]
  return { plan, patch: {}, ops, issues: ops.length ? [...flagIssues, ...plan.issues, ...plan.unconfirmed] : null, status: ops.length ? 'containers added' : status, detail }
}

/** A file read by the server: whether our details must still be found by OCR (an import's HBL or MBL whose text lacks our GST or PAN). */
export function needsOurOcr(read: BlRead, slot: 'HBL' | 'MBL' | 'SI' | 'HBL_DRAFT' | 'MBL_DRAFT', bookingType: string | null, own: OwnDetails | null = RKS_DETAILS): boolean {
  // an SI or a draft only gives containers here, so our details are not needed from it
  if (slot === 'SI' || slot === 'HBL_DRAFT' || slot === 'MBL_DRAFT' || bookingType === 'Export' || !own) return false
  const t = String(read._text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  return !(t.includes(own.nameKey) && t.includes(own.gst) && t.includes(own.pan))
}

export interface OneDocDecision {
  from: DocSlot[]
  ops: BoxOp[]
  /** what each write puts in Container info, for the preview and the log */
  boxes: { no: string; seal: string | null; type: string | null; packages: string | null; gross_kg: string | null; net_kg: string | null; how: 'add' | 'fill empty details' }[]
  flags: string[]
  /** 19 Dec (Ameya): a document whose container count differs from the booking's number of containers; nothing is written then */
  countIssue: string | null
  status: 'would add' | 'nothing new' | 'count differs'
  detail: string[]
}

/** The booking's number of containers as a whole number (it is typed as text, e.g. "2"), or null when it is not set. */
export function bookedCount(v: unknown): number | null {
  const n = Number(String(v ?? '').match(/\d+/)?.[0])
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * 19 Dec (Ameya: "even if any one hbl or mbl is there for now, just add the containers"): a booking with no read HBL and MBL pair gets its
 * containers from the documents it has (blPair.ts oneDocPlan): a lone HBL, MBL, HBL draft or MBL draft gives all its containers; an HBL and
 * an MBL where one or both are drafts give the containers printed on both. Only Container info is touched: no booking field is filled
 * from a draft. Nothing already in Container info is overwritten, and a number already there is never added again.
 */
export function decideOneDoc(reads: Partial<Record<DocSlot, BlRead | null>>, rows: BoxRow[], booked: unknown = null, ship: ShipRow | null = null): OneDocDecision | null {
  const want = bookedCount(booked)
  const p = oneDocPlan(reads, want)
  if (!p) return null
  if (ship && otherShipment(reads.HBL ?? reads.HBL_DRAFT, factsOf(ship, rows))) return { from: p.from, ops: [], boxes: [], flags: [], countIssue: null, status: 'nothing new', detail: [OTHER_SHIPMENT] }
  const have = new Set(rows.map((r) => String(r.container_no ?? '').replace(/\s+/g, '').toUpperCase()))
  const flags = p.flags.map((f) => `${f.no} is on the ${f.on} but not on the ${f.missing}${have.has(f.no) ? ' (it is already in Container info)' : ', so it was not added to Container info'}`)
  const from = `from the ${p.from.map((s) => DOC_NAME[s]).join(' and ')}`
  const flagLines = flags.map((f) => `Container on one document only: ${f}`)
  // 19 Dec (Ameya: "make sure that the document we are taking containers from, has the same no. of containers as stated in the respective
  // booking, if not, inform us"): a count that differs holds the fill and is reported; a booking with no number of containers is noted
  if (p.held) {
    const countIssue = `${p.held}, so nothing was added`
    return { from: p.from, ops: [], boxes: [], flags, countIssue, status: 'count differs', detail: [`Container count differs: ${countIssue}`, ...flagLines, ...(p.note ? [p.note] : [])] }
  }
  const ops = containerFillOps(rows, p.boxes)
  const boxes = ops.map((op) => {
    const b = p.boxes.find((x) => x.no === op.no)!
    return { no: b.no, seal: b.seal, type: b.type, packages: b.packages, gross_kg: b.gross_kg, net_kg: b.net_kg, how: (op.kind === 'insert' || !have.has(op.no) ? 'add' : 'fill empty details') as 'add' | 'fill empty details' }
  })
  const detail = [
    ...(p.boxes.length ? [] : [`no container number found ${from}`]),
    ...boxes.map((b) => `${b.no} ${b.how === 'add' ? 'added' : 'empty details filled'} ${from}`),
    ...flagLines,
    ...(p.note ? [p.note] : []),
    ...(p.source === 'container table' ? [`only the numbers listed with a seal, type or weight were taken (other numbers on the page left out)`] : []),
    ...(want == null ? ['the booking has no number of containers, so the count was not checked'] : []),
  ]
  return { from: p.from, ops, boxes, flags, countIssue: null, status: ops.length ? 'would add' : 'nothing new', detail: ops.length || p.boxes.length === 0 ? detail : [`Container info already has every container ${from}`, ...detail.slice(boxes.length)] }
}
