import { portShown } from './portDisplay.ts'
import { shown, tight } from './companyFigures.ts'
/**
 * The Rates page (January changes 7, 15, 17, 33), RKS and Kinetic: pure rules over rates_board() (SQL 4084). One row is one container type of one booking.
 * Rates are typed per container; to hold a 20' against a 40' every rate shown beside another is per TEU, in USD. Profit = ocean freight less buy, the incentive left out.
 */
export interface RateRow {
  id: string; nv: boolean; ref: string; cid: string | null; customer: string; pol: string; pod: string; fpod: string; line: string | null; agent: string | null; aid: string | null; typ: string | null
  etd: string | null; made: string; closed: string | null; box: string; n: number; /** TEU of one container; null = type not known */ teu: number | null
  cur: string; /** final sell of one container, the incentive in it */ sell: number | null; inc: number | null; buy: number | null; buy_cur: string; rebate: number | null; ver: string
}
export interface RatesBoard { today: string; usd: number | null; target_margin: number | null; rows: RateRow[] }
const two = (n: number) => Math.round(n * 100) / 100
export const portWord = (s: string) => portShown(shown(s))
/** The shipping line or slot partner; an NVOCC booking without one is the company's own service. */
export const lineName = (r: RateRow) => r.line?.trim() || (r.nv ? 'Kinetic NVOCC' : '')
export const lineOf = (r: RateRow) => lineName(r) || 'Line not set'
export const custKey = (r: RateRow) => r.cid || tight(r.customer) || '-'
/** "20'", "40' HC": sizes as the owner writes them. */
export const sizeShown = (box: string) => { const m = /^(20|40|45)\s*'?\s*(.*)$/.exec(box.trim()); return m ? `${m[1]}'${m[2] && !/^(GP|DV|DC|ST)$/i.test(m[2]) ? ` ${m[2]}` : ''}` : box }
export const boxesOf = (r: RateRow) => `${r.n}x${sizeShown(r.box)}`
/** In a lane "Jawaharlal Nehru (Nhava Sheva)" and "Nhava Sheva" are one place, said once. */
export const place = (s: string) => (/jawaharlal|nhava/i.test(s) ? 'Nhava Sheva' : portWord(s))
export const laneOf = (r: RateRow) => { const p = place(r.pod), f = place(r.fpod); return `${place(r.pol) || 'POL not set'} → ${p || f || 'POD not set'}${p && f && tight(p) !== tight(f) ? `, ${f}` : ''}` }

/** One rate per TEU in USD. A rupee rate is turned at today's rate; null = not typed, or the type or the rate of the day is not known. */
export function perTeuUsd(v: number | null, cur: string, r: RateRow, usd: number | null): number | null {
  if (v === null || !r.teu) return null
  const u = cur === 'USD' ? v : usd ? v / usd : null
  return u === null ? null : two(u / r.teu)
}
export interface TeuRates { ocean: number | null; inc: number | null; sell: number | null; buy: number | null; profit: number | null }
export function teuRates(r: RateRow, usd: number | null): TeuRates {
  const sell = perTeuUsd(r.sell, r.cur, r, usd), inc = perTeuUsd(r.inc, r.cur, r, usd), buy = perTeuUsd(r.buy, r.buy_cur, r, usd), ocean = sell === null ? null : two(sell - (inc ?? 0))
  return { ocean, inc, sell, buy, profit: ocean === null || buy === null ? null : two(ocean - buy) }
}
/** The day a rate belongs to: the sailing, and until that is typed the day the booking was made. */
export const dayOf = (r: RateRow) => r.etd ?? r.made
export const latestFirst = (a: RateRow, b: RateRow) => dayOf(b).localeCompare(dayOf(a)) || b.ref.localeCompare(a.ref) || a.box.localeCompare(b.box)

/* ── pickers ── */
export interface Pick3 { pol: string; pod: string; cust: string }
const fits = (r: RateRow, p: Partial<Pick3>) => (!p.pol || tight(r.pol) === p.pol) && (!p.pod || tight(r.pod) === p.pod || tight(r.fpod) === p.pod) && (!p.cust || custKey(r) === p.cust)
export const found = (rows: RateRow[], p: Partial<Pick3>) => rows.filter((r) => fits(r, p)).sort(latestFirst)
export interface Opt { key: string; name: string; n: number }
/** What can be picked in one box, given the other two; the busiest on top. What is picked stays in the list. */
export function optionsOf(rows: RateRow[], of: keyof Pick3, p: Pick3): Opt[] {
  const m = new Map<string, Opt & { ids: Set<string> }>(), put = (key: string, name: string, id: string) => { if (!key || !name) return; const o = m.get(key) ?? { key, name, n: 0, ids: new Set<string>() }; o.ids.add(id); o.n = o.ids.size; m.set(key, o) }
  for (const r of rows) {
    if (!fits(r, { ...p, [of]: '' })) continue
    if (of === 'pol') put(tight(r.pol), portWord(r.pol), r.id)
    else if (of === 'pod') { put(tight(r.pod), portWord(r.pod), r.id); put(tight(r.fpod), portWord(r.fpod), r.id) }
    else if (r.customer) put(custKey(r), r.customer, r.id)
  }
  if (p[of] && !m.has(p[of])) { const r = rows.find((x) => fits(x, { [of]: p[of] })); if (r) put(p[of], of === 'cust' ? r.customer : of === 'pol' ? portWord(r.pol) : tight(r.pod) === p.pod ? portWord(r.pod) : portWord(r.fpod), r.id) }
  return [...m.values()].map(({ key, name, n }) => ({ key, name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
}

/* ── missing ── */
export const isMissing = (r: RateRow) => !r.sell || !r.buy
/** Every booking without a sell or a buy, closed ones first, then the latest sailing. All container types of such a booking stand together. */
export function missingOf(rows: RateRow[]): RateRow[][] {
  const by = new Map<string, RateRow[]>()
  for (const r of rows) by.set(r.id, [...(by.get(r.id) ?? []), r])
  return [...by.values()].filter((l) => l.some(isMissing)).sort((a, b) => Number(!a[0].closed) - Number(!b[0].closed) || latestFirst(a[0], b[0]))
}

/* ── buy over time ── */
export interface TrendPoint { day: string; v: number; refs: string[] }
export interface TrendLine { name: string; pts: TrendPoint[] }
/** One line per shipping line: its buy per TEU by ETD. Bookings of one line on one day are one point, weighted by their TEUs. */
export function trendOf(rows: RateRow[], usd: number | null): TrendLine[] {
  const m = new Map<string, { name: string; days: Map<string, { w: number; t: number; refs: string[] }> }>()
  for (const r of rows) {
    const v = perTeuUsd(r.buy, r.buy_cur, r, usd)
    if (v === null || !lineName(r)) continue
    const k = tight(lineName(r)), l = m.get(k) ?? { name: lineName(r), days: new Map() }, d = l.days.get(dayOf(r)) ?? { w: 0, t: 0, refs: [] }, w = Math.max(1, r.n) * r.teu!
    d.w += w; d.t += v * w; if (!d.refs.includes(r.ref)) d.refs.push(r.ref); l.days.set(dayOf(r), d); m.set(k, l)
  }
  return [...m.values()].map((l) => ({ name: l.name, pts: [...l.days].map(([day, d]) => ({ day, v: two(d.t / d.w), refs: d.refs })).sort((a, b) => a.day.localeCompare(b.day)) }))
    .sort((a, b) => b.pts.length - a.pts.length || a.name.localeCompare(b.name))
}
/** The POL with the most buys: what the chart opens with. */
export const busiestPol = (rows: RateRow[]) => optionsOf(rows.filter((r) => r.buy && lineName(r)), 'pol', { pol: '', pod: '', cust: '' })[0]?.key ?? ''
/** Round steps for an axis that holds every value. */
export function ticksOf(lo: number, hi: number, want = 4): number[] {
  if (lo === hi) { lo -= 50; hi += 50 }
  const raw = (hi - lo) / want, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((x) => x * p).find((x) => x >= raw)!, out: number[] = []
  for (let v = Math.floor(lo / step) * step; v < hi + step; v += step) out.push(two(v))
  return out
}

/* ── quote helper ── */
export interface LineQuote { line: string; row: RateRow; buy: number; ocean: number | null; sell: number | null }
export interface Quote { /** last final sell to this customer on the lane, per TEU */ last: { row: RateRow; sell: number; inc: number } | null; lines: LineQuote[] }
/** Ocean freight at target = buy + target margin; final sell = ocean freight + incentive. Buy = the latest one of each line on the lane, whoever the customer was. */
export function quoteOf(rows: RateRow[], p: Pick3, margin: number | null, inc: number | null, usd: number | null): Quote {
  const lane = found(rows, { pol: p.pol, pod: p.pod }), sold = p.cust ? lane.find((r) => custKey(r) === p.cust && teuRates(r, usd).sell !== null) : undefined, lines = new Map<string, LineQuote>()
  const last = sold ? { row: sold, sell: teuRates(sold, usd).sell!, inc: teuRates(sold, usd).inc ?? 0 } : null, add = inc ?? 0
  if (p.pol && p.pod) for (const r of lane) {
    const buy = teuRates(r, usd).buy, k = tight(lineName(r))
    if (buy === null || !k || lines.has(k)) continue
    const ocean = margin === null ? null : two(buy + margin)
    lines.set(k, { line: lineName(r), row: r, buy, ocean, sell: ocean === null ? null : two(ocean + add) })
  }
  return { last, lines: [...lines.values()].sort((a, b) => a.buy - b.buy) }
}
/** The text to send to a customer: the final sell only, never the buy, the margin or the incentive. */
export const quoteText = (pol: string, pod: string, l: { line: string; sell: number }) => `Ocean freight ${pol} to ${pod}: USD ${l.sell.toLocaleString('en-US')} per TEU, ${l.line}.`

/** Quick booking filled with a quote: the ports, the customer, the ocean freight and the incentive per TEU, and the line it is for. A POD that is a final place on that booking takes its port with it. */
export function quickTo(rows: RateRow[], p: Pick3, l: LineQuote): string {
  const q = new URLSearchParams(), r = l.row, cust = p.cust ? rows.find((x) => custKey(x) === p.cust) : undefined
  q.set('pol', r.pol); q.set('pod', r.pod)
  if (r.fpod && tight(r.fpod) !== tight(r.pod) && tight(r.fpod) === p.pod) q.set('fpod', r.fpod)
  if (cust?.cid) q.set('customer', cust.cid)
  if (l.ocean !== null) q.set('ocean', String(l.ocean))
  if (l.sell !== null && l.ocean !== null && l.sell > l.ocean) q.set('incentive', String(Math.round((l.sell - l.ocean) * 100) / 100))
  if (r.nv) q.set('nv', '1'); else if (r.line) q.set('line', r.line)
  return `/quick-booking?${q}`
}
