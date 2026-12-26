import type { CrProfit, Report } from './companyReport'

/**
 * The month's margin on the Kinetic MD Home: the profit of the bookings that sailed this month, only those with every cost in (the Company report's own profit list,
 * SQL 3641 for NVOCC). A kind of booking the list does not cover yet counts as "costs not in", so a margin is never shown higher than it is.
 */
export function mdMargin(r: Pick<Report, 'ships' | 'data'>, ym: string): { inr: number; n: number; of: number } {
  const by = new Map((r.data.profit ?? []).map((p: CrProfit) => [p.ff, p]))
  const sailed = r.ships.filter((s) => s.etd?.slice(0, 7) === ym && s.stage !== 'pipeline'), known = sailed.filter((s) => { const p = by.get(s.id); return !!p && !p.missing.length })
  return { inr: known.reduce((t, s) => t + by.get(s.id)!.profit, 0), n: known.length, of: sailed.length }
}
