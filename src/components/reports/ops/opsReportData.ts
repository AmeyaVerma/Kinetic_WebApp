import { supabase } from '../../../lib/supabaseClient'
import { useAuthStore } from '../../../store/useAuthStore'
import { isCleared } from '../../../lib/holdReasons'
import { nameKey, pickSpelling, todayIso } from '../../ops/format'

/**
 * Reports, operations only (Siddharth's changes 28 + 185, 12 Dec).
 *
 * The rows behind every RKS report. Read straight from ff_shipments with a fixed list of columns: no sell, buy, rate, amount,
 * currency, profit or rebate column is ever selected here, so nothing on the Reports page can show money, whoever opens it.
 * Measures are only bookings, containers and TEU.
 *
 * Left out once, here: test bookings, deleted bookings and consolidation children (their parent carries the volume).
 * Cancelled bookings stay in (they were real); the Handling status filter takes them out.
 *
 * Every list read is paged 1000 rows at a time. The database hands back at most 1000 rows per request whatever .limit() asks
 * for, so a single read silently dropped container rows once the company passed 1000 containers -- one of the reasons
 * Import TEU read 0 on the old Volume tab.
 */

export type Direction = 'Import' | 'Export' | ''
export type HandlingStatus = 'Active' | 'On hold' | 'Closed' | 'Cancelled'

export interface OpsRow {
  id: string
  ref: string
  direction: Direction
  mode: string
  customer: string
  consignee: string
  shipper: string
  agent: string
  pol: string
  pod: string
  fpod: string
  polCountry: string
  podCountry: string
  fpodCountry: string
  lane: string
  line: string
  vessel: string
  freightTerms: string
  /** The booking's own status (workflow status), as the bookings list shows it. */
  status: string
  handling: HandlingStatus
  /** Lifecycle stage name, or "Not started". */
  lifecycle: string
  lcDone: number
  lcTotal: number
  lastStep: string
  /** Booking date: the booking request date (lifecycle step 1), else the day it was made. YYYY-MM-DD. */
  date: string
  month: string
  etd: string
  eta: string
  arrived: string
  cfs: string
  cha: string
  igmNo: string
  hblNo: string
  containers: number
  teu: number
  teu20: number
  teu40: number
  /** Containers whose size could not be read anywhere: counted as containers, not as TEU (a size is never guessed). */
  unsized: number
  typesLabel: string
  // DSR-style dates
  dsrBookingConfirmed: string
  dsrSiConfirmed: string
  dsrBlConfirm: string
  dsrOnBoard: string
  dsrPortOut: string
  dsrEmptyDropoff: string
  created: string
  /** RKS change 6: the customer's party id (booking party), for the enquiry reports. */
  customerId?: string
  /** RKS change 6: agent lag in days, booking request sent to the agent -> confirmed booking copy (the two DSR dates every booking saves). */
  agentLagDays?: number | null
}

/* ── TEU: see teu.ts (kept free of imports so it can be tested on its own) ── */
export { teuOfType, teuOfBooking, type TeuInput } from './teu'
import { teuOfBooking } from './teu'

/* ── Loading ─────────────────────────────────────────────────────── */

/** Columns read for every booking. None is money. */
const COLS = [
  'id', 'ref', 'booking_type', 'mode', 'customer_name', 'shipper_party_id', 'consignee_party_id', 'agent_name',
  'origin', 'destination', 'port_of_loading', 'port_of_loading_id', 'origin_port_id', 'destination_port_id', 'fpod', 'fpod_port_id',
  'line_name', 'vessel_name', 'voyage_no', 'pol_etd', 'etd', 'pod_eta', 'eta', 'dsr_actual_arrival',
  'number_of_containers', 'size_of_container', 'container_type', 'hbl_freight_terms', 'mbl_freight_terms',
  'workflow_status', 'lc_stage', 'lc_closed', 'lc_done', 'lc_total', 'lc_last_step', 'on_hold', 'hold_reason', 'closed_at',
  'cfs_name', 'cha_name', 'igm_no', 'hbl_no', 'created_at',
  'dsr_booking_request_sent', 'booking_party_id',
  'dsr_booking_confirmed', 'dsr_si_confirmed', 'dsr_bl_confirm', 'dsr_on_board', 'dsr_port_out', 'dsr_empty_dropoff',
].join(', ')

type Rec = Record<string, unknown>
const s = (v: unknown): string => (v == null ? '' : String(v).trim())
const day = (v: unknown): string => {
  const t = s(v)
  if (!t) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t
  const d = new Date(t)
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d)
}

/** Read every page of a query (1000 rows a page). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function allPages(build: (from: number, to: number) => any): Promise<Rec[]> {
  const out: Rec[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999)
    if (error) throw new Error(error.message)
    const chunk = (data as Rec[] | null) ?? []
    out.push(...chunk)
    if (chunk.length < 1000) break
  }
  return out
}

/** Read rows whose `col` is in `ids`, 200 ids per request. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function byIds(table: string, cols: string, col: string, ids: string[], extra: (q: any) => any = (q) => q): Promise<Rec[]> {
  const uniq = [...new Set(ids.filter(Boolean))]
  const out: Rec[] = []
  for (let i = 0; i < uniq.length; i += 200) {
    const part = uniq.slice(i, i + 200)
    out.push(...await allPages((from, to) => extra(supabase.from(table).select(cols).in(col, part)).order('id').range(from, to)))
  }
  return out
}

/** Whole days from a to b (YYYY-MM-DD), or null when either is missing or b is before a. */
export function lagDays(a: string, b: string): number | null {
  if (!a || !b) return null
  const d = Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)
  return Number.isFinite(d) && d >= 0 ? d : null
}

export function handlingOf(r: Rec): HandlingStatus {
  if (s(r.workflow_status) === 'Cancelled') return 'Cancelled'
  if (r.lc_closed === true || !!r.closed_at) return 'Closed'
  if (r.on_hold === true) return 'On hold'
  return 'Active'
}

export interface OpsData { rows: OpsRow[]; loadedAt: string }

/** Every reportable booking of the active company, with container counts, TEU, party names and port countries. */
export async function loadOpsRows(): Promise<OpsData> {
  const tenant = useAuthStore.getState().activeCompanyId
  const read = await allPages((from, to) => {
    let q = supabase.from('ff_shipments').select(COLS).eq('is_test', false).is('deleted_at', null).is('parent_id', null)
    if (tenant) q = q.eq('tenant_id', tenant)
    return q.order('id').range(from, to)
  })
  // a number emptied for reuse is no booking until somebody books on it again (MIS leaves it out too)
  const ships = read.filter((r) => !isCleared({ onHold: r.on_hold === true, holdReason: s(r.hold_reason), customerName: s(r.customer_name) }))
  const ids = ships.map((r) => s(r.id))

  const [conts, steps, parties, ports] = await Promise.all([
    byIds('ff_containers', 'ff_shipment_id, size_type', 'ff_shipment_id', ids),
    byIds('ff_step_dates', 'ff_shipment_id, step_code, step_date', 'ff_shipment_id', ids, (q) => q.in('step_code', ['imp_request', 'exp_request']).not('step_date', 'is', null)).catch(() => [] as Rec[]),
    byIds('parties', 'id, display_name, legal_name', 'id', ships.flatMap((r) => [s(r.shipper_party_id), s(r.consignee_party_id)])).catch(() => [] as Rec[]),
    byIds('sea_ports', 'id, country', 'id', ships.flatMap((r) => [s(r.port_of_loading_id || r.origin_port_id), s(r.destination_port_id), s(r.fpod_port_id)])).catch(() => [] as Rec[]),
  ])

  const types = new Map<string, Map<string, number>>()
  for (const c of conts) {
    const id = s(c.ff_shipment_id), t = s(c.size_type)
    const m = types.get(id) ?? new Map<string, number>()
    m.set(t, (m.get(t) ?? 0) + 1)
    types.set(id, m)
  }
  const request = new Map<string, string>()
  for (const st of steps) if ((st.step_code === 'imp_request' || st.step_code === 'exp_request') && st.step_date) request.set(s(st.ff_shipment_id), day(st.step_date))
  const partyName = new Map(parties.map((p) => [s(p.id), s(p.display_name) || s(p.legal_name)]))
  const country = new Map(ports.map((p) => [s(p.id), s(p.country)]))

  // one spelling per name, whatever the capitals ("ACME TRADERS" and "Acme Traders" are one customer)
  const spell = new Map<string, string>()
  const tidy = (v: string) => { const k = nameKey(v); if (!k) return ''; spell.set(k, spell.has(k) ? pickSpelling(spell.get(k)!, v) : v); return k }

  const rows: OpsRow[] = ships.map((r) => {
    const id = s(r.id)
    const typeMap = types.get(id)
    const t = teuOfBooking({ rows: typeMap ? [...typeMap].map(([tt, n]) => ({ t: tt, n })) : [], count: s(r.number_of_containers), size: s(r.size_of_container), type: s(r.container_type) })
    const direction: Direction = r.booking_type === 'Import' ? 'Import' : r.booking_type === 'Export' ? 'Export' : ''
    const date = request.get(id) || day(r.created_at)
    const pol = s(r.port_of_loading) || s(r.origin)
    const pod = s(r.destination)
    const stage = s(r.lc_stage)
    const typesLabel = typeMap ? [...typeMap].filter(([tt]) => tt).sort((a, b) => b[1] - a[1]).map(([tt, n]) => `${n} × ${tt}`).join(', ') : ''
    return {
      id, ref: s(r.ref), direction, mode: s(r.mode),
      customer: s(r.customer_name), consignee: partyName.get(s(r.consignee_party_id)) ?? '', shipper: partyName.get(s(r.shipper_party_id)) ?? '',
      agent: s(r.agent_name), pol, pod, fpod: s(r.fpod),
      polCountry: country.get(s(r.port_of_loading_id || r.origin_port_id)) ?? '', podCountry: country.get(s(r.destination_port_id)) ?? '', fpodCountry: country.get(s(r.fpod_port_id)) ?? '',
      lane: `${pol || '—'} → ${pod || '—'}`,
      line: s(r.line_name), vessel: [s(r.vessel_name), s(r.voyage_no)].filter(Boolean).join(' '),
      freightTerms: s(r.hbl_freight_terms) || s(r.mbl_freight_terms),
      status: s(r.workflow_status) || 'Open', handling: handlingOf(r),
      lifecycle: stage || 'Not started', lcDone: Number(r.lc_done ?? 0) || 0, lcTotal: Number(r.lc_total ?? 0) || 0, lastStep: s(r.lc_last_step),
      date, month: date.slice(0, 7),
      etd: day(r.pol_etd) || day(r.etd), eta: day(r.pod_eta) || day(r.eta), arrived: day(r.dsr_actual_arrival),
      cfs: s(r.cfs_name), cha: s(r.cha_name), igmNo: s(r.igm_no), hblNo: s(r.hbl_no),
      ...t, typesLabel,
      dsrBookingConfirmed: day(r.dsr_booking_confirmed), dsrSiConfirmed: day(r.dsr_si_confirmed), dsrBlConfirm: day(r.dsr_bl_confirm),
      dsrOnBoard: day(r.dsr_on_board), dsrPortOut: day(r.dsr_port_out), dsrEmptyDropoff: day(r.dsr_empty_dropoff),
      created: day(r.created_at),
      customerId: s(r.booking_party_id),
      agentLagDays: lagDays(day(r.dsr_booking_request_sent), day(r.dsr_booking_confirmed)),
    }
  })
  // merge name spellings across customer, consignee, shipper and agent
  for (const r of rows) { tidy(r.customer); tidy(r.consignee); tidy(r.shipper); tidy(r.agent) }
  const one = (v: string) => (v ? spell.get(nameKey(v)) ?? v : '')
  for (const r of rows) { r.customer = one(r.customer); r.consignee = one(r.consignee); r.shipper = one(r.shipper); r.agent = one(r.agent) }
  return { rows, loadedAt: new Date().toISOString() }
}

/* ── Fields, filters, grouping ──────────────────────────────────── */

export type FieldKey =
  | 'customer' | 'consignee' | 'shipper' | 'agent' | 'pol' | 'pod' | 'fpod' | 'polCountry' | 'podCountry' | 'lane' | 'line'
  | 'direction' | 'freightTerms' | 'status' | 'handling' | 'lifecycle' | 'month' | 'mode' | 'cfs' | 'vessel'

export interface FieldDef { key: FieldKey; label: string; of: (r: OpsRow) => string }

/** Every field a report can filter or group on. Each reads a plain text value off the row. */
export const FIELDS: FieldDef[] = [
  { key: 'customer', label: 'Customer', of: (r) => r.customer },
  { key: 'consignee', label: 'Consignee', of: (r) => r.consignee },
  { key: 'shipper', label: 'Shipper', of: (r) => r.shipper },
  { key: 'agent', label: 'Agent', of: (r) => r.agent },
  { key: 'pol', label: 'POL', of: (r) => r.pol },
  { key: 'pod', label: 'POD', of: (r) => r.pod },
  { key: 'fpod', label: 'FPOD', of: (r) => r.fpod },
  { key: 'polCountry', label: 'Country (POL)', of: (r) => r.polCountry },
  { key: 'podCountry', label: 'Country (POD)', of: (r) => r.podCountry },
  { key: 'lane', label: 'Lane (POL → POD)', of: (r) => r.lane },
  { key: 'line', label: 'Line', of: (r) => r.line },
  { key: 'direction', label: 'Import / Export', of: (r) => r.direction },
  { key: 'freightTerms', label: 'Freight terms', of: (r) => r.freightTerms },
  { key: 'status', label: 'Status', of: (r) => r.status },
  { key: 'handling', label: 'Handling status', of: (r) => r.handling },
  { key: 'lifecycle', label: 'Lifecycle stage', of: (r) => r.lifecycle },
  { key: 'month', label: 'Month', of: (r) => r.month },
  { key: 'mode', label: 'Mode', of: (r) => r.mode },
  { key: 'cfs', label: 'CFS', of: (r) => r.cfs },
  { key: 'vessel', label: 'Vessel', of: (r) => r.vessel },
]
export const FIELD = Object.fromEntries(FIELDS.map((f) => [f.key, f])) as Record<FieldKey, FieldDef>

export type DateBasis = 'date' | 'etd' | 'eta'
export const DATE_BASIS: Record<DateBasis, string> = { date: 'Booking date', etd: 'Sailing (ETD)', eta: 'Arrival (ETA)' }
export const dateOf = (r: OpsRow, b: DateBasis): string => (b === 'etd' ? r.etd : b === 'eta' ? r.eta : r.date)

export type Measure = 'bookings' | 'containers' | 'teu'
export const MEASURES: { key: Measure; label: string }[] = [{ key: 'bookings', label: 'Bookings' }, { key: 'containers', label: 'Containers' }, { key: 'teu', label: 'TEU' }]

export interface ReportSetup {
  /** field -> the values kept (empty or missing = all) */
  filters: Partial<Record<FieldKey, string[]>>
  dateBasis: DateBasis
  from: string
  to: string
  /** Group by up to two fields; empty = one line per booking. */
  groupBy: FieldKey[]
  measures: Measure[]
  sort: { col: string; desc: boolean }
  /** Free text search over booking number, names and ports. */
  search: string
}

export const EMPTY_SETUP: ReportSetup = { filters: {}, dateBasis: 'date', from: '', to: '', groupBy: ['customer'], measures: ['bookings', 'containers', 'teu'], sort: { col: 'teu', desc: true }, search: '' }

export function applyFilters(rows: OpsRow[], st: Pick<ReportSetup, 'filters' | 'dateBasis' | 'from' | 'to' | 'search'>): OpsRow[] {
  const active = (Object.entries(st.filters) as [FieldKey, string[] | undefined][]).filter(([, v]) => v && v.length)
  const sets = active.map(([k, v]) => [FIELD[k], new Set(v)] as const)
  const q = st.search.trim().toLowerCase()
  return rows.filter((r) => {
    for (const [f, set] of sets) if (!set.has(f.of(r) || '—')) return false
    if (st.from || st.to) {
      const d = dateOf(r, st.dateBasis)
      if (!d) return false
      if (st.from && d < st.from) return false
      if (st.to && d > st.to) return false
    }
    if (q && ![r.ref, r.customer, r.consignee, r.shipper, r.agent, r.pol, r.pod, r.fpod, r.line, r.hblNo].some((v) => v.toLowerCase().includes(q))) return false
    return true
  })
}

/** The values a field takes in these rows, most used first ("—" for a blank). */
export function valuesOf(rows: OpsRow[], key: FieldKey): { value: string; n: number }[] {
  const f = FIELD[key], m = new Map<string, number>()
  for (const r of rows) { const v = f.of(r) || '—'; m.set(v, (m.get(v) ?? 0) + 1) }
  const out = [...m].map(([value, n]) => ({ value, n }))
  return key === 'month' ? out.sort((a, b) => b.value.localeCompare(a.value)) : out.sort((a, b) => b.n - a.n || a.value.localeCompare(b.value))
}

export interface Totals { bookings: number; containers: number; teu: number; imports: number; exports: number; importTeu: number; exportTeu: number; unsized: number }
export const zeroTotals = (): Totals => ({ bookings: 0, containers: 0, teu: 0, imports: 0, exports: 0, importTeu: 0, exportTeu: 0, unsized: 0 })
export function addRow(t: Totals, r: OpsRow): Totals {
  t.bookings++; t.containers += r.containers; t.teu += r.teu; t.unsized += r.unsized
  if (r.direction === 'Import') { t.imports++; t.importTeu += r.teu } else if (r.direction === 'Export') { t.exports++; t.exportTeu += r.teu }
  return t
}
export const totalsOf = (rows: OpsRow[]): Totals => rows.reduce(addRow, zeroTotals())

export interface GroupRow extends Totals { keys: string[]; label: string }

export function groupRows(rows: OpsRow[], by: FieldKey[]): GroupRow[] {
  const m = new Map<string, GroupRow>()
  for (const r of rows) {
    const keys = by.map((k) => FIELD[k].of(r) || '—')
    const id = keys.join('\u0001')
    const g = m.get(id) ?? { ...zeroTotals(), keys, label: keys.join(' · ') }
    addRow(g, r)
    m.set(id, g)
  }
  return [...m.values()]
}

export function sortBy<T>(rows: T[], get: (r: T) => string | number, desc: boolean): T[] {
  return [...rows].sort((a, b) => {
    const x = get(a), y = get(b)
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })
    return desc ? -c : c
  })
}

/* ── Months and periods ─────────────────────────────────────────── */

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const monthLabel = (ym: string): string => (/^\d{4}-\d{2}$/.test(ym) ? `${MON[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}` : ym || '—')
export const monthShort = (ym: string): string => (/^\d{4}-\d{2}$/.test(ym) ? `${MON[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}` : ym || '—')

/** The months of an Indian financial year that have started (April to March), oldest first. */
export function fyMonths(fyStartYear: number): string[] {
  const now = todayIso().slice(0, 7)
  return Array.from({ length: 12 }, (_, i) => { const mm = (3 + i) % 12; const yy = mm >= 3 ? fyStartYear : fyStartYear + 1; return `${yy}-${String(mm + 1).padStart(2, '0')}` }).filter((m) => m <= now)
}
export function currentFyStart(): number { const t = todayIso(); const y = Number(t.slice(0, 4)); return Number(t.slice(5, 7)) >= 4 ? y : y - 1 }
export const fyLabel = (y: number): string => `FY ${y}-${String((y + 1) % 100).padStart(2, '0')}`
export const fyRange = (y: number): { from: string; to: string } => ({ from: `${y}-04-01`, to: `${y + 1}-03-31` })

/** The last `n` months ending with this one, oldest first. */
export function lastMonths(n: number): string[] {
  const now = todayIso()
  let y = Number(now.slice(0, 4)), m = Number(now.slice(5, 7))
  const out: string[] = []
  for (let i = 0; i < n; i++) { out.unshift(`${y}-${String(m).padStart(2, '0')}`); m--; if (m === 0) { m = 12; y-- } }
  return out
}

export interface MonthPoint extends Totals { month: string; label: string; mtd: boolean }
/** Totals per month for the given months (by booking date). */
export function byMonth(rows: OpsRow[], months: string[], basis: DateBasis = 'date'): MonthPoint[] {
  const idx = new Map(months.map((m) => [m, { ...zeroTotals(), month: m, label: monthShort(m), mtd: m === todayIso().slice(0, 7) }]))
  for (const r of rows) { const p = idx.get(dateOf(r, basis).slice(0, 7)); if (p) addRow(p, r) }
  return months.map((m) => idx.get(m)!)
}

export const fmtNum = (n: number): string => new Intl.NumberFormat('en-IN').format(n)
/** Staff sweep 12 Dec: "1 booking", not "1 bookings" (Reports top customers and lanes). */
export const nBookings = (n: number): string => `${fmtNum(n)} booking${n === 1 ? '' : 's'}`
