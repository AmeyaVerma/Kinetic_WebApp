/**
 * MNR repairs (RKS, Ameya 19 Dec): "a Repairs section to each MNR booking (invoice, damage cost and photos per container), plus the Repair status
 * report and the repairs per line and per customer report". Data: rks_mnr_repairs() (SQL 1613), one row per container that has a repair record,
 * plus containers on open bookings that came back with damage = yes and have no record yet (status null). The damage cost is the only amount;
 * there is no sell rate or profit here. Everything below is worked out on screen; nothing is stored.
 */
export interface StoredFile { path: string; name: string; type?: string; size?: number }

export interface RepairRow {
  repair_id: string | null; ff_id: string; ref: string; booking_type: 'Import' | 'Export'; closed: boolean
  customer: string | null; line_name: string | null; pod: string | null; fpod: string | null
  container_id: string; container_no: string | null; size_type: string | null; empty_return_on: string | null
  damage: boolean | null; depot_remark: string | null; return_photos: number
  status: RepairStatus | null; charge_to: 'customer' | 'company' | null
  damage_cost: number | string | null; currency: string | null
  invoice_no: string | null; invoice_date: string | null; invoice_file: StoredFile | null
  photos: StoredFile[] | null; repaired_on: string | null; note: string | null
  created_at: string | null; updated_at: string | null
}

export type RepairStatus = 'reported' | 'estimate' | 'approved' | 'repaired' | 'invoiced' | 'settled' | 'no_charge'
/** In the order a repair moves. */
export const REPAIR_STATUSES: RepairStatus[] = ['reported', 'estimate', 'approved', 'repaired', 'invoiced', 'settled', 'no_charge']
export const STATUS_LABEL: Record<RepairStatus, string> = {
  reported: 'Damage reported', estimate: 'Estimate received', approved: 'Repair approved', repaired: 'Repaired',
  invoiced: 'Invoice received', settled: 'Settled', no_charge: 'No charge',
}
/** The status a row shows: a damaged container with no record yet reads "Damage reported, nothing entered". */
export type ShownStatus = RepairStatus | 'none'
export const shownStatus = (r: Pick<RepairRow, 'status'>): ShownStatus => r.status ?? 'none'
export const SHOWN_LABEL: Record<ShownStatus, string> = { ...STATUS_LABEL, none: 'Damage reported, nothing entered' }
export const SHOWN_ORDER: ShownStatus[] = ['none', ...REPAIR_STATUSES]
/** Still open: anything before Settled or No charge. */
export const isOpen = (s: ShownStatus) => s !== 'settled' && s !== 'no_charge'
export const CHARGE_LABEL = { customer: 'Customer', company: 'Our company' } as const
export const chargeText = (c: RepairRow['charge_to']) => (c ? CHARGE_LABEL[c] : 'Not decided')

export const costNum = (v: number | string | null | undefined): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** The damage cost as typed: what is wrong with it, or the number. Nothing is rewritten while typing. */
export function readCost(text: string): { cost: number | null; problem: string | null } {
  const t = text.trim().replace(/(\d),(?=\d)/g, '$1')
  if (!t) return { cost: null, problem: null }
  if (!/^\d+([.]\d{1,2})?$/.test(t)) return { cost: null, problem: /^-/.test(t) ? 'Not saved: a cost cannot be below 0.' : 'Not saved: type the cost as a number, for example 4500 or 4500.50.' }
  const cost = Number(t)
  return cost > 10_000_000 ? { cost: null, problem: 'Not saved: that is more than 1,00,00,000. Check the zeros.' } : { cost, problem: null }
}
/** Said in amber beside a cost that is saved but looks high for one container. */
export const highCost = (cost: number | null, currency: string): boolean => cost !== null && cost > (currency === 'INR' ? 500_000 : 6_000)

const dayNum = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000
/** Days the repair has been open: from the empty return (or the record's first save when there is none) to today; blank once settled. */
export function openDays(r: RepairRow, today: string): number | null {
  if (!isOpen(shownStatus(r))) return null
  const from = r.empty_return_on ?? r.created_at
  return from ? Math.max(0, Math.round(dayNum(today) - dayNum(from.slice(0, 10)))) : null
}

/** Money per currency, never added across currencies: { INR: 12500, USD: 300 }. */
export type Totals = Record<string, number>
const addTo = (t: Totals, r: RepairRow) => { const n = costNum(r.damage_cost); if (n !== null) { const c = (r.currency || 'INR').toUpperCase(); t[c] = (t[c] ?? 0) + n } }

/** Status report counts, in the order a repair moves. */
export function statusCounts(rows: RepairRow[]): Record<ShownStatus, number> {
  const out = Object.fromEntries(SHOWN_ORDER.map((s) => [s, 0])) as Record<ShownStatus, number>
  for (const r of rows) out[shownStatus(r)]++
  return out
}

export interface GroupLine {
  name: string; containers: number; bookings: number; open: number; settled: number; noCharge: number
  /** Repair records with an invoice number or file. */
  invoiced: number
  /** Damage cost per currency: all, still open, charged to the customer, borne by our company. */
  total: Totals; openTotal: Totals; customerTotal: Totals; companyTotal: Totals
}
/** Repairs per line or per customer. Blank names group as "Not set". Most containers first. */
export function groupRepairs(rows: RepairRow[], by: 'line' | 'customer'): { groups: GroupLine[]; all: GroupLine } {
  const blank = (name: string): GroupLine => ({ name, containers: 0, bookings: 0, open: 0, settled: 0, noCharge: 0, invoiced: 0, total: {}, openTotal: {}, customerTotal: {}, companyTotal: {} })
  const m = new Map<string, { g: GroupLine; refs: Set<string> }>()
  const all = blank('All'); const allRefs = new Set<string>()
  for (const r of rows) {
    const name = ((by === 'line' ? r.line_name : r.customer) ?? '').trim() || 'Not set'
    const e = m.get(name) ?? { g: blank(name), refs: new Set<string>() }
    for (const [g, refs] of [[e.g, e.refs], [all, allRefs]] as const) {
      const s = shownStatus(r)
      g.containers++; refs.add(r.ff_id)
      if (isOpen(s)) { g.open++; addTo(g.openTotal, r) }
      if (s === 'settled') g.settled++
      if (s === 'no_charge') g.noCharge++
      if (r.invoice_no || r.invoice_file) g.invoiced++
      addTo(g.total, r)
      if (r.charge_to === 'customer') addTo(g.customerTotal, r)
      if (r.charge_to === 'company') addTo(g.companyTotal, r)
      g.bookings = refs.size
    }
    m.set(name, e)
  }
  const groups = [...m.values()].map((x) => x.g).sort((a, b) => b.containers - a.containers || a.name.localeCompare(b.name))
  return { groups, all }
}

/** "INR 12,500 · USD 300", or "–" when there is no cost. */
export function totalsText(t: Totals, fmt: (n: number, cur: string) => string): string {
  const keys = Object.keys(t).sort((a, b) => (a === 'INR' ? -1 : b === 'INR' ? 1 : a.localeCompare(b)))
  return keys.length ? keys.map((k) => fmt(t[k], k)).join(' · ') : '–'
}

/** Report search: booking no., container no. or invoice no. Spaces and case ignored. */
export function repairMatches(r: RepairRow, q: string): boolean {
  const k = (v: string | null | undefined) => (v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const s = k(q)
  if (!s) return true
  return [r.ref, r.container_no, r.invoice_no].some((v) => k(v).includes(s))
}

/** A date inside a from-to range (either end may be blank). Used on the empty return date, or the invoice date when the report asks for it. */
export const inRange = (d: string | null | undefined, from: string, to: string) =>
  (!from && !to) || (!!d && (!from || d.slice(0, 10) >= from) && (!to || d.slice(0, 10) <= to))
