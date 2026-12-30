/**
 * K11 Box balance and leasing (SQL 1011). Admin only: lease rates, slot cost and the cost of a move are profit-side
 * money (kl_sees_profit), so every read is an Admin-only function and staff never reach the page.
 */
export interface BalanceRow { port: string; size_group: string; available: number; due_back: number; booked_out: number; balance: number }
export interface EmptyMove {
  id: string; from_port: string; to_port: string; size_group: string | null; boxes: number; box_nos: string[] | null; carrier: string | null
  vessel: string | null; voyage: string | null; planned_sail_on: string | null; eta: string | null; sailed_at: string | null; arrived_at: string | null
  status: 'planned' | 'sailed' | 'arrived' | 'cancelled'; slot_cost_per_box: number | null; slot_currency: string | null; fx_rate: number | null
  local_cost_inr: number | null; cost_inr: number | null; note: string | null; created_at: string
}
export interface Lease {
  id: string; ref: string; direction: 'in' | 'out'; counterparty: string; size_group: string | null; boxes_agreed: number | null; boxes_now: number
  box_nos: string[] | null; per_diem: number | null; currency: string; start_date: string; end_date: string | null; port: string | null
  status: 'active' | 'ended'; ended_at: string | null; note: string | null; cost_to_date: number | null
}


/** The same kinds as kl_size_group() in the database: REF and RH are reefers, HD is a plain box. */
const KIND: Record<string, string> = { REF: 'RF', RH: 'RF', HD: 'GP' }
/** One group for one kind of box: a type typed as "40' RF" gave "4040' RF" beside the 40RF of the others. The size is said once, and so is a type written twice. */
export const oneGroup = (g: string): string => {
  const m = /^(\d\d)\s*'?\s*(.*)$/.exec(g.trim())
  if (!m) return g
  const kinds = [...new Set(m[2].replace(new RegExp(`^${m[1]}\\s*'?\\s*`), '').split(/\s+/).filter(Boolean))].join(' ').replace(/^([A-Z]{2})\1$/, '$1')
  return m[1] + (KIND[kinds] ?? (kinds || 'GP'))
}
/** The same port and kind of box in one row, so a port is not called short of a box that stands there under another spelling. */
export function joinSizes(rows: BalanceRow[]): BalanceRow[] {
  const by = new Map<string, BalanceRow>()
  for (const r of rows) {
    const size_group = oneGroup(r.size_group), k = `${r.port}|${size_group}`, o = by.get(k)
    if (o) { o.available += r.available; o.due_back += r.due_back; o.booked_out += r.booked_out; o.balance += r.balance } else by.set(k, { ...r, size_group })
  }
  return [...by.values()]
}
/** "20GP" → "20'" for the plan's words. */
export const sizeWord = (g: string) => { const m = /^(\d+)(.*)$/.exec(oneGroup(g)); return m ? `${m[1]}'${m[2] && m[2] !== 'GP' ? ` ${m[2]}` : ''}` : g }

/**
 * A suggestion per port: a short port takes boxes of the same size from the port with the most to spare;
 * the spare port is told where to send them. A port with nothing to give or take holds.
 */
export function suggest(rows: BalanceRow[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const add = (p: string, s: string) => out.set(p, [...(out.get(p) ?? []), s])
  const sizes = [...new Set(rows.map((r) => r.size_group))]
  for (const sg of sizes) {
    const spare = rows.filter((r) => r.size_group === sg && r.balance > 0).map((r) => ({ port: r.port, left: r.balance }))
    for (const s of rows.filter((r) => r.size_group === sg && r.balance < 0).sort((a, b) => a.balance - b.balance)) {
      let need = -s.balance
      while (need > 0) {
        const from = spare.filter((x) => x.left > 0).sort((a, b) => b.left - a.left)[0]
        if (!from) { add(s.port, `Short ${need} × ${sizeWord(sg)}: lease in or ask an agent`); break }
        const n = Math.min(need, from.left)
        from.left -= n; need -= n
        add(s.port, `Receive ${n} × ${sizeWord(sg)} from ${from.port}`)
        add(from.port, `Send ${n} × ${sizeWord(sg)} to ${s.port}`)
      }
    }
  }
  return out
}

export const inr = (v: number | null | undefined) => v == null ? '' : `₹ ${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
export const money = (cur: string | null, v: number | null | undefined) => v == null ? '' : `${cur ?? ''} ${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim()
