import type { CrProfit, Report, Ship } from './companyReport'

/**
 * The month's margin on the Kinetic MD Home: the profit of the bookings that sailed this month, only those with every cost in (the Company report's own profit list,
 * SQL 3641 for NVOCC). A kind of booking the list does not cover yet counts as "costs not in", so a margin is never shown higher than it is.
 * The month's costs that belong to no booking (empty moves) are taken off, as the Company report and Finance do; `apart` says how much.
 */
export const sailedIn = (s: Pick<Ship, 'etd' | 'stage'>, ym: string) => s.etd?.slice(0, 7) === ym && s.stage !== 'pipeline'
export function mdMargin(r: Pick<Report, 'ships' | 'data'>, ym: string): { inr: number; n: number; of: number; apart: number } {
  const by = new Map((r.data.profit ?? []).map((p: CrProfit) => [p.ff, p]))
  const sailed = r.ships.filter((s) => sailedIn(s, ym)), known = sailed.filter((s) => { const p = by.get(s.id); return !!p && !p.missing.length })
  const apart = (r.data.profit_month ?? []).filter((x) => !x.open && x.month.slice(0, 7) === ym).reduce((t, x) => t + Number(x.inr), 0)
  return { inr: known.reduce((t, s) => t + by.get(s.id)!.profit, 0) + apart, n: known.length, of: sailed.length, apart }
}
