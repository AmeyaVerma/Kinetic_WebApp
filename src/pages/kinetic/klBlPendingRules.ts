/**
 * BL pending (change 11, Siddharth 19 Dec 2026), Kinetic NVOCC side: which bookings still wait on a BL, and which of them are red.
 * Pure rules only (no database), so tests/kinetic can run them offline. The loader and the save are in klBlPending.ts.
 *
 * Export: an issued HBL (or the MBL received from the line) that is not yet surrendered, telexed or seaway released; the customer
 * is chased. Red from 3 days before ETA POD.
 * Import: the consignee's OBL not handed in, or the line's MBL not released. The OBL row is red once the vessel has arrived.
 * Marking one saves a date on the booking's Lifecycle (booking_milestones, the lc_ keys below) and the row drops.
 * Cancelled, voided and closed bookings never show. A booking whose boxes are all delivered or back empty never shows either:
 * its cargo was already let go, so nothing is left to chase.
 */

export type KlBlKind = 'hbl' | 'mbl' | 'obl' | 'line_mbl'
export type KlBlType = 'OBL' | 'Telex' | 'Seaway' | 'Not set'
export type KlBlAction = 'surrendered' | 'telex' | 'seaway' | 'obl_received' | 'line_released'

/** The Lifecycle step each kind of row ticks (Document steps in klLifecycleSteps.ts). */
export const KL_BL_DONE_KEY: Record<KlBlKind, string> = {
  hbl: 'lc_hbl_surrendered',
  mbl: 'lc_mbl_surrendered',
  obl: 'lc_obl_received',
  line_mbl: 'lc_mbl_line_released',
}
/** Every lc_ key the rules read: the four above, and the steps that say a BL was issued. */
export const KL_BL_READ_KEYS = [...Object.values(KL_BL_DONE_KEY), 'lc_hbl_released', 'lc_mbl_received', 'lc_hbl_issued', 'lc_close']

export const KL_BL_ACTION_LABEL: Record<KlBlAction, string> = {
  surrendered: 'Surrendered',
  telex: 'Telex released',
  seaway: 'Seaway released',
  obl_received: 'OBL received',
  line_released: 'Line MBL released',
}
export const KL_BL_KIND_LABEL: Record<KlBlKind, string> = { hbl: 'HBL', mbl: 'MBL', obl: 'HBL (OBL)', line_mbl: 'Line MBL' }

/** One BL of the booking as the bls table holds it (role House or Master; bl_type Draft, Original, Surrender, Seaway or RFS). */
export interface KlBlpBl { role: string; blNumber: string | null; blType: string | null; status: string | null; issuedAt: string | null }

export interface KlBlpBooking {
  id: string
  ref: string
  direction: 'Export' | 'Import'
  customer: string
  /** kl_booking_statuses status, with Closed from the Close step */
  status: string
  cancelled: boolean
  /** bookings.eta and the last vessel leg's ETA at destination; the leg wins when it has one */
  eta: string | null
  legEta: string | null
  etd: string | null
  hblNo: string | null
  mblNo: string | null
  hblDate: string | null
  mblDate: string | null
  arrivalDate: string | null
  shippedOnBoard: string | null
  bls: KlBlpBl[]
  /** lc_ key to its done day (yyyy-mm-dd) */
  ticks: Record<string, string>
  /** DO desk: HBL surrendered or seaway confirmed (kl_do_checks.hbl_surrendered_at) */
  doHblOk: boolean
  /** DO desk: the line's DO received (kl_do_checks.line_do_received_at) */
  doLineOk: boolean
  /** a delivery order is issued (not voided) */
  doIssued: boolean
  /** first box date for "Sailed", and for "Vessel arrived" or "Discharged" */
  sailedOn: string | null
  arrivedOn: string | null
  /** every box on the booking has a "Delivered" or "Empty returned" date (false when no box is known) */
  boxesDone: boolean
}

export interface KlBlpRow {
  key: string
  bookingId: string
  ref: string
  customer: string
  direction: 'Export' | 'Import'
  kind: KlBlKind
  blNos: string[]
  type: KlBlType
  status: string
  etaPod: string | null
  since: string | null
  daysPending: number | null
  red: boolean
  redWhy: string | null
  doneKey: string
  actions: KlBlAction[]
}

const day = (v: string | null | undefined): string | null => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null)
const addDays = (d: string, n: number): string => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const daysBetween = (a: string, b: string): number => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000)
const earliest = (l: (string | null | undefined)[]): string | null => l.map(day).filter((d): d is string => !!d).sort()[0] ?? null
const uniq = (l: (string | null | undefined)[]): string[] => l.map((v) => (v ?? '').trim()).filter((v, i, a) => !!v && a.indexOf(v) === i)
const live = (b: KlBlpBl) => (b.status ?? '') !== 'Cancelled'
const issued = (b: KlBlpBl) => b.status === 'Issued' || b.status === 'Released'

/** How a BL prints, in the list's words: Original is an OBL, Surrender and express release (RFS) are telex, Seaway is seaway. */
export function klBlTypeOf(blType: string | null | undefined): KlBlType {
  if (blType === 'Original') return 'OBL'
  if (blType === 'Surrender' || blType === 'RFS' || blType === 'Express') return 'Telex'
  if (blType === 'Seaway') return 'Seaway'
  return 'Not set'
}
function typeOfAll(bls: KlBlpBl[]): KlBlType {
  const t = uniq(bls.map((b) => klBlTypeOf(b.blType)).filter((x) => x !== 'Not set')) as KlBlType[]
  return t[0] ?? 'Not set'
}
/** The action that fits the export BL's type comes first; the other two stay offered (an OBL can still be telexed). */
export function klExportActions(type: KlBlType): KlBlAction[] {
  const first: KlBlAction = type === 'Telex' ? 'telex' : type === 'Seaway' ? 'seaway' : 'surrendered'
  return [first, ...(['surrendered', 'telex', 'seaway'] as KlBlAction[]).filter((a) => a !== first)]
}
function exportStatus(type: KlBlType): string {
  if (type === 'OBL') return 'Issued, not surrendered'
  if (type === 'Telex') return 'Issued, not telexed'
  if (type === 'Seaway') return 'Issued, seaway not released'
  return 'Issued, not released'
}

/** ETA at the port of discharge: the last vessel leg's ETA when set, otherwise the booking's ETA. */
export const klEtaPod = (b: Pick<KlBlpBooking, 'eta' | 'legEta'>): string | null => day(b.legEta) ?? day(b.eta)

/** True for a booking that never shows on BL pending: cancelled, voided or closed. */
export function klBlpFinished(b: Pick<KlBlpBooking, 'cancelled' | 'status' | 'ticks'>): boolean {
  return b.cancelled || ['Cancelled', 'Closed', 'Void', 'Voided'].includes(b.status) || !!b.ticks.lc_close
}

/** Every pending row of one booking (none, one or two), with its red flag for today (yyyy-mm-dd, India). */
export function klBlPendingOf(b: KlBlpBooking, today: string): KlBlpRow[] {
  // every empty is back (the stage says so): the BL holds nothing up any more
  if (klBlpFinished(b) || b.boxesDone || b.status === 'Empty returned') return []
  const out: KlBlpRow[] = []
  const etaPod = klEtaPod(b)
  const house = b.bls.filter((x) => x.role === 'House' && live(x))
  const master = b.bls.filter((x) => x.role === 'Master' && live(x))
  const sailed = earliest([b.sailedOn, b.shippedOnBoard])
  const row = (kind: KlBlKind, r: Omit<KlBlpRow, 'key' | 'bookingId' | 'ref' | 'customer' | 'direction' | 'kind' | 'etaPod' | 'daysPending' | 'doneKey'>): KlBlpRow => ({
    key: `${b.id}:${kind}`, bookingId: b.id, ref: b.ref, customer: b.customer, direction: b.direction, kind, etaPod,
    daysPending: r.since ? Math.max(0, daysBetween(r.since, today)) : null, doneKey: KL_BL_DONE_KEY[kind], ...r,
  })

  if (b.direction === 'Export') {
    // red from 3 days before ETA POD (and after it)
    const red = !!etaPod && today >= addDays(etaPod, -3)
    const redWhy = !red || !etaPod ? null : today > etaPod ? 'Past ETA POD' : today === etaPod ? 'Arrives today' : `Arrives in ${plural(daysBetween(today, etaPod), 'day')}`

    // HBL: issued (or released to the shipper) and not yet surrendered, telexed or seaway released
    const hIssued = house.filter(issued)
    const hblIssued = house.length ? hIssued.length > 0 : !!(b.hblNo?.trim() && (b.ticks.lc_hbl_released || day(b.hblDate)))
    if (hblIssued && !b.ticks[KL_BL_DONE_KEY.hbl]) {
      const type = typeOfAll(hIssued)
      out.push(row('hbl', {
        blNos: house.length ? uniq(hIssued.map((x) => x.blNumber)) : uniq([b.hblNo]), type, status: exportStatus(type),
        since: earliest(hIssued.map((x) => x.issuedAt)) ?? day(b.ticks.lc_hbl_released) ?? day(b.hblDate) ?? sailed,
        red, redWhy, actions: klExportActions(type),
      }))
    }
    // MBL: received from the line and not yet surrendered, telexed or seaway released with the line
    const mIssued = master.filter(issued)
    const mblIssued = !!b.ticks.lc_mbl_received || mIssued.length > 0 || !!(b.mblNo?.trim() && day(b.mblDate))
    if (mblIssued && !b.ticks[KL_BL_DONE_KEY.mbl]) {
      const type = typeOfAll(mIssued)
      out.push(row('mbl', {
        blNos: uniq([...mIssued.map((x) => x.blNumber), ...(mIssued.length ? [] : [b.mblNo])]), type, status: exportStatus(type),
        since: day(b.ticks.lc_mbl_received) ?? earliest(mIssued.map((x) => x.issuedAt)) ?? day(b.mblDate) ?? sailed,
        red, redWhy, actions: klExportActions(type),
      }))
    }
    return out
  }

  // Import: nothing is pending once the DO is issued (the DO desk needs both the OBL and the line's DO first)
  if (b.doIssued) return out
  const arrived = earliest([b.arrivedOn, day(b.arrivalDate) && day(b.arrivalDate)! <= today ? b.arrivalDate : null, etaPod && etaPod <= today ? etaPod : null])

  // OBL: the consignee hands in the original HBL. A seaway, surrendered or express-release HBL, or a released one, needs no OBL
  // (the same rule the DO desk uses), and the DO desk's own "HBL surrendered" tick counts as received.
  const hIssued = house.filter(issued)
  const hblIssued = house.length ? hIssued.length > 0 || !!b.ticks.lc_hbl_issued : !!(b.hblNo?.trim())
  const noOblNeeded = house.some((x) => x.status === 'Released' || ['Seaway', 'Surrender', 'RFS'].includes(x.blType ?? ''))
  if (hblIssued && !noOblNeeded && !b.doHblOk && !b.ticks[KL_BL_DONE_KEY.obl]) {
    out.push(row('obl', {
      blNos: house.length ? uniq((hIssued.length ? hIssued : house).map((x) => x.blNumber)) : uniq([b.hblNo]), type: 'OBL', status: 'OBL not handed in',
      since: earliest((hIssued.length ? hIssued : house).map((x) => x.issuedAt)) ?? day(b.ticks.lc_hbl_issued) ?? day(b.hblDate) ?? sailed,
      red: !!arrived, redWhy: arrived ? 'Vessel arrived' : null, actions: ['obl_received'],
    }))
  }
  // Line MBL: the line has not released its MBL to Kinetic yet. Counted from sailing, or once the MBL is known. The DO desk's
  // "line's DO received" tick counts as released.
  const mblKnown = master.length > 0 || !!b.mblNo?.trim()
  const goneOut = !!sailed || !!b.arrivedOn || (!!day(b.etd) && day(b.etd)! <= today)
  if ((mblKnown || goneOut) && !b.doLineOk && !b.ticks[KL_BL_DONE_KEY.line_mbl]) {
    out.push(row('line_mbl', {
      blNos: uniq([...master.map((x) => x.blNumber), ...(master.length ? [] : [b.mblNo])]), type: typeOfAll(master), status: 'Line MBL not released',
      since: sailed ?? (day(b.etd) && day(b.etd)! <= today ? day(b.etd) : null) ?? day(b.mblDate),
      red: false, redWhy: null, actions: ['line_released'],
    }))
  }
  return out
}

function plural(n: number, one: string): string { return `${n} ${n === 1 ? one : `${one}s`}` }

/** The whole list for today: red first, then the soonest ETA POD, then the longest pending. */
export function klBlPendingRows(bookings: KlBlpBooking[], today: string): KlBlpRow[] {
  return bookings.flatMap((b) => klBlPendingOf(b, today)).sort((a, b) =>
    Number(b.red) - Number(a.red)
    || (a.etaPod ?? '9999-12-31').localeCompare(b.etaPod ?? '9999-12-31')
    || (b.daysPending ?? -1) - (a.daysPending ?? -1)
    || a.ref.localeCompare(b.ref, undefined, { numeric: true }))
}

/** Counts for the Home card: rows pending and how many are red. */
export function klBlPendingCount(rows: KlBlpRow[]): { n: number; red: number; export: number; import: number } {
  return { n: rows.length, red: rows.filter((r) => r.red).length, export: rows.filter((r) => r.direction === 'Export').length, import: rows.filter((r) => r.direction === 'Import').length }
}
