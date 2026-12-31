/**
 * Kinetic NVOCC booking rules, worked out in one place (17 Dec audit rows 010-013).
 *
 * Pure functions only (no React, no database), so the header, the Overview, the list page and the offline tests
 * all read the same answer. The booking page feeds them what it loaded; the list page can feed them the same
 * shape (see `klNextStep`).
 */

import { resolvePlace } from './fleet/fleetPlaces'

// ── Dates ───────────────────────────────────────────────────────────────────────────────────────────────────────────
/** yyyy-mm-dd of a date or timestamp text, or '' when blank. */
export const isoDay = (v: string | null | undefined): string => (v ? String(v).slice(0, 10) : '')
/** dd/mm/yyyy from yyyy-mm-dd (or a timestamp); '' when blank. */
export function ddmmyyyy(v: string | null | undefined): string {
  const d = isoDay(v)
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : ''
}

// ── CRO ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface CroLike {
  id: string
  croNo: string | null
  sizeGroup: string | null
  qty: number
  depotId: string | null
  validUntil: string | null
  status: string
  voidedAt: string | null
  version: number
  freeDays?: number | null
}
export interface BoxLike { croId: string | null; pickedAt: string | null; releasedAt: string | null; releaseReason: string | null; sizeGroup?: string | null }

export type CroState = 'Live' | 'Expired' | 'Void' | 'Used'

/**
 * Where one CRO stands. A CRO past its valid-till date with no box picked up on it is Expired (it has to be issued
 * again). Once a box left the depot on it, it has done its job (Used) whatever the date. Void is a replaced version.
 */
export function croState(c: CroLike, boxes: BoxLike[], today: string): CroState {
  if (c.voidedAt || c.status === 'Void' || c.status === 'Cancelled') return 'Void'
  const picked = boxes.some((b) => b.croId === c.id && !!b.pickedAt && b.releaseReason !== 'swapped' && b.releaseReason !== 'unallocated')
  if (picked) return 'Used'
  if (c.validUntil && isoDay(c.validUntil) < today) return 'Expired'
  return 'Live'
}

/** The version the next CRO of this container type gets: it counts every CRO of the type on the booking, voided ones too, as kl_issue_cro does (3737). */
export const nextCroVersion = (cros: Pick<CroLike, 'sizeGroup' | 'version'>[], size: string): number =>
  Math.max(0, ...cros.filter((c) => (c.sizeGroup ?? '').toUpperCase() === size.toUpperCase()).map((c) => c.version)) + 1

/** The one CRO the booking shows: the newest version that is not void (Live, Used or Expired). */
export function currentCro<T extends CroLike>(cros: T[]): T | null {
  const open = cros.filter((c) => !c.voidedAt && c.status !== 'Void' && c.status !== 'Cancelled')
  return [...open].sort((a, b) => b.version - a.version)[0] ?? null
}

export interface CroFormInput { croNo?: string | null; depotId: string | null; validUntil: string | null; qty: number | null; surveyorId: string | null; emptyYardId: string | null; today: string }

/** What stops a CRO from going out, in plain words, or null when it can be issued. */
export function croIssueProblem(f: CroFormInput): string | null {
  const miss: string[] = []
  if (!f.depotId) miss.push('the depot')
  if (!f.validUntil) miss.push('the valid-till date')
  if (!f.qty || f.qty <= 0) miss.push('how many boxes')
  if (!f.surveyorId) miss.push('the surveyor')
  if (!f.emptyYardId) miss.push('the empty yard')
  if (miss.length) return `Add ${joinWords(miss)} before the CRO goes out.`
  if (!Number.isInteger(f.qty)) return 'How many boxes is a whole number.'
  if (f.validUntil && isoDay(f.validUntil) < f.today) return 'The valid-till date has already passed.'
  if (f.validUntil && isoDay(f.validUntil) > addDays(f.today, 366)) return `The CRO would be valid till ${ddmmyyyy(f.validUntil)}. Check the year.`
  return null
}
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/** Said in amber beside the field; the CRO still goes out. */
/** 4075: more boxes than booked, all live CROs of the booking together (the database counts and refuses the same). `out` = what the other live CROs release. */
export const croQtyNote = (qty: number, booked: number, out = 0): string | null =>
  booked > 0 && Number.isInteger(qty) && qty + out > booked ? `The booking is for ${booked} ${booked === 1 ? 'box' : 'boxes'}. ${out ? `With the CRO already out, this releases ${qty + out}.` : `This CRO releases ${qty}.`}` : null
export function croValidNote(validUntil: string | null | undefined, etd: string | null | undefined): string | null {
  const v = isoDay(validUntil), e = isoDay(etd)
  return v && e && v > e ? `This is after the sailing date (ETD ${ddmmyyyy(e)}).` : null
}
/** The ship sailed on another day than the ETD on the booking: both dates, or null when they agree or one is missing. The first container on board counts. */
export function sailedOffEtd(sailed: (string | null | undefined)[], etd: string | null | undefined): { sailed: string; etd: string } | null {
  const s = sailed.map(isoDay).filter((x): x is string => !!x).sort()[0], e = isoDay(etd)
  return s && e && s !== e ? { sailed: s, etd: e } : null
}
/** Boxes of this size that already left the depot on the booking took their seal with them; one that left on the CRO of another depot (`elsewhere`) took none of this one. */
export const boxesOut = (boxes: BoxLike[], size: string, elsewhere: ReadonlySet<string> = new Set()): number =>
  boxes.filter((b) => !!b.pickedAt && !(b.croId && elsewhere.has(b.croId)) && b.releaseReason !== 'swapped' && b.releaseReason !== 'unallocated' && (!b.sizeGroup || b.sizeGroup.toUpperCase() === size.toUpperCase())).length

const joinWords = (w: string[]) => (w.length <= 1 ? w.join('') : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`)

// ── Container numbers and the box picker ────────────────────────────────────────────────────────────────────────────
const LETTER: Record<string, number> = (() => {
  const out: Record<string, number> = {}
  let v = 10
  for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') { if (v % 11 === 0) v += 1; out[ch] = v; v += 1 }
  return out
})()

/** ISO 6346: four letters, seven digits, the last one the check digit. Null when right, else what is wrong. */
export function isoContainerProblem(raw: string | null | undefined): string | null {
  const no = String(raw ?? '').replace(/[\s-]/g, '').toUpperCase()
  if (!no) return 'Enter the container number.'
  if (!/^[A-Z]{4}\d{7}$/.test(no)) return `${no} is not a container number: it needs four letters then seven digits.`
  let sum = 0
  for (let i = 0; i < 10; i++) sum += (i < 4 ? LETTER[no[i]] : Number(no[i])) * 2 ** i
  const check = (sum % 11) % 10
  return check === Number(no[10]) ? null : `${no} fails the check digit (it should end in ${check}). It may be mistyped.`
}

/** "40HC", "20GP" from size and type text ("40HC", "40", "20 ft dry", "40 ft OT"). Empty when unknown. */
export function sizeGroupOf(size: string | null | undefined, type: string | null | undefined): string {
  const t = String(type ?? '').toUpperCase()
  const fromType = /^(20|40|45)\s*([A-Z]{2})$/.exec(t.replace(/\s+/g, ''))
  if (fromType) return fromType[1] + norm2(fromType[2])
  const n = (t.match(/\b(20|40|45)\b/) ?? String(size ?? '').match(/\b(20|40|45)\b/) ?? [])[1] ?? ''
  if (!n) return ''
  let k = 'GP'
  if (/\bHC\b|HIGH ?CUBE|\bHQ\b/.test(t)) k = 'HC'
  else if (/\bOT\b|OPEN ?TOP/.test(t)) k = 'OT'
  else if (/\bFR\b|FLAT/.test(t)) k = 'FR'
  else if (/\bRF\b|\bRH\b|REEFER|\bREF\b/.test(t)) k = 'RF'
  else if (/\bTK\b|TANK/.test(t)) k = 'TK'
  return n + k
}
const norm2 = (k: string) => (k === 'RH' || k === 'RE' ? 'RF' : k === 'DV' || k === 'DC' || k === 'HD' ? 'GP' : k === 'HQ' ? 'HC' : k)

export interface FleetBoxLike { containerNo: string; size: string | null; type: string | null; fleetStatus: string | null; depotId: string | null; bookingId?: string | null }

/** Fleet states a box can be in while it is in M&R or otherwise not usable. */
const NOT_FREE = new Set(['damaged', 'empty_returned', 'off_hire', 'total_loss', 'hold', 'leased_out'])

/**
 * The allocate-box picker: only Kinetic's own fleet boxes that are free (available, on no live booking), at the
 * booking's pickup depot, of the booking's box type, and not in M&R. `inMnr` lists boxes with an open repair job, `allocated` those already on a live booking (the fleet row learns its booking only at the pick-up).
 */
export function boxPickerFilter<T extends FleetBoxLike>(boxes: T[], want: { depotId: string | null; sizeGroup: string; inMnr?: Set<string>; allocated?: Set<string> }): T[] {
  return boxes.filter((b) =>
    b.fleetStatus === 'available' && !NOT_FREE.has(b.fleetStatus ?? '') && !b.bookingId
    && (!want.depotId || b.depotId === want.depotId)
    && (!want.sizeGroup || sizeGroupOf(b.size, b.type) === want.sizeGroup)
    && !(want.inMnr?.has(b.containerNo)) && !(want.allocated?.has(b.containerNo)))
}

/** A box standing at another port than the one asked for (places as the fleet map reads them); false when either is not known. */
export function otherPort(boxPort: string | null | undefined, wanted: string | null | undefined): boolean {
  const a = resolvePlace(boxPort), b = resolvePlace(wanted)
  return !!a && !!b && a.id !== b.id
}
/** Boxes at the booking's port of loading first, then by number. */
export const byPortFirst = <T extends { containerNo: string; port: string | null }>(boxes: T[], pol: string | null | undefined): T[] =>
  [...boxes].sort((a, b) => Number(otherPort(a.port, pol)) - Number(otherPort(b.port, pol)) || a.containerNo.localeCompare(b.containerNo))

// ── Container rows on save ──────────────────────────────────────────────────────────────────────────────────────────
export interface ContainerRowLike { containerNo?: string | null; containerType?: string | null; pickupDate?: string | null; gateIn?: string | null; sob?: string | null }

/**
 * What is wrong with the booking's container rows, in one message, or null. Rules (audit K-F40, K-F44):
 * every row's type matches the booking's type, the row count matches the box count once rows are listed, every number passes ISO 6346,
 * no pick-up without a box number, and dates in order (pick-up, gate-in, on board; none of them after an arrival).
 */
export function containerRowsProblem(rows: ContainerRowLike[], booking: { containerType: string | null; count: number | null; etd?: string | null; arrival?: string | null }): string | null {
  const want = sizeGroupOf(null, booking.containerType)
  if (booking.count != null && booking.count > 0 && rows.length > 0 && rows.length !== booking.count) {
    return `The booking is for ${booking.count} box${booking.count === 1 ? '' : 'es'} but ${rows.length} row${rows.length === 1 ? ' is' : 's are'} listed. Make them match.`
  }
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const n = `Row ${i + 1}`
    const no = String(r.containerNo ?? '').trim()
    if (want && r.containerType && sizeGroupOf(null, r.containerType) !== want) return `${n}: box type ${r.containerType} does not match the booking's ${booking.containerType}.`
    if (no) { const p = isoContainerProblem(no); if (p) return `${n}: ${p}` }
    if (!no && (r.pickupDate || r.gateIn || r.sob)) return `${n}: enter the box number before a pick-up, gate-in or on-board date.`
    const order = datesOrderProblem({ pickup: r.pickupDate, gateIn: r.gateIn, onBoard: r.sob, arrival: booking.arrival })
    if (order) return `${n}: ${order}`
  }
  return null
}

/** The tracker's order: pick-up, gate-in, on board (sailing), arrival. Null when in order. */
export function datesOrderProblem(d: { pickup?: string | null; gateIn?: string | null; onBoard?: string | null; arrival?: string | null }): string | null {
  const steps: [string, string][] = [['pick-up', isoDay(d.pickup)], ['gate-in', isoDay(d.gateIn)], ['sailing', isoDay(d.onBoard)], ['arrival', isoDay(d.arrival)]]
  const set = steps.filter(([, v]) => v)
  for (let i = 1; i < set.length; i++) {
    if (set[i][1] < set[i - 1][1]) return `the ${set[i][0]} date (${ddmmyyyy(set[i][1])}) is before the ${set[i - 1][0]} date (${ddmmyyyy(set[i - 1][1])}).`
  }
  return null
}

// ── HBL number ──────────────────────────────────────────────────────────────────────────────────────────────────────
/** One HBL number everywhere: the live House BL record's number when there is one, else the booking's own number. */
export function hblNumber(bls: { role: string; status: string; blNumber: string | null; createdAt?: string | null }[], bookingHbl: string | null | undefined): string | null {
  const house = bls.filter((b) => b.role === 'House' && b.status !== 'Cancelled' && b.blNumber)
    .sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')))
  return house[0]?.blNumber ?? (bookingHbl?.trim() || null)
}

// ── Haz ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Ameya (row 013 (3)): a Haz booking needs the MSDS only. Nothing is blocked; a red chip shows until it is attached. */
export const msdsMissing = (hazmatStatus: string | null | undefined, msdsPath: string | null | undefined): boolean =>
  (hazmatStatus ?? '').toLowerCase() === 'haz' && !String(msdsPath ?? '').trim()

// ── Next step ───────────────────────────────────────────────────────────────────────────────────────────────────────
export interface NextStepInput {
  /** kl_booking_status() answer: Booked, CRO issued, Empty out, Gated in, BL approved, Sailed, BL released, Arrived, Delivered, Empty returned, Closed, Hold, Cancelled. */
  status: string | null
  direction: string
  onHold?: boolean
  cancelled?: boolean
  /** Boxes the booking is for. */
  qty?: number
  allocated?: number
  atPort?: number
  /** The current CRO's state, or null when none was issued. */
  cro?: { state: CroState; validUntil: string | null } | null
  hasSurveyor?: boolean
  hasEmptyYard?: boolean
  hasDepot?: boolean
  msdsMissing?: boolean
  /** Release gate for the original BL / DO (export: after sailing; import: before the DO). Left out where it was not read (the list): then the words do not say it is open. */
  releaseOpen?: boolean | null
  /** false: no House BL was made yet */ hasHbl?: boolean
  /** the DO went out */ doOut?: boolean
  /** the sailing day has passed and no Sailed date is in */ sailDue?: boolean
}
export type NextTab = 'overview' | 'shipment' | 'container' | 'rates' | 'invoicing' | 'documents'
export interface NextStep { label: string; tab: NextTab | null; tone: 'normal' | 'warn' | 'stop' }

/**
 * The one next step of a Kinetic NVOCC booking (K-F20). The header, the Overview and (later) the list show this text.
 * Missing MSDS is a chip of its own, never a block (Ameya row 013 (3)).
 */
export function klNextStep(i: NextStepInput): NextStep {
  const imp = i.direction === 'Import'
  const st = i.status ?? 'Booked'
  if (i.cancelled || st === 'Cancelled') return { label: 'Nothing: the booking is cancelled', tab: null, tone: 'stop' }
  if (i.onHold || st === 'Hold') return { label: 'Resume the booking (it is on hold)', tab: null, tone: 'stop' }
  const qty = Math.max(0, Number(i.qty ?? 0))
  if (i.sailDue && Number(i.allocated ?? 0) > 0 && ['Booked', 'CRO issued', 'Empty out', 'Gated in', 'BL approved'].includes(st)) return { label: 'Did it sail? Enter the date', tab: 'container', tone: 'warn' }
  switch (st) {
    case 'Booked':
    case 'CRO issued': {
      if (imp) return { label: 'Attach boxes from the manifest', tab: 'container', tone: 'normal' }
      const cro = i.cro ?? null
      if (!cro || cro.state === 'Void') {
        const miss = [!i.hasSurveyor && 'surveyor', !i.hasEmptyYard && 'empty yard'].filter(Boolean) as string[]
        if (miss.length) return { label: `Add the ${miss.join(' and ')}, then issue the CRO`, tab: 'shipment', tone: 'normal' }
        return { label: 'Issue CRO to depot', tab: 'container', tone: 'normal' }
      }
      if (cro.state === 'Expired') return { label: `Re-issue CRO (expired ${ddmmyyyy(cro.validUntil)})`, tab: 'container', tone: 'warn' }
      if (qty > 0 && Number(i.allocated ?? 0) < qty) return { label: `Allocate boxes (${Number(i.allocated ?? 0)} of ${qty})`, tab: 'container', tone: 'normal' }
      return { label: 'Wait for empty pick-up', tab: 'container', tone: 'normal' }
    }
    case 'Empty out': return { label: qty > 0 ? `Chase gate-in (${Number(i.atPort ?? 0)} of ${qty} at port)` : 'Chase gate-in', tab: 'container', tone: 'normal' }
    case 'Gated in': return { label: i.hasHbl === false ? 'Make the HBL draft' : 'Approve the HBL draft', tab: 'documents', tone: 'normal' }
    case 'BL approved': return { label: 'Load on vessel', tab: 'container', tone: 'normal' }
    case 'Sailed':
      if (imp) return { label: 'Send arrival notice', tab: 'documents', tone: 'normal' }
      if (i.releaseOpen === false) return { label: 'Raise the tax invoice and collect payment to release the BL', tab: 'invoicing', tone: 'normal' }
      if (i.releaseOpen === undefined) return { label: 'Get the House BL released', tab: 'documents', tone: 'normal' }
      return { label: 'Release the BL and send the pre-alert to the agent', tab: 'documents', tone: 'normal' }
    case 'BL released': return { label: 'Wait for arrival', tab: null, tone: 'normal' }
    case 'Arrived':
      if (!imp) return { label: 'Agent delivers', tab: null, tone: 'normal' }
      if (i.doOut) return { label: 'Enter the delivery dates', tab: 'container', tone: 'normal' }
      if (i.releaseOpen === undefined) return { label: 'Get the DO ready and issue it', tab: 'documents', tone: 'normal' }
      if (i.releaseOpen === false) return { label: 'Raise the tax invoice and collect payment, then issue the DO', tab: 'invoicing', tone: 'normal' }
      return { label: 'Issue the DO', tab: 'documents', tone: 'normal' }
    case 'Delivered': return { label: 'Chase empty return', tab: 'container', tone: 'normal' }
    case 'Empty returned': return { label: 'Finish what is left and close', tab: null, tone: 'normal' }
    case 'Closed': return { label: 'Nothing left', tab: null, tone: 'normal' }
    default: return { label: 'Check the booking', tab: null, tone: 'normal' }
  }
}

// ── History labels ──────────────────────────────────────────────────────────────────────────────────────────────────
/** Plain labels for booking columns the history shows (K-F26: never "Booking party id" or "Etd"). */
export const HISTORY_LABEL: Record<string, string> = {
  booking_party_id: 'Booking party', booking_party_name: 'Booking party', vessel_id: 'Vessel', vessel_name: 'Vessel', voyage_no: 'Voyage',
  origin_agent_id: 'Origin agent', destination_agent_id: 'Destination agent', pod_agent_id: 'Destination agent', surveyor_id: 'Surveyor',
  surveyor_ref_id: 'Surveyor', empty_yard_id: 'Empty yard', depot_id: 'Empty pickup depot', return_depot_id: 'Empty drop-off depot',
  cha_id: 'CHA', sales_owner_id: 'Sales owner', etd: 'ETD', eta: 'ETA', pol: 'Port of loading', pod: 'Port of discharge',
  hbl_no: 'HBL number', mbl_no: 'MBL number', hold_reason: 'Hold reason', held_at: 'Put on hold', held_by: 'Put on hold by',
  workflow_status: 'Status', container_details: 'Container rows', vessel_legs: 'Vessel legs', hazmat_status: 'Haz / Non-Haz',
  hazmat_details: 'Hazardous cargo details', msds_path: 'MSDS', free_days_origin: 'Free days (origin)', free_days_dest: 'Free days (destination)',
  planned_gate_open: 'Gate open', planned_gate_close: 'Gate close', planned_si_cutoff: 'SI cut-off', planned_vgm_cutoff: 'Dock cut-off',
  planned_cy_cutoff: 'CY cut-off', cro_valid_till: 'CRO valid till', shipped_on_board: 'Shipped on board', container_qty: 'Boxes',
  number_of_containers: 'Number of containers', size_of_container: 'Box size', container_type: 'Container type', canvassed_by_agent_id: 'Canvassed by',
  costing_later: 'Costing later', edit_reason: 'Reason for the change', is_test: 'Test booking', rolled_count: 'Times rolled', freight_terms: 'Freight terms', freight_payable_at: 'Freight payable at',
}
/** Columns that hold a day, shown without a time even when stored as a timestamp. */
export const DATE_ONLY_COLUMNS = new Set(['etd', 'eta', 'planned_gate_open', 'planned_gate_close', 'planned_si_cutoff', 'planned_vgm_cutoff', 'planned_cy_cutoff',
  'booking_date', 'shipped_on_board', 'hbl_date', 'mbl_date', 'igm_date', 'arrival_date', 'do_valid_upto', 'cro_valid_till', 'sb_date', 'leo_date', 'af_date', 'valid_until'])

export function historyLabel(column: string): string {
  if (HISTORY_LABEL[column]) return HISTORY_LABEL[column]
  const words = column.replace(/_id$/, '').replace(/_/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// ── Boxes on the booking ────────────────────────────────────────────────────────────────────────────────────────────
/** How many boxes the booking is for (K-F21: one source). The typed "Number of containers" wins, else the box count. */
export function boxCountOf(numberOfContainers: string | null | undefined, containerQty: number | null | undefined): number {
  const n = parseInt(String(numberOfContainers ?? '').replace(/\D+/g, ''), 10)
  if (Number.isFinite(n) && n > 0) return n
  return Math.max(0, Number(containerQty ?? 0) || 0)
}
/** "2 x 40HC": the one box line shown on the header, Overview and list. */
export function boxLine(count: number, containerType: string | null | undefined, sizeOfContainer?: string | null): string {
  const g = sizeGroupOf(sizeOfContainer ?? null, containerType) || String(containerType ?? '').trim()
  if (!count && !g) return ''
  return count ? `${count} x ${g || 'type not set'}` : g
}

/** Today in India time as yyyy-mm-dd (CRO expiry and dates are counted in IST, like the server's kl_local_date). */
export const todayIstDay = (): string => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

/** Vessel legs in order: each leg arrives after it sails, and the next leg sails on or after the one before arrives. */
export function legsProblem(legs: { vesselName?: string | null; etdOrigin?: string | null; etaDestination?: string | null }[]): string | null {
  let lastArrival = ''
  for (let i = 0; i < legs.length; i++) {
    const l = legs[i]
    const name = `Leg ${i + 1}${l.vesselName ? ` (${l.vesselName})` : ''}`
    const sail = isoDay(l.etdOrigin)
    const arrive = isoDay(l.etaDestination)
    if (sail && arrive && arrive < sail) return `${name}: the arrival (${ddmmyyyy(arrive)}) is before the sailing (${ddmmyyyy(sail)}).`
    if (sail && lastArrival && sail < lastArrival) return `${name}: it sails (${ddmmyyyy(sail)}) before the leg before it arrives (${ddmmyyyy(lastArrival)}).`
    if (arrive) lastArrival = arrive
  }
  return null
}
