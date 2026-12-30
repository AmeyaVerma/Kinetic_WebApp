/**
 * Pure rules for the Kinetic NVOCC bookings list and the New NVOCC booking form (audit rows 008 and 009).
 * No React and no database here, so the offline tests (tests/nvlist) can check every rule.
 */
import { packagesProblem, transitProblem } from '../../lib/bookingChecks'

/* ── Container types ─────────────────────────────────────────────────────────────────────────────────────── */

/** The standard ISO list, the same short codes RKS uses (RKS container_types), with each code's ISO 6346 size-type. */
export const ISO_BOX_TYPES: { code: string; iso: string }[] = [
  { code: '20GP', iso: '22G1' }, { code: '20HC', iso: '25G1' }, { code: '20OT', iso: '22U1' }, { code: '20FR', iso: '22P1' },
  { code: '20PL', iso: '22P0' }, { code: '20RF', iso: '22R1' }, { code: '20TK', iso: '22T0' }, { code: '20VH', iso: '22V0' },
  { code: '20BU', iso: '22B0' },
  { code: '40GP', iso: '42G1' }, { code: '40HC', iso: '45G1' }, { code: '40OT', iso: '42U1' }, { code: '40HC OT', iso: '45U1' },
  { code: '40FR', iso: '42P1' }, { code: '40PL', iso: '42P0' }, { code: '40RF', iso: '42R1' }, { code: '40RH', iso: '45R1' },
  { code: '40TK', iso: '42T0' },
  { code: '45HC', iso: 'L5G1' },
]
const BY_CODE = new Map(ISO_BOX_TYPES.map((t) => [t.code, t]))
const BY_ISO = new Map(ISO_BOX_TYPES.map((t) => [t.iso, t]))
const ORDER = new Map(ISO_BOX_TYPES.map((t, i) => [t.code, i]))

/** Kinetic's older names ("20 ft dry", "40 ft HC") and their ISO short code. */
const OLD_NAMES: Record<string, string> = {
  '20 ft dry': '20GP', '20 ft fr': '20FR', '20 ft hc': '20HC', '20 ft ot': '20OT', '20 ft reefer': '20RF', '20 ft tank': '20TK',
  '20 ft ventilated': '20VH', '40 ft dry': '40GP', '40 ft fr': '40FR', '40 ft hc': '40HC', '40 ft hc ot': '40HC OT',
  '40 ft hc reefer': '40RH', '40 ft ot': '40OT', '40 ft reefer': '40RF', '40 ft tank': '40TK', '45 ft hc': '45HC',
}

/** The ISO short code for a container type name, or null when it is not one (an old name with no ISO match, a typo). */
export function isoCodeOf(text: string | null | undefined, iso6346?: string | null): string | null {
  const raw = (text ?? '').trim()
  const up = raw.toUpperCase().replace(/\s+/g, ' ')
  if (BY_CODE.has(up)) return up
  const old = OLD_NAMES[raw.toLowerCase().replace(/\s+/g, ' ')]
  if (old) return old
  const fromIso = iso6346 ? BY_ISO.get(iso6346.trim().toUpperCase()) : undefined
  return fromIso ? fromIso.code : null
}

/** A type as the list and the form show it: the ISO short code when there is one, else the text as typed. */
export function showType(text: string | null | undefined): string {
  return isoCodeOf(text) ?? (text ?? '').trim()
}

/**
 * The container types Kinetic offers (K-F14): Kinetic's own active rows that carry an ISO code, shown as the ISO short code,
 * each once, in the standard order. If Kinetic has none of its own yet, the standard ISO list. RKS's rows are never read here.
 */
export function kineticBoxTypes(rows: { name: string | null; iso_code: string | null; active?: boolean | null }[]): { code: string; iso: string }[] {
  const seen = new Set<string>()
  const out: { code: string; iso: string }[] = []
  for (const r of rows) {
    if (r.active === false) continue
    const code = isoCodeOf(r.name, r.iso_code)
    if (!code || seen.has(code)) continue
    seen.add(code)
    out.push(BY_CODE.get(code) ?? { code, iso: r.iso_code ?? '' })
  }
  if (!out.length) return ISO_BOX_TYPES.slice()
  return out.sort((a, b) => (ORDER.get(a.code) ?? 99) - (ORDER.get(b.code) ?? 99))
}

/* ── Box lines (K-F03): one line per type, "count x type" ───────────────────────────────────────────────── */

export interface BoxLine { type: string; count: number }
interface BoxSource {
  containerDetails?: { containerType?: string | null }[] | null
  containerQty?: number | null
  containerType?: string | null
}

/**
 * The booking's box lines from one source: the per-box rows (container_details), grouped by type in the order first seen.
 * Only when no row carries a type do the older booking fields (container_qty x container_type) stand in.
 */
export function boxLinesOf(b: BoxSource): BoxLine[] {
  const typed = (b.containerDetails ?? []).map((c) => (c?.containerType ?? '').trim()).filter(Boolean)
  if (typed.length) {
    const out: BoxLine[] = []
    for (const t of typed) {
      const k = showType(t)
      const g = out.find((x) => x.type === k)
      if (g) g.count++
      else out.push({ type: k, count: 1 })
    }
    return out
  }
  const qty = Number(b.containerQty ?? 0)
  const type = showType(b.containerType)
  if (!type && !(qty > 0)) return []
  return [{ type: type || 'Type not set', count: qty > 0 ? Math.round(qty) : 1 }]
}

export const boxLinesText = (lines: BoxLine[]): string => lines.map((l) => `${l.count} x ${l.type}`).join(', ')
export const boxTotal = (lines: BoxLine[]): number => lines.reduce((s, l) => s + l.count, 0)

/** A whole number typed in a box (no decimals, no signs), or null. */
export function wholeNumber(text: string | number | null | undefined): number | null {
  const s = String(text ?? '').trim()
  if (!/^\d+$/.test(s)) return null
  return Number(s)
}

/** What the box lines on the form still need (at least one line, a type and a whole count on each, each type once). */
export function boxLineProblems(lines: { type: string; count: string }[]): string[] {
  const out: string[] = []
  if (!lines.length) return ['at least one container line (count x type)']
  if (lines.some((l) => !l.type.trim())) out.push('a container type on every line')
  if (lines.some((l) => { const n = wholeNumber(l.count); return n === null || n < 1 || n > 999 })) out.push('a whole number of containers (1 to 999) on every line')
  const types = lines.map((l) => l.type.trim()).filter(Boolean)
  if (new Set(types).size !== types.length) out.push('each container type on one line only')
  return out
}

/** Form lines to the per-box rows saved on the booking (one blank row per container, its type set, numbers typed later). */
export function boxRowsFromLines(lines: { type: string; count: string }[]): { containerType: string }[] {
  return lines.flatMap((l) => Array.from({ length: Math.max(0, wholeNumber(l.count) ?? 0) }, () => ({ containerType: l.type.trim() })))
}

/* ── Dates ─────────────────────────────────────────────────────────────────────────────────────────────── */

const day = (v: string | null | undefined): string => (v ?? '').slice(0, 10)

/** Date problems that stop a save: booking date in the future, ETD before the booking date (export), ETA before ETD. */
export function dateProblems(f: { direction: 'Export' | 'Import' | null; bookingDate: string; etd: string; eta: string }, today: string): string[] {
  const out: string[] = []
  const bd = day(f.bookingDate); const etd = day(f.etd); const eta = day(f.eta)
  if (bd && bd > today) out.push('a booking date that is not in the future')
  if (f.direction !== 'Import' && bd && etd && etd < bd) out.push('an ETD on or after the booking date')
  if (etd && eta && eta < etd) out.push('an ETA on or after the ETD')
  return out
}

/** An import may be booked after its vessel sailed: a note, never a stop. */
export function sailedBeforeBooking(f: { direction: 'Export' | 'Import' | null; bookingDate: string; etd: string }): boolean {
  return f.direction === 'Import' && !!day(f.etd) && !!day(f.bookingDate) && day(f.etd) < day(f.bookingDate)
}

/** Days from ETD to ETA, or null when either is missing or ETA is before ETD. */
export function transitDays(etd: string, eta: string): number | null {
  const a = Date.parse(day(etd)); const b = Date.parse(day(eta))
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null
  return Math.round((b - a) / 86_400_000)
}

/* ── The form ──────────────────────────────────────────────────────────────────────────────────────────── */

export interface NvPick { id: string | null; name: string; pending?: boolean; country?: string | null }
export const NO_PICK: NvPick = { id: null, name: '' }
export interface NvCharge { itemId: string; name: string; amount: string; currency: 'USD' | 'INR' }

export interface NvForm {
  direction: 'Export' | 'Import' | null
  /** Cross trade: both ports outside India. Saved as an Export with cross_trade on. */
  crossTrade: boolean
  customer: NvPick
  bookingDate: string
  principal: string
  customerRef: string
  freightTerms: '' | 'Prepaid' | 'Collect'
  shipper: NvPick
  consignee: NvPick
  consigneeToOrder: boolean
  notify: NvPick
  notifySameAsConsignee: boolean
  originAgent: NvPick
  destAgent: NvPick
  receipt: NvPick
  loading: NvPick
  destination: NvPick
  fpod: NvPick
  line: NvPick
  vessel: NvPick
  voyage: string
  etd: string
  eta: string
  transit: string
  boxes: { type: string; count: string }[]
  /** Free days typed over the standard, by "20 dry|t" (kind of container and clock, lib/klFreeDays). Empty = the company's standard. */
  freeTyped: Record<string, string>
  emptyYard: NvPick
  surveyor: NvPick
  commodity: string
  packages: string
  packageType: string
  grossWeight: string
  hazardous: boolean
  unNo: string
  imoClass: string
  charges: NvCharge[]
  costingLater: boolean
}

export function emptyNvForm(today: string): NvForm {
  return {
    direction: null, crossTrade: false, customer: NO_PICK, bookingDate: today, principal: 'Kinetic Line', customerRef: '', freightTerms: '',
    shipper: NO_PICK, consignee: NO_PICK, consigneeToOrder: false, notify: NO_PICK, notifySameAsConsignee: true,
    originAgent: NO_PICK, destAgent: NO_PICK,
    receipt: NO_PICK, loading: NO_PICK, destination: NO_PICK, fpod: NO_PICK, line: NO_PICK, vessel: NO_PICK, voyage: '', etd: '', eta: '', transit: '',
    boxes: [], freeTyped: {}, emptyYard: NO_PICK, surveyor: NO_PICK,
    commodity: '', packages: '', packageType: '', grossWeight: '', hazardous: false, unNo: '', imoClass: '',
    charges: [], costingLater: false,
  }
}

export const NV_STEPS = ['Basics', 'Route and vessel', 'Containers and cargo', 'Rates', 'Review'] as const
export type NvStep = (typeof NV_STEPS)[number]
export const nvSteps = (admin: boolean): NvStep[] => NV_STEPS.filter((s) => s !== 'Rates' || admin)

const samePlace = (a: NvPick, b: NvPick) => !!a.name.trim() && !!b.name.trim() && ((!!a.id && a.id === b.id) || a.name.trim().toLowerCase() === b.name.trim().toLowerCase())
const isIndia = (c: string | null | undefined) => /^(in|ind|india|bharat)$/i.test((c ?? '').trim())

/** The lane rule (Q13): an export loads at an Indian port, an import discharges at one, a cross trade touches none. Only checked when the port's country is known. */
export function laneProblem(f: Pick<NvForm, 'direction' | 'loading' | 'destination'> & { crossTrade?: boolean }): string | null {
  if (f.crossTrade) return [f.loading, f.destination].some((p) => p.name && isIndia(p.country)) ? 'two ports outside India for a cross trade' : null
  if (f.direction === 'Export' && f.loading.name && f.loading.country && !isIndia(f.loading.country)) return 'an Indian port of loading for an export'
  if (f.direction === 'Import' && f.destination.name && f.destination.country && !isIndia(f.destination.country)) return 'an Indian port of discharge for an import'
  return null
}

export const podIsPol = (f: Pick<NvForm, 'loading' | 'destination'>) => samePlace(f.loading, f.destination)

/** A priced charge line: an item picked and an amount above 0. */
export const pricedLine = (c: NvCharge) => !!c.itemId && Number(c.amount) > 0

/**
 * Owner, 26 Dec: an India booking has one outside agent, at the foreign end: the origin agent of an import, the destination agent of an export. Only a cross
 * trade has both. We are the agent ourselves at the Indian port (Nhava Sheva, Mundra; SQL 3545).
 */
export const agentAsked = (f: Pick<NvForm, 'direction' | 'crossTrade'>, end: 'origin' | 'dest') => f.crossTrade || f.direction !== (end === 'origin' ? 'Export' : 'Import')
/** The form as it is saved: an agent left over from another type, a copy or a draft does not go along. */
export const withAskedAgents = (f: NvForm): NvForm => ({ ...f, originAgent: agentAsked(f, 'origin') ? f.originAgent : NO_PICK, destAgent: agentAsked(f, 'dest') ? f.destAgent : NO_PICK })

/** What each step still needs before Next (and Confirm) can be pressed, in the order the form shows the fields. */
export function nvNeed(step: NvStep, f: NvForm, today: string): string[] {
  const m: string[] = []
  if (step === 'Basics') {
    if (!f.direction) m.push('Export, Import or Cross trade')
    if (!f.customer.name.trim()) m.push('customer')
    if (!f.bookingDate) m.push('booking date')
    if (!f.principal.trim()) m.push('principal')
    if (!f.freightTerms) m.push('freight terms')
    if (agentAsked(f, 'origin') && !f.originAgent.name.trim()) m.push('origin agent')
    if (agentAsked(f, 'dest') && !f.destAgent.name.trim()) m.push('destination agent')
    if (f.bookingDate && f.bookingDate.slice(0, 10) > today) m.push('a booking date that is not in the future')
  }
  if (step === 'Route and vessel') {
    if (!f.loading.name.trim()) m.push('POL')
    if (!f.destination.name.trim()) m.push('POD')
    if (!f.fpod.name.trim()) m.push('FPOD')
    if (podIsPol(f)) m.push('a POD that is not the POL')
    const lane = laneProblem(f)
    if (lane) m.push(lane)
    if (!f.vessel.name.trim()) m.push('vessel')
    for (const p of dateProblems(f, today)) if (!p.startsWith('a booking date')) m.push(p)
    if (transitProblem(f.etd, f.eta)) m.push('an ETA within 180 days of the ETD (check the year)')
    if (f.transit.trim() && wholeNumber(f.transit) === null) m.push('transit days as a whole number')
  }
  if (step === 'Containers and cargo') {
    m.push(...boxLineProblems(f.boxes))
    if (Object.values(f.freeTyped).some((v) => v.trim() && (wholeNumber(v) === null || Number(v) > 120))) m.push('free days as whole numbers from 0 to 120')
    if (!f.commodity.trim()) m.push('commodity')
    if (packagesProblem(f.packages)) m.push('packages as a whole number, 1 or more')
    if (f.grossWeight.trim() && !(Number(f.grossWeight) >= 0)) m.push('gross weight as a number')
  }
  if (step === 'Rates') {
    if (!f.costingLater && !f.charges.some(pricedLine)) m.push('a charge with an amount, or Costing later')
    if (f.charges.some((c) => (c.itemId || c.amount.trim()) && !pricedLine(c))) m.push('an item and an amount on every charge line')
  }
  return m
}

export function nvAllNeeded(f: NvForm, admin: boolean, today: string): string[] {
  return nvSteps(admin).flatMap((s) => nvNeed(s, f, today))
}

/** Consignee and notify party as the booking saves them: the ticks keep the words the documents already print. */
export function partyTexts(f: Pick<NvForm, 'consignee' | 'consigneeToOrder' | 'notify' | 'notifySameAsConsignee'>): { consignee: string; notify: string } {
  return {
    consignee: f.consigneeToOrder ? 'TO ORDER' : f.consignee.name.trim(),
    notify: f.notifySameAsConsignee ? 'Same as consignee' : f.notify.name.trim(),
  }
}

/** Party names that stand for a tick, never a party to pick (row 012). */
export const isTickName = (name: string | null | undefined) => /^\s*(to\s+order|same\s+as\s+consignee)\s*$/i.test(name ?? '')

/* ── Pick lists ────────────────────────────────────────────────────────────────────────────────────────── */

/** A name for comparing: lower case, dashes and punctuation gone, spaces squeezed ("Iran Depot — BND" = "IRAN DEPOT - BND"). */
export const normName = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[\u2010-\u2015\-_.,()/]+/g, ' ').replace(/\s+/g, ' ').trim()

/** One row per name (K-F15), the first seen kept; the list stays in the order given. */
export function dedupeByName<T>(rows: T[], nameOf: (r: T) => string | null | undefined): T[] {
  const seen = new Set<string>()
  return rows.filter((r) => { const k = normName(nameOf(r)); if (!k || seen.has(k)) return false; seen.add(k); return true })
}

/** K-F18: the common package types first, then the rest, each code once, each part sorted by name. */
export function orderPackageTypes<T extends { code: string; name: string | null; common?: boolean | null }>(rows: T[]): { common: T[]; rest: T[] } {
  const seen = new Set<string>()
  const once = rows.filter((r) => { const k = r.code.trim().toUpperCase(); if (!k || seen.has(k)) return false; seen.add(k); return true })
  const byName = (a: T, b: T) => (a.name || a.code).localeCompare(b.name || b.code)
  return { common: once.filter((r) => r.common).sort(byName), rest: once.filter((r) => !r.common).sort(byName) }
}
export const packageLabel = (r: { code: string; name: string | null }) => (r.name && r.name.trim().toUpperCase() !== r.code.trim().toUpperCase() ? `${r.name} (${r.code})` : r.code)

/* ── Profit (K-F07) ────────────────────────────────────────────────────────────────────────────────────── */

export type ProfitView = { kind: 'none' } | { kind: 'inr'; inr: number } | { kind: 'lines'; lines: [string, number][] }

/**
 * One figure never mixes currencies. With a saved USD rate, USD and INR are added in rupees at that rate (as RKS's Money card
 * does). Without one, or with any other currency, each currency stays on its own line.
 */
export function profitView(m: Record<string, number> | undefined, usdRate: number | null): ProfitView {
  const lines = Object.entries(m ?? {}).filter(([, v]) => Math.round(v) !== 0) as [string, number][]
  if (!lines.length) return { kind: 'none' }
  const onlyKnown = lines.every(([c]) => c === 'INR' || c === 'USD')
  const needsRate = lines.some(([c]) => c === 'USD')
  if (onlyKnown && (!needsRate || (usdRate && usdRate > 0))) {
    return { kind: 'inr', inr: lines.reduce((s, [c, v]) => s + (c === 'USD' ? v * (usdRate as number) : v), 0) }
  }
  return { kind: 'lines', lines: lines.sort(([a], [b]) => a.localeCompare(b)) }
}

/* ── List filters (K-F12) ──────────────────────────────────────────────────────────────────────────────── */

export type NvFilterKey = 'direction' | 'customer' | 'line' | 'pol' | 'pod' | 'status'
export const NV_FILTER_KEYS: NvFilterKey[] = ['direction', 'customer', 'line', 'pol', 'pod', 'status']
export const NV_FILTER_LABEL: Record<NvFilterKey, string> = { direction: 'Type', customer: 'Customer', line: 'Shipping line', pol: 'POL', pod: 'POD', status: 'Status' }
export interface NvFilters { keys: Record<NvFilterKey, string[]>; etdFrom: string; etdTo: string }
export const emptyNvFilters = (): NvFilters => ({ keys: { direction: [], customer: [], line: [], pol: [], pod: [], status: [] }, etdFrom: '', etdTo: '' })
export const nvHasFilters = (f: NvFilters) => NV_FILTER_KEYS.some((k) => f.keys[k].length > 0) || !!f.etdFrom || !!f.etdTo

export interface NvRow { direction: string; customer: string; line: string; pol: string; pod: string; status: string; etd: string | null }
const low = (s: string | null | undefined) => (s ?? '').trim().toLowerCase()

/** Within one filter the choices are OR; across filters AND. The ETD range is inclusive; a booking with no ETD drops out of a range. */
export function nvMatches(r: NvRow, f: NvFilters): boolean {
  for (const k of NV_FILTER_KEYS) if (f.keys[k].length && !f.keys[k].some((v) => low(v) === low(r[k]))) return false
  const etd = day(r.etd)
  if ((f.etdFrom || f.etdTo) && !etd) return false
  if (f.etdFrom && etd < f.etdFrom) return false
  if (f.etdTo && etd > f.etdTo) return false
  return true
}

/** The choices a filter offers: what the bookings hold, sorted, with how many each (counted with the other filters applied). */
export function nvOptions(rows: NvRow[], f: NvFilters, k: NvFilterKey): { value: string; n: number }[] {
  const others: NvFilters = { ...f, keys: { ...f.keys, [k]: [] } }
  const m = new Map<string, { value: string; n: number }>()
  for (const r of rows) {
    if (!nvMatches(r, others)) continue
    const v = (r[k] ?? '').trim(); if (!v) continue
    const e = m.get(low(v)) ?? { value: v, n: 0 }; e.n++; m.set(low(v), e)
  }
  return [...m.values()].sort((a, b) => a.value.localeCompare(b.value))
}
