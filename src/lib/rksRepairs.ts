/**
 * MNR repairs (RKS, Ameya 19 Dec, SQL 1613): repairs per container of a booking (invoice, cost, photos), the Repair status report
 * (booking no., customer, container no., repair cost) and the number of containers repaired per line and per customer.
 * The cost follows the money rule: only a company Admin gets the amount; other staff get null with cost_entered true.
 */
export interface StoredFile { path: string; name: string; type?: string; size?: number }
export type RepairStatus = 'Repair pending' | 'Repaired'
export const REPAIR_STATUSES: RepairStatus[] = ['Repair pending', 'Repaired']
export const CURRENCIES = ['INR', 'USD', 'EUR', 'AED'] as const

export interface RepairRow {
  id: string; ff_id: string; ref: string; booking_type: string | null; customer: string | null; line_name: string | null; pod: string | null; closed: boolean
  container_id: string; container_no: string | null; size_type: string | null
  status: RepairStatus; invoice_no: string | null; invoice_date: string | null
  invoice_files: StoredFile[] | null; photos: StoredFile[] | null
  /** null for staff who are not Admin (see cost_entered) or when no cost is entered yet */
  repair_cost: number | string | null; currency: string; cost_entered: boolean; remark: string | null
  created_at: string; updated_at: string; mine: boolean
}

/** True when this login sees amounts (an entered cost came back as a number). */
export const costHidden = (r: Pick<RepairRow, 'cost_entered' | 'repair_cost'>) => r.cost_entered && (r.repair_cost === null || r.repair_cost === undefined)

const fmt = (n: number, cur: string) => `${cur === 'INR' ? '₹' : `${cur} `}${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`
/** "₹4,500" / "USD 120" / "Entered (Admin only)" / "Not entered". */
export function costText(r: Pick<RepairRow, 'cost_entered' | 'repair_cost' | 'currency'>): string {
  if (!r.cost_entered) return 'Not entered'
  if (costHidden(r)) return 'Entered (Admin only)'
  return fmt(Number(r.repair_cost), r.currency || 'INR')
}

/** Totals by currency, e.g. "₹12,500 + USD 300". Empty when nothing is visible. */
export function totalText(rows: Pick<RepairRow, 'cost_entered' | 'repair_cost' | 'currency'>[]): string {
  const m = new Map<string, number>()
  for (const r of rows) if (r.cost_entered && !costHidden(r)) m.set(r.currency || 'INR', (m.get(r.currency || 'INR') ?? 0) + Number(r.repair_cost))
  return [...m].sort(([a], [b]) => (a === 'INR' ? -1 : b === 'INR' ? 1 : a.localeCompare(b))).map(([c, n]) => fmt(n, c)).join(' + ')
}

export interface RepairGroup { name: string; containers: number; repairs: number; pending: number; repaired: number; total: string }
/** Containers that had a repair, per line or per customer (a container counts once per group, however many repairs it had). */
export function repairsBy(rows: RepairRow[], by: 'line' | 'customer'): RepairGroup[] {
  const m = new Map<string, RepairRow[]>()
  for (const r of rows) { const k = (by === 'line' ? r.line_name : r.customer)?.trim() || 'Not set'; m.set(k, [...(m.get(k) ?? []), r]) }
  return [...m].map(([name, list]) => {
    const boxes = new Map<string, RepairRow[]>()
    for (const r of list) boxes.set(r.container_id, [...(boxes.get(r.container_id) ?? []), r])
    const vals = [...boxes.values()]
    return {
      name, containers: boxes.size, repairs: list.length,
      pending: vals.filter((v) => v.some((r) => r.status === 'Repair pending')).length,
      repaired: vals.filter((v) => v.every((r) => r.status === 'Repaired')).length,
      total: totalText(list),
    }
  }).sort((a, b) => b.containers - a.containers || a.name.localeCompare(b.name))
}

/** Search: booking no., container no., invoice no. Spaces and case ignored. */
export function repairMatches(r: RepairRow, q: string): boolean {
  const k = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/\s+/g, '')
  const s = k(q)
  return !s || [r.ref, r.container_no, r.invoice_no].some((v) => k(v).includes(s))
}
