import type { CrProfit, Report, Ship } from './companyReport'

/**
 * The profit of one month, RKS and Kinetic: the bookings closed in it, only those with their sell and buy in (the Company report's own profit list, SQL 4083).
 * An open booking is never in it. The month's costs that belong to no booking (empty moves) are taken off, as the Profit page and Finance do; `apart` says how much.
 */
export const closedIn = (s: Pick<Ship, 'closed_on' | 'stage'>, ym: string) => s.stage === 'closed' && s.closed_on?.slice(0, 7) === ym
export function closedProfit(r: Pick<Report, 'ships' | 'data'>, ym: string): { inr: number; n: number; of: number; apart: number } {
  const by = new Map((r.data.profit ?? []).map((p: CrProfit) => [p.ff, p]))
  const closed = r.ships.filter((s) => closedIn(s, ym)), known = closed.filter((s) => { const p = by.get(s.id); return !!p && !p.missing.length })
  const apart = (r.data.profit_month ?? []).filter((x) => !x.open && x.month.slice(0, 7) === ym).reduce((t, x) => t + Number(x.inr), 0)
  return { inr: known.reduce((t, s) => t + Number(by.get(s.id)!.profit), 0) + apart, n: known.length, of: closed.length, apart }
}
