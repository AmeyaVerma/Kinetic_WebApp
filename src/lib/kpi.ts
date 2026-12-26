import type {
  Approval,
  CustomerRecord,
  Employee,
  LeaveRequest,
  Booking,
  BlState,
  FfShipment,
  FleetContainer,
  MilestoneEntry,
  MnrJob,
} from './types'
import { deriveStatus } from './milestones'
import { docStatusOf } from './docStatus'
import { worksHere } from './hr'

/**
 * Every KPI, defined exactly once (spec M6).
 *
 * The cards used to disagree with the rows beneath them, and each
 * disagreement had the same cause: the card and the table asked different
 * questions. BL Drafts read the milestone-derived status while the column
 * beside it read the BL's own lifecycle. Under Repair counted containers
 * flagged as such while Open Jobs counted jobs. Total GP added an estimate
 * to an actual and printed the result as one figure.
 *
 * So these functions return the *rows*, not a number. A card shows
 * `rows.length` and the table under it renders the same array, which makes
 * "every KPI card equals the row count under it" true by construction rather
 * than by vigilance.
 */

/* ── Bookings ─────────────────────────────────────────────────── */

/**
 * Bookings in the active company that are not void.
 *
 * Cancelled bookings stay counted: a cancellation is a real thing that
 * happened to a real booking, and the business still wants it in the total.
 * Void means the record should never have existed, which is why the two were
 * separated in the first place.
 */
export function totalBookings(bookings: Booking[]): Booking[] {
  return bookings.filter((b) => !b.voided)
}

/**
 * Sailed reached, Arrived not yet reached.
 *
 * Read off the same status ladder the table's Status column uses rather than
 * by poking at milestone keys here, so the two cannot drift. An import has no
 * sailing step of its own — it enters the ladder at Arrived — so nothing is
 * ever in transit on the import side, which is the truthful answer.
 */
export function inTransit(bookings: Booking[], milestones: MilestoneEntry[]): Booking[] {
  return bookings.filter((b) => {
    const mine = milestones.filter((m) => m.bookingId === b.id)
    return deriveStatus(b.direction, mine, b.cancelled) === 'Sailed'
  })
}

/**
 * Bookings whose BL is in Draft or Awaiting approval.
 *
 * This is the one M6 named outright: the card said 0 while twenty-odd rows
 * showed Draft. The card was reading the booking's milestone status, where
 * "BL Draft" is a narrow stage a booking passes through; the column was
 * reading the BL's own lifecycle, where Draft is where most BLs sit. The
 * BL's lifecycle is the honest answer, so both now use it.
 */
export function blDrafts(bookings: Booking[], blStates: BlState[]): Booking[] {
  return bookings.filter((b) => {
    const status = docStatusOf(blStates.find((x) => x.bookingId === b.id))
    return status === 'Draft' || status === 'Sent'
  })
}

export function byDirection(bookings: Booking[], direction: 'Export' | 'Import'): Booking[] {
  return bookings.filter((b) => b.direction === direction)
}

export function deliveredOrArrived(bookings: Booking[], milestones: MilestoneEntry[]): Booking[] {
  return bookings.filter((b) => {
    const mine = milestones.filter((m) => m.bookingId === b.id)
    const status = deriveStatus(b.direction, mine, b.cancelled)
    return status === 'Delivered' || status === 'Arrived' || status === 'Closed'
  })
}

/* ── Approvals ────────────────────────────────────────────────── */

/**
 * All pending approvals, repair estimates included.
 *
 * The MNR page used to count only `repair_estimate` rows and call it the
 * approval queue, so a repair waiting on an Admin showed as zero whenever
 * the request had been raised through any other route.
 */
export function pendingApprovals(approvals: Approval[]): Approval[] {
  return approvals.filter((a) => a.status === 'Pending')
}

export function pendingRepairApprovals(approvals: Approval[]): Approval[] {
  return pendingApprovals(approvals).filter((a) => a.entityType === 'repair_estimate')
}

/* ── Fleet and repairs ────────────────────────────────────────── */

/** A repair job that has not been closed. */
export function openRepairJobs(jobs: MnrJob[]): MnrJob[] {
  return jobs.filter((j) => j.stage !== 'Closed')
}

/**
 * Containers with an open repair job.
 *
 * Not containers whose status field says 'Under Repair'. Those two numbers
 * drifted apart (5 against 3) because the status is set by hand and the job
 * is the actual work, and the spec settles it in favour of the job.
 */
export function containersUnderRepair(
  fleet: FleetContainer[],
  jobs: MnrJob[],
): FleetContainer[] {
  const busy = new Set(openRepairJobs(jobs).map((j) => j.containerId))
  return fleet.filter((f) => busy.has(f.id))
}

export function containersAvailable(fleet: FleetContainer[], jobs: MnrJob[]): FleetContainer[] {
  const busy = new Set(openRepairJobs(jobs).map((j) => j.containerId))
  return fleet.filter((f) => f.status === 'Available' && !busy.has(f.id))
}

/* ── Gross profit ─────────────────────────────────────────────── */

/**
 * Sell minus cost, kept apart.
 *
 * A shipment whose vendor bills have all arrived has an actual GP; one still
 * carrying quoted buy figures has an estimate. Adding the two produced the
 * "$-50 against roughly $2,150" the spec caught — a single number that was
 * true of neither set. The spec's instruction is blunt: never one number.
 */
export interface GpSplit {
  estimated: number
  actual: number
  estimatedCount: number
  actualCount: number
}

export function gpSplit(shipments: FfShipment[]): GpSplit {
  const split: GpSplit = { estimated: 0, actual: 0, estimatedCount: 0, actualCount: 0 }
  for (const s of shipments) {
    const allBilled = s.vendorLines.length > 0 && s.vendorLines.every((v) => v.billedAmount !== null)
    const cost = s.vendorLines.reduce(
      (a, v) => a + (v.billedAmount !== null ? v.billedAmount : v.buyAmount),
      0,
    )
    const gp = s.sellAmount - cost
    if (allBilled) {
      split.actual += gp
      split.actualCount += 1
    } else {
      split.estimated += gp
      split.estimatedCount += 1
    }
  }
  return split
}

/* ── Freight (RKS) ────────────────────────────────────────────── */

/** Freight shipments not yet closed. */
export const ffOpen = (parents: FfShipment[]): FfShipment[] => parents.filter((f) => f.stage !== 'Closed')
export const ffInTransit = (parents: FfShipment[]): FfShipment[] => parents.filter((f) => f.stage === 'Export & Transit')
export const ffInDocumentation = (parents: FfShipment[]): FfShipment[] => parents.filter((f) => f.stage === 'Documentation')

/* ── HR ───────────────────────────────────────────────────────── */

/** Today in India (the business's calendar), as YYYY-MM-DD. */
export const todayIst = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())

/** Everyone who has not exited. The Employees tab shows these rows by default. */
export const headcount = (employees: Employee[]): Employee[] => employees.filter(worksHere)
export const onProbation = (employees: Employee[]): Employee[] => employees.filter((e) => e.status === 'Probation')
/** Approved leave that covers today (India date). */
export const onLeaveToday = (leave: LeaveRequest[], today = todayIst()): LeaveRequest[] =>
  leave.filter((r) => r.status === 'Approved' && r.from <= today && r.to >= today)
/** Leave requests waiting for a decision: the rows of the Leave tab with status Pending. */
export const pendingLeave = (leave: LeaveRequest[]): LeaveRequest[] => leave.filter((r) => r.status === 'Pending')
/** Employee documents that expire within 60 days (or already have), with their owner. */
export function docsExpiring(employees: Employee[], days = 60): { employee: Employee; doc: Employee['documents'][number] }[] {
  const limit = Date.now() + days * 86_400_000
  return headcount(employees).flatMap((employee) =>
    employee.documents.filter((d) => d.expiry && new Date(d.expiry).getTime() < limit).map((doc) => ({ employee, doc })),
  )
}

/* ── Customers ────────────────────────────────────────────────── */

export const customersActive = (c: CustomerRecord[]): CustomerRecord[] => c.filter((x) => x.status === 'Active')
export const customersPortalEnabled = (c: CustomerRecord[]): CustomerRecord[] => c.filter((x) => x.portalEnabled)
export const customersPendingCredit = (c: CustomerRecord[]): CustomerRecord[] => c.filter((x) => x.pendingCreditRequest != null)
export const customersBlacklisted = (c: CustomerRecord[]): CustomerRecord[] => c.filter((x) => x.status === 'Blacklisted')

/* ── Accounts ─────────────────────────────────────────────────── */

export interface InvoiceLike {
  type: string
  status: string
  total_inr: number | string | null
  zoho_invoice_id?: string | null
}
const LIVE = (r: InvoiceLike) => r.status !== 'Cancelled' && r.status !== 'Void'
/** Sales invoices that still have money owing: paid, cancelled and void ones drop out (same rule as the ageing report). */
export const openSalesInvoices = <T extends InvoiceLike>(sales: T[]): T[] => sales.filter((r) => r.status !== 'Paid' && LIVE(r))
export const sumInr = (rows: InvoiceLike[]): number => rows.reduce((a, r) => a + Number(r.total_inr || 0), 0)
/** Live records (sales or vendor) that have not reached Zoho. */
export const notInZoho = <T extends InvoiceLike>(rows: T[]): T[] => rows.filter((r) => LIVE(r) && !r.zoho_invoice_id)

/* ── RKS Home (Phase 8): counts only, never money ─────────────────────────────────────────────────
   Every number on the RKS Home is defined here and returns the rows it counts, so a card and the list it opens always agree.
   Test bookings and deleted bookings are left out when the rows are loaded (src/lib/rksHome.ts). */

export interface HomeBooking {
  id: string
  ref: string
  type: 'Import' | 'Export' | ''
  pol: string
  pod: string
  line: string
  stage: string
  closed: boolean
  created: string
  podEta: string | null
  polEtd?: string | null
  lastAt: string | null
  containers: number
}
export interface HomeContainer { shipmentId: string; size: string }
export interface HomeStep { direction: string; seq: number; name: string; code?: string | null }
export interface HomeData {
  bookings: HomeBooking[]
  containers: HomeContainer[]
  /** the document slots that have a file, per booking */
  slots: Map<string, Set<string>>
  /** the end of free time (ISO day) from the booking's issued CAN */
  freeEnds: Map<string, string>
  steps: HomeStep[]
  /** bookings with an open exception (Rolled, Vessel delayed, Missed cut-off, Customs hold, Damage, Shortage) */
  exceptionIds?: Set<string>
}

/** The calendar day in India of a timestamp, as YYYY-MM-DD. */
export const istDay = (ts: string | number | Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(ts))
export const monthOf = (day: string): string => day.slice(0, 7)
export const addMonths = (ym: string, n: number): string => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7) }
export const addDaysIso = (day: string, n: number): string => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

/** Bookings made in a month (YYYY-MM). */
export const homeBookingsIn = (b: HomeBooking[], ym: string): HomeBooking[] => b.filter((x) => monthOf(istDay(x.created)) === ym)
/** The containers of the bookings made in a month, taken from the booking containers table. */
export function homeContainersIn(d: HomeData, ym: string): HomeContainer[] {
  const ids = new Set(homeBookingsIn(d.bookings, ym).map((x) => x.id))
  return d.containers.filter((c) => ids.has(c.shipmentId))
}
/** 40' includes 40' HC and every 40-foot type; everything else that starts with 20 is a 20'. */
export const containerFeet = (size: string): '20' | '40' | '' => (/^\s*40/.test(size) ? '40' : /^\s*20/.test(size) ? '20' : '')

const seqOf = (steps: HomeStep[], dir: string, name: string | null | undefined): number =>
  steps.find((s) => s.direction === dir && s.name.toLowerCase() === String(name ?? '').toLowerCase())?.seq ?? 0
/** R5f: the steps these cards compare against are read by step code (the names changed in R5). A step with no equivalent returns the far end, so an upper bound never cuts. */
const STEP_CODE: Record<string, string> = {
  'Export|Sailed (on board)': 'exp_sailed',
  'Import|Vessel sailed from origin': 'imp_bl_confirm',
  'Import|Arrived at POD': 'imp_discharged',
}
const stepSeq = (steps: HomeStep[], dir: string, name: string): number => {
  const code = STEP_CODE[`${dir}|${name}`]
  const hit = code ? steps.find((s) => s.direction === dir && s.code === code) : undefined
  return hit ? hit.seq : name === 'Arrived at destination' ? Number.MAX_SAFE_INTEGER : 0
}

/** In transit: past Sailed (Export) or Vessel sailed (Import) and not yet Arrived. */
export function homeInTransit(d: HomeData): HomeBooking[] {
  return d.bookings.filter((b) => {
    if (b.closed || !b.type) return false
    const at = seqOf(d.steps, b.type, b.stage)
    return b.type === 'Export' ? at >= stepSeq(d.steps, 'Export', 'Sailed (on board)') && at < stepSeq(d.steps, 'Export', 'Arrived at destination')
                               : at >= stepSeq(d.steps, 'Import', 'Vessel sailed from origin') && at < stepSeq(d.steps, 'Import', 'Arrived at POD')
  })
}
/** Arriving this week: Import bookings with a POD ETA from today to six days ahead (seven days). */
export const homeArriving = (b: HomeBooking[], today: string, fromOffset = 0): HomeBooking[] =>
  b.filter((x) => x.type === 'Import' && !x.closed && !!x.podEta && x.podEta.slice(0, 10) >= addDaysIso(today, fromOffset) && x.podEta.slice(0, 10) <= addDaysIso(today, fromOffset + 6))
/** Documents pending: an Export past Sailed without MBL or HBL; an Import past Arrived at POD without DO or CAN. */
export function homeDocsPending(d: HomeData): HomeBooking[] {
  return d.bookings.filter((b) => {
    if (b.closed || !b.type) return false
    const at = seqOf(d.steps, b.type, b.stage)
    const have = d.slots.get(b.id) ?? new Set<string>()
    return b.type === 'Export'
      ? at >= stepSeq(d.steps, 'Export', 'Sailed (on board)') && (!have.has('MBL') || !have.has('HBL'))
      : at >= stepSeq(d.steps, 'Import', 'Arrived at POD') && (!have.has('DO') || !have.has('CAN'))
  })
}
/** Free time ending in the next 3 days (today included), from the CAN's end of free time. */
export const homeFreeTimeEnding = (d: HomeData, today: string): HomeBooking[] =>
  d.bookings.filter((b) => { const e = d.freeEnds.get(b.id); return !b.closed && !!e && e >= today && e <= addDaysIso(today, 3) })
/** F1: open bookings whose last ticked step (or creation date, if none is ticked) is MORE than 7 days old, or whose ETD has passed with nothing ticked. */
export const homeStale = (b: HomeBooking[], today: string): HomeBooking[] =>
  b.filter((x) => !x.closed && (istDay(x.lastAt ?? x.created) < addDaysIso(today, -7)
    // 11 Dec (Siddharth): also an open booking whose ETD has passed with nothing ticked, even if it is newer than 7 days
    || (!x.lastAt && !!x.polEtd && istDay(x.polEtd) < today)))
/** A6: this month's TEU. A 20' container = 1 TEU, a 40' (or 45') = 2. Counts the containers of the bookings made in month `ym`; test bookings are already out of HomeData. */
export function homeTeu(d: HomeData, ym: string): { teu: number; n20: number; n40: number } {
  const ids = new Set(homeBookingsIn(d.bookings, ym).map((b) => b.id))
  let n20 = 0, n40 = 0
  for (const c of d.containers) {
    if (!ids.has(c.shipmentId)) continue
    const size = (c.size.match(/\d{2}/) ?? [''])[0]
    if (size === '20') n20++
    else if (size === '40' || size === '45') n40++
  }
  return { teu: n20 + n40 * 2, n20, n40 }
}
/** This month's TEU split by booking direction (Import vs Export), same 20' = 1, 40'/45' = 2 rule. */
export function homeTeuByDirection(d: HomeData, ym: string): { imp: number; exp: number } {
  const dir = new Map(homeBookingsIn(d.bookings, ym).map((b) => [b.id, b.type]))
  let imp = 0, exp = 0
  for (const c of d.containers) {
    const t = dir.get(c.shipmentId)
    if (!t) continue
    const size = (c.size.match(/\d{2}/) ?? [''])[0]
    const teu = size === '20' ? 1 : size === '40' || size === '45' ? 2 : 0
    if (t === 'Import') imp += teu
    else if (t === 'Export') exp += teu
  }
  return { imp, exp }
}
/** Open bookings. */
export const homeOpen = (b: HomeBooking[]): HomeBooking[] => b.filter((x) => !x.closed)
export const homeLane = (b: HomeBooking): string => `${b.pol || '—'} → ${b.pod || '—'}`

/** The list a Home number opens (/freight?kpi=<key>): one function per key, the same one the card counts with. */
export const HOME_KPI_LABEL: Record<string, string> = {
  month_bookings: 'Bookings this month', month_import: 'Import bookings this month', month_export: 'Export bookings this month',
  in_transit: 'In transit', arriving: 'Arriving this week', docs_pending: 'Documents pending', free_time: 'Free time ending in 3 days',
  stale: 'Lifecycle not updated in 7 days', open: 'Open bookings', exceptions: 'Open exceptions',
}
export function homeKpiRows(key: string, d: HomeData, today = todayIst()): HomeBooking[] | null {
  const ym = monthOf(today)
  switch (key) {
    case 'month_bookings': return homeBookingsIn(d.bookings, ym)
    case 'month_import': return homeBookingsIn(d.bookings, ym).filter((b) => b.type === 'Import')
    case 'month_export': return homeBookingsIn(d.bookings, ym).filter((b) => b.type === 'Export')
    case 'in_transit': return homeInTransit(d)
    case 'arriving': return homeArriving(d.bookings, today)
    case 'docs_pending': return homeDocsPending(d)
    case 'free_time': return homeFreeTimeEnding(d, today)
    case 'stale': return homeStale(d.bookings, today)
    case 'open': return homeOpen(d.bookings)
    case 'exceptions': return d.bookings.filter((b) => d.exceptionIds?.has(b.id))
    default: return null
  }
}

/* ── Home (U3): overdue invoices ───────────────────────────────────────────
   One definition of "overdue": a live Tax Invoice that is unpaid, whose due date is before today, in this company only (RLS), never a test,
   and never on the day it was made. Returns the rows, so the card count, the INR / USD sums and the Reports list all agree. */
export interface OverdueInvoiceRow {
  id: string
  due_date: string | null
  created_at: string
  currency: string | null
  grand_total: number | null
  total_inr: number | null
}
export function overdueInvoices<T extends OverdueInvoiceRow>(rows: T[], today = todayIst()): T[] {
  return rows.filter((r) => !!r.due_date && r.due_date < today && istDay(r.created_at) < today)
}
export function overdueSum(rows: OverdueInvoiceRow[], currency: 'INR' | 'USD'): number {
  return rows.filter((r) => (r.currency || 'INR') === currency).reduce((a, r) => a + Number(currency === 'INR' ? (r.total_inr ?? r.grand_total ?? 0) : (r.grand_total ?? 0)), 0)
}

/* ── 7 Dec (Phase 28): RKS shipments and containers by customer, agent, POL and POD ── */
/** The shipments these reports count: not test, not cancelled, not deleted, and not a child HBL of a consol (the consol counts once).
 *  RKS has no legacy import in ff_shipments, so nothing else is left out. */
export const reportableShipments = (s: FfShipment[]): FfShipment[] => s.filter((f) => !f.isTest && f.workflowStatus !== 'Cancelled' && !f.parentId)
export type ShipmentGroupKey = 'customer' | 'agent' | 'pol' | 'pod'
export interface ShipmentGroupRow { name: string; shipments: number; containers: number }
const groupName = (f: FfShipment, k: ShipmentGroupKey): string =>
  k === 'customer' ? (f.customerName?.trim() || 'Unassigned')
    : k === 'agent' ? (f.agentName?.trim() || '(no agent yet)')
    : k === 'pol' ? (f.portOfLoading?.trim() || f.origin?.trim() || '(no POL)')
    : (f.destination?.trim() || '(no POD)')
/** One row per name with shipments and containers, most containers first (Siddharth, 7 Dec). containersOf decides how a shipment's containers are counted. */
export function shipmentsBy(shipments: FfShipment[], k: ShipmentGroupKey, containersOf: (f: FfShipment) => number): ShipmentGroupRow[] {
  const m = new Map<string, ShipmentGroupRow>()
  for (const f of shipments) {
    const n = groupName(f, k)
    const r = m.get(n) ?? { name: n, shipments: 0, containers: 0 }
    r.shipments += 1
    r.containers += containersOf(f)
    m.set(n, r)
  }
  return [...m.values()].sort((a, b) => b.containers - a.containers || b.shipments - a.shipments || a.name.localeCompare(b.name))
}
