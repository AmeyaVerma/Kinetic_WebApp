import { alertLine, sevOf, type KlCutoffAlert } from './klCutoffRules'
import type { FleetGroup, FleetStatus } from '../../lib/klDomain'

/**
 * P11 K01 Home: the pure parts (no database import), so the domain tests can run them.
 * The data comes from 1012 (kl_home_steps, kl_home_fleet, kl_home_money), 1002 (kl_fleet_summary) and 1005 (kl_dnd_board).
 */
export interface HomeStep {
  bookingId: string
  bookingRef: string
  direction: string
  customer: string | null
  status: string
  step: string
  stepLabel: string
  dueOn: string | null
  detail: string | null
}
export interface FleetPortRow { port: string; available: number; outOrLoaded: number; mnr: number; need: number }
export interface MoneyRow { section: 'month' | 'dnd'; line: string; currency: string | null; amount: number | null; note: string | null }
export interface PastFreeRow { containerNo: string; customer: string | null; direction: string; over: number }

/** "Bookings by step", in the order the work runs. */
export const STEP_COUNT_LABEL: Record<string, string> = {
  cro: 'Waiting for CRO',
  vgm: 'Empty out, waiting VGM or SI',
  hbl: 'HBL draft with customer',
  sail: 'BL approved, waiting to sail',
  prealert: 'Sailed, BL not released',
  arrival: 'Import arriving this week',
  return: 'Empty return due',
  hold: 'On hold',
}
const ORDER = Object.keys(STEP_COUNT_LABEL)

export function stepCounts(steps: HomeStep[]): { key: string; label: string; n: number }[] {
  const n = new Map<string, number>()
  for (const s of steps) n.set(s.step, (n.get(s.step) ?? 0) + 1)
  return ORDER.filter((k) => k !== 'hold' || (n.get(k) ?? 0) > 0).map((k) => ({ key: k, label: STEP_COUNT_LABEL[k], n: n.get(k) ?? 0 }))
}

const dayNo = (iso: string) => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000)

/** The badge beside a step: how far its date is from today. */
export function dueBadge(due: string | null, today: string): { text: string; tone: 'bad' | 'warn' | 'muted' } {
  if (!due) return { text: 'Open', tone: 'muted' }
  const d = dayNo(due) - dayNo(today)
  if (d < 0) return { text: `${-d} day${d === -1 ? '' : 's'} late`, tone: 'bad' }
  if (d === 0) return { text: 'Due today', tone: 'warn' }
  if (d === 1) return { text: 'Tomorrow', tone: 'muted' }
  return { text: `In ${d} days`, tone: 'muted' }
}

/** "Your list today": the steps whose date has come or comes in the next two days first, then the rest, at most `max`. */
export function todayList(steps: HomeStep[], today: string, max = 6): HomeStep[] {
  const t = dayNo(today)
  const key = (s: HomeStep) => (s.dueOn ? dayNo(s.dueOn) : t + 10_000)
  return steps.filter((s) => s.step !== 'hold').sort((a, b) => key(a) - key(b) || a.bookingRef.localeCompare(b.bookingRef)).slice(0, max)
}

/** Boxes still running past their free days, most days over first. Days only; amounts never pass through here. */
export function pastFreeDays(rows: { containerNo: string; customer: string | null; direction: string; daysUsed: number; freeDays: number; clockEnd: string | null }[]): PastFreeRow[] {
  return rows
    .filter((r) => !r.clockEnd && r.daysUsed > r.freeDays)
    .map((r) => ({ containerNo: r.containerNo, customer: r.customer, direction: r.direction, over: r.daysUsed - r.freeDays }))
    .sort((a, b) => b.over - a.over || a.containerNo.localeCompare(b.containerNo))
}

/** Ports where export bookings in the next 14 days need more boxes than the port has available. */
export function shortPorts(rows: FleetPortRow[]): { port: string; short: number }[] {
  return rows.filter((r) => r.need > r.available).map((r) => ({ port: r.port, short: r.need - r.available })).sort((a, b) => b.short - a.short)
}

/** Money in its own currency, Indian grouping for rupees. */
export function fmtMoney(cur: string | null, v: number | null | undefined): string {
  if (v == null) return ''
  const c = (cur ?? '').toUpperCase()
  const sym = c === 'INR' ? '₹' : c === 'USD' ? '$' : c === 'EUR' ? '€' : c
  const n = Math.round(Number(v)).toLocaleString(c === 'INR' ? 'en-IN' : 'en-US')
  return `${sym} ${n}`.trim()
}

export function greeting(hour: number): string {
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
}

/* ── 17 Dec build (audit rows 006 and 007): the counts behind the Kinetic Home. Pure, so tests/kinetic can run them. ── */

/**
 * 006b: the approval kinds Home counts under "Waiting for your approval" (money, legal and release risk). Every other kind stays on
 * the Approvals page and in the bell, and each kind can still be ticked per person in Permissions (appr.type.<kind>.use).
 * This list changes only what Home shows; who may decide what is still the server's rule.
 */
export const HOME_APPROVAL_KEEP = [
  'invoice_note', 'credit_note', // credit and debit notes
  'discount',
  'mark_as_paid',
  'invoice_identity', 'identity_change', // invoice identity, party name, tax or bank change
  'do_release', 'invoice_release', // BL or DO release before payment
  'bl_draft_to_real', // an Original, Surrender, Seaway or Express BL waiting for our signature (24 Dec)
  'dnd_waiver', 'detention_waiver_early', // D&D waiver and early waiver release
  'booking_reopen', // edit a closed booking
  'soa_reopen', 'statement_reopen', 'soa_no_carry', // SOA or statement reopen, no carry-forward
  'agent_charges', // agent agreed charges
  'hazardous_cargo',
  'sanctions_check',
  'portal_waiver',
  'portal_soa_dispute', // agent statement dispute
] as const

/** 006b: the kinds Home leaves out for now (they become work items, not approvals). Listed so Ameya can read both lists. */
export const HOME_APPROVAL_OFF = [
  'booking_field_edit', 'ff_field_edit', 'booking_change', 'booking_hold', 'booking_resume', 'booking_reuse', 'booking_delete',
  'master_addition', 'master_change', 'bl_edit', 'amendment_request', 'document_request', 'booking_request', 'booking_close',
  'booking_costing', 'credit_hold', 'repair_estimate', 'leave_request', 'invoice', 'party_document', 'portal_account',
  'quotation_margin', 'vendor_bill_variance', 'oog_cargo', 'blacklist', 'agent_gate',
  'portal_si', 'portal_vgm', 'portal_bl_approve', 'portal_bl_change', 'portal_do_request', 'portal_payment_proof',
  'portal_gate_event', 'portal_survey', 'portal_soa_confirm', 'portal_hbl_change',
] as const

const KEEP = new Set<string>(HOME_APPROVAL_KEEP)
export const isImportantApproval = (entityType: string): boolean => KEEP.has(entityType)

/**
 * Test logins have no flag of their own on the login record: they are named "TEST ..." (TEST ops, TEST finance), or "Test1" / "Test2"
 * for the portal checks, and use an @kinetic-test.example or @fedrex-test.example address.
 */
export function isTestLogin(name: string | null | undefined, email?: string | null): boolean {
  if (email && /@[a-z0-9-]*-test\.example$/i.test(email.trim())) return true
  return /^test(\d+|[\s_.-]|$)/i.test(String(name ?? '').trim())
}

/** What the "Waiting for your approval" card counts: pending, an important kind, not asked by a test login. */
export function homeApprovals<T extends { entityType: string; requestedBy: string; status: string }>(rows: T[]): T[] {
  return rows.filter((a) => a.status === 'Pending' && isImportantApproval(a.entityType) && !isTestLogin(a.requestedBy))
}

/* ── Boxes (007a): from each box's state as the Fleet page reads it (klFleet.loadFleet), never from a second rule. ── */

export interface HomeBox {
  containerNo: string
  group: FleetGroup | 'Unknown'
  fleetStatus: FleetStatus | null
  port: string | null
  freeDays: number
  /** days since the box's last move (Fleet page's daysInState) */
  daysInState: number | null
}

export interface BoxCounts {
  /** every box except those off-hire or lost, the same total the Fleet page counts */
  total: number
  available: number
  outWithCustomer: number
  ladenAtPort: number
  onWater: number
  mnr: number
  /** part of M&R: empty back at the depot, survey not done yet */
  awaitingSurvey: number
  /** part of M&R: surveyed damaged or under repair */
  damaged: number
  onHold: number
  leasedOut: number
  unknown: number
}

export function boxCounts(boxes: HomeBox[]): BoxCounts {
  const c: BoxCounts = { total: 0, available: 0, outWithCustomer: 0, ladenAtPort: 0, onWater: 0, mnr: 0, awaitingSurvey: 0, damaged: 0, onHold: 0, leasedOut: 0, unknown: 0 }
  for (const b of boxes) {
    if (b.group === 'Out of fleet') continue
    c.total++
    switch (b.group) {
      case 'Available': c.available++; break
      case 'Out with customer': c.outWithCustomer++; break
      case 'Laden at port': c.ladenAtPort++; break
      case 'On water': c.onWater++; break
      case 'M&R': c.mnr++; if (b.fleetStatus === 'empty_returned') c.awaitingSurvey++; else c.damaged++; break
      case 'On hold': c.onHold++; break
      case 'Leased out': c.leasedOut++; break
      default: c.unknown++
    }
  }
  return c
}

const portKey = (p: string | null | undefined) => String(p ?? '').trim().replace(/\s+/g, ' ').toUpperCase()

/**
 * Fleet by port: the same box states, grouped by the port the box is at. `need` (boxes export bookings need in the next 14 days, from
 * kl_home_fleet) is joined by port name. A box with no port is left out of the table (it is still in the totals above).
 */
export function fleetByPort(boxes: HomeBox[], need: { port: string; need: number }[] = []): FleetPortRow[] {
  const rows = new Map<string, FleetPortRow>()
  const row = (p: string) => {
    const k = portKey(p)
    if (!rows.has(k)) rows.set(k, { port: k, available: 0, outOrLoaded: 0, mnr: 0, need: 0 })
    return rows.get(k)!
  }
  for (const b of boxes) {
    if (!portKey(b.port) || b.group === 'Out of fleet') continue
    const r = row(b.port!)
    if (b.group === 'Available') r.available++
    else if (b.group === 'Out with customer' || b.group === 'Laden at port' || b.group === 'On water') r.outOrLoaded++
    else if (b.group === 'M&R') r.mnr++
  }
  for (const n of need) if (portKey(n.port) && portKey(n.port) !== '—' && n.need > 0) row(n.port).need += n.need
  return [...rows.values()].sort((a, b) => (b.available + b.outOrLoaded + b.mnr) - (a.available + a.outOrLoaded + a.mnr) || a.port.localeCompare(b.port))
}

/** One box row of the free days board (klDnd.loadDndBoard), only the parts Home needs. Days only, never amounts. */
export interface HomeDndRow { containerNo: string; clockEnd: string | null; freeLeft: number; over: number }

/**
 * 007b "Boxes out too long": a box still with the customer past its free days. Read from the free days board when its clock runs, and
 * from the Fleet page's own "past free days" rule (out with customer, days since the last move over the box's free days) for a box the
 * board does not have yet. Each box once.
 */
export function boxesOutTooLong(boxes: HomeBox[], dnd: HomeDndRow[]): string[] {
  const out = new Set<string>()
  for (const r of dnd) if (!r.clockEnd && r.over > 0) out.add(r.containerNo)
  for (const b of boxes) {
    if ((b.fleetStatus === 'empty_out' || b.fleetStatus === 'full_out') && b.daysInState !== null && b.freeDays > 0 && b.daysInState + 1 > b.freeDays) out.add(b.containerNo)
  }
  return [...out].sort()
}

/** 007b "Free days ending soon": clock running, not over yet, free days run out within `days` days (today counts). */
export function freeDaysEndingSoon(dnd: HomeDndRow[], days = 3): string[] {
  return [...new Set(dnd.filter((r) => !r.clockEnd && r.over === 0 && r.freeLeft >= 0 && r.freeLeft <= days).map((r) => r.containerNo))].sort()
}

/* ── NVOCC bookings (006a, 006c, 007b) ── */

export interface HomeNvBooking {
  id: string
  ref: string
  direction: string
  /** the worked-out status (kl_booking_statuses), or the saved workflow status before that is switched on */
  status: string
  etd: string | null
  eta: string | null
  created: string | null
  cancelled: boolean
  haz: boolean
  hasMsds: boolean
  /** port of discharge, for the Arriving card (18 Dec) */
  pod?: string | null
  /** 24 Dec, Home like RKS: who, where from, volume and what is missing */
  customer?: string; pol?: string | null; vessel?: string; mbl?: string; boxes?: number; teu?: number
}

const CLOSED_STATUSES = new Set(['Closed', 'Cancelled', 'Void', 'Voided'])
const ON_WATER = new Set(['Sailed', 'BL released'])
const ARRIVED_OR_LATER = new Set(['Arrived', 'Delivered', 'Empty returned', 'Closed', 'Cancelled'])
const day = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : '')
export const addDaysIso = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

export const nvIsOpen = (b: HomeNvBooking) => !b.cancelled && !CLOSED_STATUSES.has(b.status)

/** Sweep item 4: the Home cards open the NVOCC list showing the same bookings they count (?show=open|water|arriving). */
export type NvHomeView = 'open' | 'water' | 'arriving'
export const NV_HOME_VIEWS: Record<NvHomeView, string> = { open: 'Open bookings', water: 'On board', arriving: 'Arriving, next 15 days' }
export const isNvHomeView = (v: string | null): v is NvHomeView => v === 'open' || v === 'water' || v === 'arriving'
export function nvInHomeView(view: NvHomeView, b: { status: string; cancelled: boolean; eta: string | null }, today: string): boolean {
  if (b.cancelled || CLOSED_STATUSES.has(b.status)) return false
  if (view === 'open') return true
  if (view === 'water') return ON_WATER.has(b.status)
  if (ARRIVED_OR_LATER.has(b.status)) return false
  const e = day(b.eta)
  return !!e && e >= today && e <= addDaysIso(today, NV_AHEAD_DAYS)
}

export interface NvCounts { open: number; madeThisMonth: number; onWater: number; arriving: number; etaMissing: number }

/** Home and the lists look 15 days ahead, as at RKS (Siddharth, 23 Dec; ops/data AHEAD_DAYS). */
export const NV_AHEAD_DAYS = 15
/** 40 and 45 foot boxes are 2 TEU, 20 foot 1. */
export const teuOfType = (t: string | null | undefined): number => (/(^|\D)(40|45)/.test(t ?? '') ? 2 : /(^|\D)20/.test(t ?? '') ? 1 : 0)
/** Bookings and TEU of one month (YYYY-MM), by the booking's own date. */
export const nvMonth = (rows: HomeNvBooking[], ym: string) => { const l = rows.filter((b) => !b.cancelled && day(b.created).startsWith(ym)); return { n: l.length, teu: l.reduce((t, b) => t + (b.teu ?? 0), 0) } }
/** Sailing in the next 15 days: not on the water yet, ETD from today. */
export const nvSailing = (b: Pick<HomeNvBooking, 'cancelled' | 'status' | 'etd'>, today: string) => !b.cancelled && !CLOSED_STATUSES.has(b.status) && !ON_WATER.has(b.status) && !ARRIVED_OR_LATER.has(b.status) && day(b.etd) >= today && day(b.etd) <= addDaysIso(today, NV_AHEAD_DAYS)
/** Every empty is back and the booking is still open: only closing is left. */
export const nvToClose = (b: HomeNvBooking) => !b.cancelled && b.status === 'Empty returned'

/** The NVOCC cards. Test bookings never reach here (the read leaves them out). */
export function nvoccCounts(rows: HomeNvBooking[], today: string): NvCounts {
  const open = rows.filter(nvIsOpen)
  const month = today.slice(0, 7)
  const end = addDaysIso(today, NV_AHEAD_DAYS)
  const before = open.filter((b) => !ARRIVED_OR_LATER.has(b.status))
  return {
    open: open.length,
    madeThisMonth: rows.filter((b) => !b.cancelled && day(b.created).startsWith(month)).length,
    onWater: open.filter((b) => ON_WATER.has(b.status)).length,
    arriving: before.filter((b) => { const e = day(b.eta); return !!e && e >= today && e <= end }).length,
    etaMissing: before.filter((b) => !day(b.eta)).length,
  }
}

/**
 * 006c / K-F59: the Arriving card. While bookings have no ETA, "0" would be wrong, so the card says how many have none.
 * `value` null = show the words instead of a number.
 */
export function arrivingCard(arriving: number, etaMissing: number): { value: number | null; note: string } {
  const none = `ETA not set on ${etaMissing} booking${etaMissing === 1 ? '' : 's'}`
  if (arriving === 0 && etaMissing > 0) return { value: null, note: none }
  return { value: arriving, note: etaMissing > 0 ? `Port ETA within 15 days · ${none}` : 'Port ETA within 15 days' }
}

/** 007b: hazardous NVOCC bookings with no MSDS attached (Ameya: not blocked, reminded until it is attached). */
export const hazNoMsds = (rows: HomeNvBooking[]): HomeNvBooking[] => rows.filter((b) => nvIsOpen(b) && b.haz && !b.hasMsds)

export interface HomeCro { id: string; bookingId: string; status: string; validUntil: string | null; voided: boolean }

/** 007b: CROs past their valid-till date with no box picked up on them; one line per booking. */
export function expiredCros(cros: HomeCro[], pickedCroIds: Set<string>, openBookingIds: Set<string>, today: string): string[] {
  const out = new Set<string>()
  for (const c of cros) {
    if (c.voided || c.status !== 'Issued' || !c.validUntil || day(c.validUntil) >= today) continue
    if (pickedCroIds.has(c.id) || !openBookingIds.has(c.bookingId)) continue
    out.add(c.bookingId)
  }
  return [...out]
}

/** "KLNVO...026, KLNVO...028 and 3 more" */
export function refList(refs: string[], max = 3): string {
  const shown = refs.slice(0, max).join(', ')
  return refs.length > max ? `${shown} and ${refs.length - max} more` : shown
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/* ── 18 Dec (RKS-style Home): the NVOCC warnings move from the Home card "Needs you today" into the warnings bell. ── */

/** A box past its free days and how many days over: the free days board's own count, or the Fleet page's rule for a box the board lacks. */
export function boxesOutTooLongDays(boxes: HomeBox[], dnd: HomeDndRow[]): { containerNo: string; over: number }[] {
  const over = new Map<string, number>()
  for (const r of dnd) if (!r.clockEnd && r.over > 0) over.set(r.containerNo, Math.max(over.get(r.containerNo) ?? 0, r.over))
  for (const b of boxes) {
    if ((b.fleetStatus === 'empty_out' || b.fleetStatus === 'full_out') && b.daysInState !== null && b.freeDays > 0 && b.daysInState + 1 > b.freeDays && !over.has(b.containerNo)) {
      over.set(b.containerNo, b.daysInState + 1 - b.freeDays)
    }
  }
  return [...over.entries()].map(([containerNo, n]) => ({ containerNo, over: n })).sort((a, b) => b.over - a.over || a.containerNo.localeCompare(b.containerNo))
}

/** One line of the warnings bell. `sev` 0 = urgent (red count), 1 = today, 2 = this week, the bell's own bands. */
export interface NvWarn { key: string; type: string; sev: 0 | 1 | 2; ref: string; message: string; link: string }

/** The bell's group titles for the NVOCC lines (Kinetic only). */
export const NV_WARN_TITLE: Record<string, string> = {
  kl_box_out: 'NVOCC: boxes out too long',
  kl_free_ending: 'NVOCC: free days ending',
  kl_cro_expired: 'NVOCC: CRO expired, no box picked up',
  kl_msds: 'NVOCC: hazardous cargo without MSDS',
  kl_mnr_waiting: 'NVOCC: M&R estimates waiting',
  kl_port_short: 'NVOCC: port short of boxes',
  kl_agreement: 'Agency agreement ending',
  kl_cutoff: 'NVOCC: SI, VGM and gate cut-offs',
}

export interface NvWarnInput {
  /** undefined = not read for this person (no tick), so no line of that kind */
  bookings?: HomeNvBooking[]
  expiredCroRefs?: string[]
  boxes?: HomeBox[]
  dnd?: (HomeDndRow & { bookingRef?: string | null })[]
  mnrWaiting?: { jobNo: string; containerNo: string }[]
  ports?: FleetPortRow[]
  agreements?: { id: string; agentId?: string; agentName: string; port: string; active: boolean; daysLeft: number | null }[]
  /** 21 Dec: SI, VGM and gate cut-offs within 3 days or missed, with their step not done (klCutoffRules.ts) */
  cutoffs?: KlCutoffAlert[]
  /** which pages the person may open, for the links */
  may: { dnd: boolean; fleet: boolean; admin: boolean }
}

const enc = encodeURIComponent

/**
 * The lines the Home card "Needs you today" used to hold, one per box, booking, port or agreement, each opening the page and tab
 * where it is fixed. Days and counts only; no amount passes through here.
 */
export function nvoccWarnItems(x: NvWarnInput): NvWarn[] {
  const out: NvWarn[] = []
  const now = Date.now()
  for (const c of x.cutoffs ?? []) {
    out.push({ key: c.key, type: 'kl_cutoff', sev: sevOf(c.stage), ref: c.ref, link: `/nvocc/${enc(c.ref || c.bookingId)}?tab=container`, message: alertLine(c, now) })
  }
  const dndLink = '/free-days?tab=dnd'
  const boxLink = (no: string) => (x.may.dnd ? dndLink : `/fleet/${enc(no)}`)
  for (const b of boxesOutTooLongDays(x.boxes ?? [], x.dnd ?? [])) {
    out.push({ key: `kl:out:${b.containerNo}`, type: 'kl_box_out', sev: 0, ref: b.containerNo, link: boxLink(b.containerNo),
      message: `Still with the customer ${plural(b.over, 'day')} after free days ran out` })
  }
  const ending = new Map<string, HomeDndRow & { bookingRef?: string | null }>()
  for (const r of x.dnd ?? []) {
    if (r.clockEnd || r.over > 0 || r.freeLeft < 0 || r.freeLeft > 3) continue
    const cur = ending.get(r.containerNo)
    if (!cur || r.freeLeft < cur.freeLeft) ending.set(r.containerNo, r)
  }
  for (const r of [...ending.values()].sort((a, b) => a.freeLeft - b.freeLeft || a.containerNo.localeCompare(b.containerNo))) {
    out.push({ key: `kl:end:${r.containerNo}`, type: 'kl_free_ending', sev: r.freeLeft <= 1 ? 0 : 1, ref: r.containerNo, link: dndLink,
      message: `${r.freeLeft === 0 ? 'Free days end today' : `Free days end in ${plural(r.freeLeft, 'day')}`}${r.bookingRef ? ` · ${r.bookingRef}` : ''}` })
  }
  for (const ref of x.expiredCroRefs ?? []) {
    out.push({ key: `kl:cro:${ref}`, type: 'kl_cro_expired', sev: 0, ref, link: `/nvocc/${enc(ref)}?tab=container`,
      message: 'CRO past its valid-till date and no box picked up. Re-issue the CRO or cancel the booking.' })
  }
  for (const b of hazNoMsds(x.bookings ?? [])) {
    out.push({ key: `kl:msds:${b.id}`, type: 'kl_msds', sev: 0, ref: b.ref, link: `/nvocc/${enc(b.ref || b.id)}?tab=documents`, message: 'Hazardous cargo with no MSDS attached' })
  }
  for (const j of x.mnrWaiting ?? []) {
    out.push({ key: `kl:mnr:${j.jobNo}`, type: 'kl_mnr_waiting', sev: 1, ref: j.containerNo, link: '/free-days?tab=repairs', message: `Estimate ${j.jobNo} to check or approve` })
  }
  for (const s of shortPorts(x.ports ?? [])) {
    out.push({ key: `kl:short:${s.port}`, type: 'kl_port_short', sev: 1, ref: s.port, link: x.may.admin ? '/fleet/balance' : '/fleet',
      message: `Short of ${plural(s.short, 'box', 'boxes')} for export bookings in the next 14 days` })
  }
  for (const a of x.agreements ?? []) {
    if (!a.active || a.daysLeft === null || a.daysLeft < 0 || a.daysLeft > 30) continue
    out.push({ key: `kl:agr:${a.id}`, type: 'kl_agreement', sev: a.daysLeft <= 7 ? 1 : 2, ref: a.agentName || 'Agent', link: a.agentId ? `/agents/${a.agentId}?tab=agreement` : '/agents',
      message: `Agreement for ${a.port || 'all ports'} ends ${a.daysLeft === 0 ? 'today' : `in ${plural(a.daysLeft, 'day')}`}` })
  }
  return out
}

/* ── 18 Dec: the one "My day" list for Kinetic staff. NVOCC steps join the RKS My day items. ── */

export interface MyDayExtraRow { key: string; band: 'overdue' | 'today' | 'later'; when: string; title: string; detail: string; link: string }

/** The NVOCC steps that join My day: due or late first, then the next ones, at most `max` (the old "Your list today" rule). */
export function nvoccMyDay(steps: HomeStep[], today: string, max = 6): MyDayExtraRow[] {
  return todayList(steps, today, max).map((s) => {
    const b = dueBadge(s.dueOn, today)
    const band: MyDayExtraRow['band'] = b.tone === 'bad' ? 'overdue' : b.text === 'Due today' ? 'today' : 'later'
    return {
      key: `nv:${s.bookingId}:${s.step}`, band, when: band === 'overdue' ? 'Late' : band === 'today' ? 'Today' : s.dueOn ? 'Next' : 'Open',
      title: `${s.stepLabel} · ${s.bookingRef}`,
      detail: [band === 'overdue' || (band === 'later' && s.dueOn) ? b.text : '', s.customer, s.detail].filter(Boolean).join(' · '),
      link: `/nvocc/${enc(s.bookingRef || s.bookingId)}`,
    }
  })
}
