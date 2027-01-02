import { inR, tight, type FBooking, type Range } from './companyFigures.ts'
import { lineName, place, teuRates, type RateRow } from './ratesBoard.ts'
import { resolvePlace } from '../components/kinetic/fleet/fleetPlaces.ts'
/**
 * Lines, Lanes, Map, Turnaround and Free days of the Company report (January changes 26 to 31 and 36), RKS and Kinetic: pure rules over company_figures (bookings and TEUs),
 * rates_board (rates) and report_figures (dates, SQL 4091).
 *  Arrival     the actual arrival that was entered (ATA). Where none was entered and the ETA has passed, the ETA stands in, and the page says on how many.
 *  Transit     days from ETD to arrival, on bookings that arrived.
 *  Delay       days by which ETD or ETA was moved later, averaged over the bookings it happened to.
 *  Averages    sell, buy and margin per TEU in USD, weighted by TEUs, over bookings whose rates are in, open ones too. Margin = ocean freight less buy, incentive left out.
 *  A lane runs from the POL to the place where the containers go: the final destination where there is one, else the POD.
 */
export interface RepRow { id: string; imp: boolean; etd: string | null; eta: string | null; ata: string | null; rolls: number; late: number | null; inv: string | null; closed: string | null; free: number | null }
export interface RepData { today: string; rows: RepRow[] }
const DAY = 86_400_000
export const gap = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY)
const add = <T,>(l: T[], f: (x: T) => number) => l.reduce((a, x) => a + f(x), 0)
export const mean = (l: number[]): number | null => (l.length ? add(l, (x) => x) / l.length : null)
/** The day it arrived, and whether that is the ETA standing in. */
export function arrival(r: RepRow, today: string): { d: string; eta: boolean } | null {
  if (r.ata) return { d: r.ata, eta: false }
  return r.eta && (r.eta < today || r.closed) ? { d: r.eta, eta: true } : null
}
export interface Avg { sell: number | null; ocean: number | null; buy: number | null; margin: number | null; /** TEUs with both sell and buy */ rated: number }
export function averages(rows: RateRow[], usd: number | null): Avg {
  const l = rows.filter((r) => r.n && r.teu).map((r) => ({ w: r.n * r.teu!, t: teuRates(r, usd) }))
  // sell less incentive less buy must give the margin beside it, so all of them are of the same containers; where none has both rates, what there is is shown
  const both = l.filter((y) => y.t.profit !== null), base = both.length ? both : l
  const of = (k: 'sell' | 'ocean' | 'buy' | 'profit') => { const x = base.filter((y) => y.t[k] !== null), w = add(x, (y) => y.w); return w ? add(x, (y) => y.t[k]! * y.w) / w : null }
  return { sell: of('sell'), ocean: of('ocean'), buy: of('buy'), margin: of('profit'), rated: add(both, (y) => y.w) }
}
export interface Stat extends Avg { key: string; name: string; rows: FBooking[]; n: number; teu: number; lines: string[]; transit: number | null; /** how many arrived, and of those by their ETA */ arrived: number; byEta: number; rolls: number; delay: number | null; delayed: number }
function statOf(key: string, name: string, rows: FBooking[], by: Map<string, RepRow>, rates: Map<string, RateRow[]>, usd: number | null, today: string): Stat {
  const reps = rows.flatMap((b) => by.get(b.id) ?? []), came = reps.flatMap((r) => { const a = arrival(r, today); return a && r.etd && gap(r.etd, a.d) > 0 ? [{ n: gap(r.etd, a.d), eta: a.eta }] : [] }), late = reps.filter((r) => (r.late ?? 0) > 0)
  const mine = rows.flatMap((b) => rates.get(b.id) ?? [])
  return { key, name, rows, n: rows.length, teu: add(rows, (b) => b.teu), lines: [...new Map(rows.filter((b) => b.line || b.nv).map((b) => [tight(lineWord(b)), lineWord(b)])).values()].sort((a, b) => a.localeCompare(b)),
    transit: mean(came.map((x) => x.n)), arrived: came.length, byEta: came.filter((x) => x.eta).length, rolls: add(reps, (r) => r.rolls), delay: mean(late.map((r) => r.late!)), delayed: late.length, ...averages(mine, usd) }
}
const lineWord = (b: Pick<FBooking, 'line' | 'nv'>) => lineName(b as RateRow)
const byId = <T extends { id: string }>(l: T[]) => { const m = new Map<string, T[]>(); for (const x of l) { const a = m.get(x.id); if (a) a.push(x); else m.set(x.id, [x]) } return m }
function grouped(rows: FBooking[], rep: RepData, board: RateRow[], usd: number | null, of: (b: FBooking) => { key: string; name: string }): Stat[] {
  const by = new Map(rep.rows.map((r) => [r.id, r])), rates = byId(board), m = new Map<string, { name: string; l: FBooking[] }>()
  for (const b of rows) { const g = of(b), x = m.get(g.key); if (x) x.l.push(b); else m.set(g.key, { name: g.name, l: [b] }) }
  return [...m].map(([key, g]) => statOf(key, g.name, g.l, by, rates, usd, rep.today)).sort((a, b) => Number(!a.key || a.key === '-') - Number(!b.key || b.key === '-') || b.teu - a.teu || b.n - a.n || a.name.localeCompare(b.name))
}
/** Every booking of the period by its shipping line. */
export const linesOf = (rows: FBooking[], rep: RepData, board: RateRow[], usd: number | null) => grouped(rows, rep, board, usd, (b) => ({ key: tight(lineWord(b)) || '-', name: lineWord(b) || 'Line not set' }))

/** One name and one key for a port, however it was typed ("MUNDRA PORT SEZ" and "Mundra"). */
export function spot(s: string): { key: string; name: string } | null {
  const name = place(s); if (!name) return null
  const p = resolvePlace(s) ?? resolvePlace(name); return p ? { key: p.id, name: /^ICD|^Nhava/i.test(name) || p.kind !== 'port' ? name.replace(/^ICD TUMB$/i, 'ICD Tumb') : p.name.replace(/\s*\([^)]*\)$/, '') } : { key: tight(name).toLowerCase(), name }
}
export interface Lane extends Stat { from: { key: string; name: string } | null; to: { key: string; name: string } | null }
export const ends = (b: Pick<FBooking, 'pol' | 'pod' | 'fpod'>) => ({ from: spot(b.pol), to: spot(b.fpod) ?? spot(b.pod) })
export const laneKey = (b: Pick<FBooking, 'pol' | 'pod' | 'fpod'>) => { const e = ends(b); return `${e.from?.key ?? ''}~${e.to?.key ?? ''}` }
export function lanesOf(rows: FBooking[], rep: RepData, board: RateRow[], usd: number | null): Lane[] {
  const both = (b: FBooking) => { const e = ends(b); return { key: e.from || e.to ? laneKey(b) : '-', name: e.from || e.to ? `${e.from?.name ?? 'POL not set'} → ${e.to?.name ?? 'POD not set'}` : 'Ports not set' } }
  return grouped(rows, rep, board, usd, both).map((s) => ({ ...s, ...ends(s.rows[0]) }))
}
/** The doc's bands for the freight profit of one TEU, in USD. */
export type Band = 'good' | 'mid' | 'low' | 'none'
export const bandOf = (v: number | null): Band => (v === null ? 'none' : v >= 150 ? 'good' : v >= 50 ? 'mid' : 'low')
export const BAND_WORD: Record<Band, string> = { good: 'Margin USD 150 or more', mid: 'USD 50 to 149', low: 'Below USD 50', none: 'No rates' }

/* ------------------------------------------------------------ turnaround */
export interface Turn { b: FBooking; r: RepRow; came: string; byEta: boolean; /** days from arrival; below 0 = before it */ days: number; on: string }
const turns = (rows: FBooking[], rep: RepData, span: Range, on: (r: RepRow) => string | null): Turn[] => {
  const by = new Map(rep.rows.map((r) => [r.id, r]))
  return rows.flatMap((b) => { const r = by.get(b.id), d = r && on(r), a = r && arrival(r, rep.today); return r?.imp && d && a && inR(d, span) ? [{ b, r, came: a.d, byEta: a.eta, days: gap(a.d, d), on: d }] : [] }).sort((x, y) => y.days - x.days || y.b.ref.localeCompare(x.b.ref))
}
/** Import bookings closed in the period. */
export const closingTurns = (rows: FBooking[], rep: RepData, span: Range) => turns(rows, rep, span, (r) => r.closed)
/** Import bookings that arrived and whose first Tax Invoice is of the period. */
export const invoiceTurns = (rows: FBooking[], rep: RepData, span: Range) => turns(rows, rep, span, (r) => r.inv)
export interface TurnBy { key: string; name: string; n: number; avg: number; rows: Turn[] }
export function turnsBy(l: Turn[]): TurnBy[] {
  const m = new Map<string, Turn[]>()
  for (const t of l) { const k = t.b.cid ?? (tight(t.b.customer) || '-'); m.set(k, [...(m.get(k) ?? []), t]) }
  return [...m].map(([key, rows]) => ({ key, name: rows[0].b.customer && rows[0].b.customer !== '—' ? rows[0].b.customer : 'Customer not set', n: rows.length, avg: mean(rows.map((t) => t.days))!, rows })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
}
export const daysWord = (n: number) => { const r = Math.round(n); return `${r} ${Math.abs(r) === 1 ? 'day' : 'days'}` }
export const sideWord = (n: number) => { const r = Math.round(n), a = Math.abs(r); return r === 0 ? 'On the day' : `${a} ${a === 1 ? 'day' : 'days'} ${r < 0 ? 'before' : 'after'}` }

/* ------------------------------------------------------------ free days */
/** One running container, from the line's free days (freight) or Kinetic's own (NVOCC). end = the last free day. */
export interface FreeBox { id: string; nv: boolean; ref: string; customer: string; line: string; dir: 'Import' | 'Export'; no: string; end: string | null; left: number | null; /** what it costs by now; null = no rates to work it out */ cost: number | null; cur: string | null }
export interface FreeRow { key: string; id: string; nv: boolean; ref: string; customer: string; line: string; dir: 'Import' | 'Export'; n: number; of: number; end: string; left: number; cost: number | null; cur: string | null; dear: boolean }
export const NEAR = 3
export type FreeState = 'over' | 'near' | 'inside' | 'unset'
export const freeState = (b: Pick<FreeBox, 'left'>): FreeState => (b.left === null ? 'unset' : b.left < 0 ? 'over' : b.left <= NEAR ? 'near' : 'inside')
/** Containers of one booking that end on the same day stand on one line; the most days over come first. */
export function freeRows(boxes: FreeBox[], of: (id: string) => number | undefined): FreeRow[] {
  const m = new Map<string, FreeBox[]>()
  for (const b of boxes) if (b.end && b.left !== null) { const k = `${b.id}|${b.end}`; m.set(k, [...(m.get(k) ?? []), b]) }
  return [...m].map(([key, l]) => { const b = l[0], priced = l.filter((x) => x.cost !== null); return { key, id: b.id, nv: b.nv, ref: b.ref, customer: b.customer, line: b.line, dir: b.dir, n: l.length, of: Math.max(of(b.id) ?? 0, boxes.filter((x) => x.id === b.id).length), end: b.end!, left: b.left!, cost: priced.length ? add(priced, (x) => x.cost!) : null, cur: priced[0]?.cur ?? null, dear: l.some((x) => x.left! < 0) } })
    .sort((a, b) => a.left - b.left || a.ref.localeCompare(b.ref))
}
/** Detention so far, currency by currency, and how many containers over their days have no rate. */
export function exposure(boxes: FreeBox[]): { sums: [string, number][]; unpriced: number } {
  const over = boxes.filter((b) => freeState(b) === 'over'), m = new Map<string, number>()
  for (const b of over) if (b.cost !== null) m.set(b.cur ?? 'USD', (m.get(b.cur ?? 'USD') ?? 0) + b.cost)
  return { sums: [...m], unpriced: over.filter((b) => b.cost === null).length }
}
export const leftWord = (n: number) => (n < 0 ? `${-n} ${n === -1 ? 'day' : 'days'} over` : n === 0 ? 'Ends today' : `${n} ${n === 1 ? 'day' : 'days'} left`)
