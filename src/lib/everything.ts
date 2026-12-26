import type { CrProfit, Report, Ship } from './companyReport'

/**
 * The Everything page (E6): what its rows say. No figure is worked out a second time: the counts are the database's own answers (SQL 3706), the money is the Company
 * report's, and the containers are the rows the Fleet page itself lists.
 */
export interface Counts {
  agents: number; /** Kinetic */ stages?: { id: string; no: number; stage: string; held: boolean }[]; boxes?: { b: string; no: string | null; back: boolean; left: number | null }[]
  settle?: number; agreements?: number; repairs?: number; /** RKS */ soa_agents?: number
}
export const STAGES = 8

export interface Running { id: string; ref: string; ship: Ship; no: number; stage: string; held: boolean; /** without GST; null = nothing billed yet */ sell: number | null; /** null = a cost is not in, so no margin is shown */ margin: number | null }

/** What we have sold on a booking: the sales of the Company report's own profit list; for a booking it does not hold, its tax invoices. A proforma is no sale yet. */
const SALE = ['Tax Invoice', 'Debit Note']
/** Running NVOCC bookings, those on their way first (the latest sailing on top), then the ones only booked. Those whose empties are all back only wait to be closed: not running. */
export function runningNow(r: Pick<Report, 'ships' | 'data'>, stages: NonNullable<Counts['stages']>): Running[] {
  const at = new Map(stages.map((s) => [s.id, s])), by = new Map((r.data.profit ?? []).map((p: CrProfit) => [p.ff, p])), billed = new Map<string, number>()
  for (const i of r.data.invoices) if (i.ff && at.has(i.ff) && SALE.includes(i.kind)) billed.set(i.ff, (billed.get(i.ff) ?? 0) + Number(i.net ?? i.inr ?? 0))
  const rank = (x: Running) => (x.no === 0 ? 1 : 0)
  return r.ships.filter((s) => s.nv && at.has(s.id)).map((s): Running => {
    const g = at.get(s.id)!, p = by.get(s.id)
    return { id: s.id, ref: s.ref, ship: s, no: g.no, stage: g.stage, held: g.held, sell: p?.sales ? p.sales : billed.get(s.id) ?? null, margin: p && !p.missing.length ? p.profit : null }
  }).sort((a, b) => rank(a) - rank(b) || (b.ship.etd ?? '').localeCompare(a.ship.etd ?? '') || b.ref.localeCompare(a.ref))
}

export interface Bar { key: string; label: string; n: number; to: string }
/** The biggest first; past `max` the rest stand together, so the bars always add up to every container. */
export function bars(rows: { key: string | null; label: string }[], to: (key: string) => string, rest: string, max = 6): Bar[] {
  const m = new Map<string, Bar>()
  for (const x of rows) { const k = x.key ?? '', b = m.get(k); if (b) b.n++; else m.set(k, { key: k || 'none', label: x.label, n: 1, to: k ? to(k) : rest }) }
  const all = [...m.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))
  if (all.length <= max) return all
  const tail = all.slice(max - 1)
  return [...all.slice(0, max - 1), { key: 'rest', label: `${tail.length} more places`, n: tail.reduce((s, x) => s + x.n, 0), to: rest }]
}
