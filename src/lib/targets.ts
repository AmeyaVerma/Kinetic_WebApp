import { fyName, fyOf, groupBy, inR, keyBy, nameBy, tight, us, ymWords, type By, type FBooking, type Figures, type Span } from './companyFigures.ts'
/**
 * Targets and Concentration (January changes 37 and 38): pure rules over company_figures() and the targets an Admin typed (admin_figures, SQL 4092).
 *  A target is typed for a month ("2027-01") or a financial year ("fy2026"). A month without one of its own takes a twelfth of its year's; a quarter adds its three months.
 *  Done so far: TEUs by the day booked, freight profit of bookings closed, invoices raised without credit notes. The target is always that of the whole period.
 */
export interface AdminFigure { key: string; scope: string; value: number; set_by_name?: string | null; set_at?: string }
export type TargetKey = 'target_teu' | 'target_profit' | 'target_invoices'
export const fyScope = (day: string) => `fy${fyOf(day)}`
/** The period a target can be typed for; null on a quarter, which is worked out from its months. */
export const scopeOf = (s: Span): string | null => (s.key === 'month' ? s.to.slice(0, 7) : s.key === 'quarter' ? null : fyScope(s.to))
export const scopeWords = (scope: string) => (scope.startsWith('fy') ? `financial year ${fyName(Number(scope.slice(2)))}` : ymWords(scope))

const read = (l: AdminFigure[], key: string, scope: string): number | null => l.find((x) => x.key === key && x.scope === scope)?.value ?? null
export interface Target { v: number | null; /** worked out from the year's target */ part: boolean }
/** `tails`: what may follow the period, the first that has a target counts ('' for the company, '|<customer>' for a customer). */
export function targetFor(l: AdminFigure[], key: string, s: Span, tails: string[] = ['']): Target {
  const at = (scope: string) => { for (const t of tails) { const v = read(l, key, scope + t); if (v !== null) return v } return null }
  const year = at(fyScope(s.to)), month = (ym: string): Target => { const own = at(ym); return own !== null ? { v: own, part: false } : { v: year === null ? null : year / 12, part: year !== null } }
  if (s.key === 'month') return month(s.to.slice(0, 7))
  if (s.key !== 'quarter') return { v: year, part: false }
  const y = s.from.slice(0, 4), m = Number(s.from.slice(5, 7)), three = [0, 1, 2].map((i) => month(`${y}-${String(m + i).padStart(2, '0')}`))
  return three.some((t) => t.v === null) ? { v: null, part: false } : { v: three.reduce((a, t) => a + t.v!, 0), part: three.some((t) => t.part) }
}
/** Done against the target; null without a target. */
export const ofTarget = (done: number, target: number | null): number | null => (target !== null && target > 0 ? done / target : null)
export const invoicesRaised = (f: Figures) => f.invoices.filter((i) => i.kind !== 'Credit Note').length

export interface CustomerTarget { key: string; cid: string | null; name: string; teu: number; target: number | null; part: boolean; of: number | null; /** the target typed for exactly this period */ own: number | null }
/** Customers with a booking in the period or a target; with `all` every customer with a booking on record, to type targets for. Those with a target first, the most TEUs first. */
export function customerTargets(rows: FBooking[], l: AdminFigure[], s: Span, all = false): CustomerTarget[] {
  const scope = scopeOf(s), m = new Map<string, FBooking[]>()
  for (const b of rows) if (nameBy(b, 'customer')) { const k = keyBy(b, 'customer'); m.set(k, [...(m.get(k) ?? []), b]) }
  return [...m].map(([key, list]) => {
    const name = nameBy(list[0], 'customer'), tails = [...new Set([key, tight(name)])].map((k) => `|${k}`), t = targetFor(l, 'target_customer_teu', s, tails), teu = list.filter((b) => inR(b.booked, s)).reduce((a, b) => a + b.teu, 0)
    return { key, cid: list[0].cid, name, teu, target: t.v, part: t.part, of: ofTarget(teu, t.v), own: scope === null ? null : tails.map((x) => read(l, 'target_customer_teu', scope + x)).find((v) => v !== null) ?? null }
  }).filter((c) => all || c.teu > 0 || c.target !== null).sort((a, b) => Number(b.target !== null) - Number(a.target !== null) || b.teu - a.teu || a.name.localeCompare(b.name))
}

/* ── concentration ── */
export interface Part { key: string; name: string; v: number; share: number | null; /** how many names stand in "Others" */ of?: number }
export interface Parts { rows: Part[]; /** the largest name */ top: Part | null; total: number; /** not under any name */ none: number }
/** The largest five and the rest as Others. Shares are of what stands under a name; what has none is counted apart. */
export function partsBy(rows: FBooking[], by: By, what: 'teu' | 'usd', max = 5): Parts {
  const all = groupBy(rows, by).map((g) => ({ key: g.key, name: nameBy(g.rows[0], by), v: what === 'teu' ? g.teuAll : g.usd, n: g.n })).filter((g) => (what === 'teu' ? g.v > 0 : g.n > 0))
  const named = all.filter((g) => g.name).sort((a, b) => b.v - a.v || a.name.localeCompare(b.name)), total = named.reduce((a, g) => a + g.v, 0), share = (v: number) => (total > 0 ? v / total : null)
  const list: Part[] = named.map(({ key, name, v }) => ({ key, name, v, share: share(v) })), rest = list.length > max + 1 ? list.slice(max) : []
  const shown = rest.length ? list.slice(0, max) : list, other = rest.reduce((a, g) => a + g.v, 0)
  return { rows: rest.length ? [...shown, { key: '', name: 'Others', v: other, share: share(other), of: rest.length }] : shown, top: list[0] ?? null, total, none: all.filter((g) => !g.name).reduce((a, g) => a + g.v, 0) }
}
export interface Conc { teu: Parts; profit: Parts; line: Parts; agent: Parts }
export const concentrationOf = (f: Figures): Conc => ({ teu: partsBy(f.booked, 'customer', 'teu'), profit: partsBy(f.counted, 'customer', 'usd'), line: partsBy(f.booked, 'line', 'teu'), agent: partsBy(f.booked, 'agent', 'teu') })
const MOST = 0.5, pc = (v: number) => `${Math.round(v * 100)}%`
/** In words, when one customer, line or agent carries more than half, also of what has no name yet; null when none does. */
export function saysOf(c: Conc): string | null {
  const heavy = (p: Parts) => (p.top && (p.top.share ?? 0) > MOST && p.top.v > (p.total + p.none) * MOST ? p.top : null), t = heavy(c.teu), pr = heavy(c.profit), l = heavy(c.line), a = heavy(c.agent), out: string[] = []
  if (pr) out.push(pr.share! > 0.995 ? `All closed freight profit with rates, ${us(c.profit.total)}, comes from one customer, ${pr.name}.` : `${pc(pr.share!)} of closed freight profit comes from one customer, ${pr.name}.`)
  const rest = [t && `${pc(t.share!)} of TEUs are ${t.name}`, l && `${pc(l.share!)} move on ${l.name}`, a && `${pc(a.share!)} go through the agent ${a.name}`].filter((x): x is string => !!x)
  if (rest.length) { const first = t ? rest[0] : rest[0].replace('%', '% of TEUs'); const all = [first, ...rest.slice(1)]; out.push(`${all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]}.`) }
  return out.length ? out.join(' ') : null
}
