import { againstOf, dayAdd, freightUsd, inR, partsOf, perTeu, tight, type CompanyFigures, type FBooking, type Range, type Span } from './companyFigures.ts'
/**
 * The Customers page and the scorecard (January changes 18, 19, 20, 22, 23, 32 and 40), RKS and Kinetic: pure rules over company_figures() and customer_figures() (SQL 4086).
 *  TEUs          bookings of the period, by the day the booking request came in, as on Home. Profit: closed bookings only, in the month closed.
 *  Payment days  from the day the customer was asked (proforma, or the invoice when that is earlier) to the day the last money came in; invoices paid in full in the period.
 *  Incentive     of bookings closed in the period, as it is paid only after the booking closes.
 *  Dropping      TEUs against the period before, the same number of days on both sides. A year is judged by its last 90 days against the 90 days before.
 */
export interface Pay { id: string; no: string; cid: string | null; party: string; asked: string; paid: string; days: number; bk: string | null; nv: boolean }
export interface Incentive { id: string; nv: boolean; ref: string; cid: string | null; customer: string; cur: string; amt: number; closed: string | null; paid_on: string | null; how: string | null; paid: number | null }
export interface Enquiry {
  id: string; no: string | null; d: string; cid: string | null; customer: string; pol: string; pod: string; fpod: string; agent: string | null; status: 'Open' | 'Won' | 'Lost'; reason: string | null; note: string | null
  rate: number | null; cur: string; wanted: number | null; boxes: unknown
}
export interface OwedDoc { id: string; no: string; kind: string; z: boolean; cid: string | null; party: string; d: string; due: string | null; inr: number; late: number; ff: string | null; nv: string | null }
export interface Terms { id: string; name: string; limit: number | null; days: number | null; by: string | null; at: string | null }
export interface CustomerData { today: string; pays: Pay[]; incentives: Incentive[]; enquiries: Enquiry[]; owed: OwedDoc[]; terms: Terms[] }

const sum = <T,>(l: T[], f: (x: T) => number) => l.reduce((a, x) => a + f(x), 0)
export const ckey = (cid: string | null | undefined, name: string) => cid || tight(name) || '-'
const nameOf = (b: FBooking) => (b.customer === '—' ? '' : b.customer)

/* ── falling or rising ── */
export type Trend = 'Rising' | 'Steady' | 'New' | 'Dropping' | 'Quiet'
export interface Window2 { now: Range; was: Range; /** "the 90 days before" */ word: string; nowWord: string }
export function windowOf(s: Span): Window2 {
  if (s.key === 'fy' || s.key === 'year') return { now: { from: dayAdd(s.to, -89), to: s.to }, was: { from: dayAdd(s.to, -179), to: dayAdd(s.to, -90) }, word: 'the 90 days before', nowWord: 'Last 90 days' }
  const a = againstOf(s)[0]
  return { now: a.now, was: a.was, word: a.word, nowWord: 'This period' }
}
export function trendOf(rows: FBooking[], w: Window2): { trend: Trend; now: number; was: number } {
  const t = (r: Range) => sum(rows.filter((b) => inR(b.booked, r)), (b) => b.teu), now = t(w.now), was = t(w.was)
  const trend: Trend = now === 0 && was === 0 ? 'Quiet' : was === 0 ? (rows.some((b) => b.booked < w.was.from) ? 'Rising' : 'New') : now < was * 0.9 ? 'Dropping' : now > was * 1.1 ? 'Rising' : 'Steady'
  return { trend, now, was }
}

export interface CustomerRow {
  key: string; cid: string | null; name: string; n: number; teu: number; share: number | null; /** closed in the period, with rates */ closedN: number; closedTeu: number; noRates: number; usd: number | null; profitShare: number | null; localPer: number | null
  won: number; asked: number; /** USD; null = none */ inc: number | null; incPaid: number; /** rupees, where the incentive is in rupees */ incInr: number; days: number | null; paysN: number; trend: Trend; now: number; was: number
}
/** Every customer with a booking, a closed booking, an enquiry or a payment in the period, the most TEUs first; customers without a name last. */
export function customersIn(d: CompanyFigures, c: CustomerData, s: Span): CustomerRow[] {
  const m = new Map<string, { cid: string | null; name: string; all: FBooking[]; pays: Pay[]; enq: Enquiry[]; inc: Incentive[] }>()
  const at = (cid: string | null, name: string) => { const k = ckey(cid, name); let g = m.get(k); if (!g) { g = { cid, name, all: [], pays: [], enq: [], inc: [] }; m.set(k, g) } if (!g.name) g.name = name; return g }
  for (const b of d.bookings) at(b.cid, nameOf(b)).all.push(b)
  for (const p of c.pays) if (inR(p.paid, s)) at(p.cid, p.party).pays.push(p)
  for (const e of c.enquiries) if (inR(e.d, s)) at(e.cid, e.customer).enq.push(e)
  for (const i of c.incentives) if (inR(i.closed, s)) at(i.cid, i.customer).inc.push(i)
  const w = windowOf(s)
  const rows = [...m].map(([key, g]) => {
    const booked = g.all.filter((b) => inR(b.booked, s)), closed = g.all.filter((b) => inR(b.closed, s)), p = partsOf(closed), usd = g.inc.filter((i) => i.cur === 'USD')
    return {
      key, cid: g.cid, name: g.name, n: booked.length, teu: sum(booked, (b) => b.teu), share: null as number | null, closedN: p.n, closedTeu: p.teu, noRates: closed.length - p.n, usd: p.n ? p.usd : null, profitShare: null as number | null, localPer: perTeu(p.local, p.localTeu),
      won: g.enq.filter((e) => e.status === 'Won').length, asked: g.enq.length, inc: usd.length ? sum(usd, (i) => i.amt) : null, incPaid: sum(usd, (i) => (i.paid_on ? i.paid ?? i.amt : 0)), incInr: sum(g.inc.filter((i) => i.cur !== 'USD'), (i) => i.amt),
      days: g.pays.length ? sum(g.pays, (x) => x.days) / g.pays.length : null, paysN: g.pays.length, ...trendOf(g.all, w), closedAll: closed.length,
    }
  }).filter((r) => r.n || r.closedAll || r.asked || r.paysN || r.trend === 'Dropping')
  const teu = sum(rows, (r) => r.teu), usd = sum(rows, (r) => r.usd ?? 0)
  return rows.map(({ closedAll: _, ...r }) => ({ ...r, share: teu > 0 ? r.teu / teu : null, profitShare: r.usd === null || usd <= 0 ? null : r.usd / usd }))
    .sort((a, b) => Number(!a.name) - Number(!b.name) || b.teu - a.teu || (b.usd ?? 0) - (a.usd ?? 0) || a.name.localeCompare(b.name))
}
export const droppingOf = (rows: CustomerRow[]) => rows.filter((r) => r.trend === 'Dropping' && r.name).sort((a, b) => b.was - b.now - (a.was - a.now))
/** 64%, under 1%, never a rounded 0% for a customer who has some. */
export const pct = (v: number | null): string => (v === null ? '—' : v > 0 && v < 0.005 ? 'under 1%' : `${Math.round(v * 100)}%`)
export const daysWord = (v: number | null): string => (v === null ? '—' : `${Math.round(v)} ${Math.round(v) === 1 ? 'day' : 'days'}`)
/** "A", "A and B", "A, B and 3 more". */
export const names = (l: string[], max = 4): string => (l.length > max ? `${l.slice(0, max - 1).join(', ')} and ${l.length - max + 1} more` : l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] ?? '')

/* ── one customer ── */
/** TEUs by ETD month, from the first month with one to this month (or a later ETD already booked), at most `max`; bookings without an ETD are counted apart. */
export function monthsOf(rows: FBooking[], today: string, max = 12): { months: { ym: string; teu: number }[]; noEtd: number } {
  const have = new Map<string, number>()
  for (const b of rows) if (b.sailed) { const k = b.sailed.slice(0, 7); have.set(k, (have.get(k) ?? 0) + b.teu) }
  const keys = [...have.keys()].sort(), noEtd = rows.filter((b) => !b.sailed).length
  if (!keys.length) return { months: [], noEtd }
  const last = keys.at(-1)! > today.slice(0, 7) ? keys.at(-1)! : today.slice(0, 7), out: { ym: string; teu: number }[] = []
  for (let ym = keys[0]; ym <= last; ) { out.push({ ym, teu: have.get(ym) ?? 0 }); const y = Number(ym.slice(0, 4)), n = Number(ym.slice(5, 7)); ym = n === 12 ? `${y + 1}-01` : `${y}-${String(n + 1).padStart(2, '0')}` }
  return { months: out.slice(-max), noEtd }
}
/** Freight profit per TEU of closed bookings, or null. */
export const closedPer = (rows: FBooking[]): number | null => { const ok = rows.filter((b) => b.p); return perTeu(sum(ok, freightUsd), sum(ok, (b) => b.teu)) }

/* ── credit ── */
export type Standing = 'Over limit' | 'Pays late' | 'In order' | 'Not set'
export interface CreditRow { key: string; cid: string | null; name: string; owed: number; docs: number; limit: number | null; used: number | null; days: number | null; avg: number | null; paysN: number; standing: Standing; late: boolean; over: boolean; by: string | null; at: string | null }
/** Outstanding against the limit, and the average payment days of the last 12 months against the credit days. */
export function creditOf(c: CustomerData): CreditRow[] {
  const m = new Map<string, { cid: string | null; name: string; t?: Terms; owed: OwedDoc[]; pays: Pay[] }>(), since = dayAdd(c.today, -364)
  const at = (cid: string | null, name: string) => { const k = ckey(cid, name); let g = m.get(k); if (!g) { g = { cid, name, owed: [], pays: [] }; m.set(k, g) } return g }
  for (const t of c.terms) at(t.id, t.name).t = t
  for (const o of c.owed) at(o.cid, o.party).owed.push(o)
  for (const p of c.pays) if (p.paid >= since) m.get(ckey(p.cid, p.party))?.pays.push(p)
  return [...m].map(([key, g]) => {
    const owed = sum(g.owed, (o) => o.inr), limit = g.t?.limit ?? null, days = g.t?.days ?? null, avg = g.pays.length ? sum(g.pays, (p) => p.days) / g.pays.length : null
    const over = limit !== null && owed > limit, late = days !== null && avg !== null && avg > days
    return { key, cid: g.cid, name: g.name, owed, docs: g.owed.length, limit, used: limit ? owed / limit : null, days, avg, paysN: g.pays.length, over, late, standing: (over ? 'Over limit' : late ? 'Pays late' : limit === null && days === null ? 'Not set' : 'In order') as Standing, by: g.t?.by ?? null, at: g.t?.at ?? null }
  }).sort((a, b) => Number(b.over) - Number(a.over) || Number(b.late) - Number(a.late) || b.owed - a.owed || a.name.localeCompare(b.name))
}

/* ── lost enquiries (change 35) ── */
export interface LostRow { e: Enquiry; lane: string; teu: number; /** our sell and the rate it went for, for one container of the first type quoted */ sell: number | null; lostTo: number | null; /** one line per container type, when several were quoted */ sells: string[]; gap: number | null }
export interface LostFigures { lost: LostRow[]; won: number; decided: number; open: number; why: { reason: string; n: number; share: number }[]; /** USD per TEU, of the enquiries lost on rate in USD */ gap: number | null; gapN: number; teu: number; unsized: number }
const boxesIn = (v: unknown) => (Array.isArray(v) ? (v as { type?: unknown; n?: unknown; rate?: unknown }[]).map((x) => ({ type: String(x?.type ?? '').trim(), n: Math.max(0, Number(x?.n) || 0), rate: x?.rate == null ? null : Number(x.rate) })) : [])
/** Enquiries asked in the period. Conversion is of those already decided: an open one is neither won nor lost. */
export function lostIn(c: CustomerData, s: Range, teuOf: (type: string) => number): LostFigures {
  const all = c.enquiries.filter((e) => inR(e.d, s)), won = all.filter((e) => e.status === 'Won').length, m = new Map<string, number>()
  const lost = all.filter((e) => e.status === 'Lost').map((e): LostRow => {
    const b = boxesIn(e.boxes), first = b.find((x) => x.rate !== null) ?? b[0], sell = first?.rate ?? e.rate, size = first ? teuOf(first.type) : 0, lostTo = e.reason === 'rate' ? e.wanted : null, rated = b.filter((x) => x.rate !== null)
    return { e, lane: `${e.pol || '?'} → ${e.fpod || e.pod || '?'}`, teu: sum(b, (x) => x.n * teuOf(x.type)), sell, lostTo, sells: rated.length > 1 ? rated.map((x) => `${x.type} ${e.cur} ${x.rate!.toLocaleString('en-US')}`) : [], gap: e.cur === 'USD' && sell !== null && lostTo !== null && size ? (sell - lostTo) / size : null }
  }).sort((a, b) => b.e.d.localeCompare(a.e.d))
  for (const r of lost) m.set(r.e.reason ?? '', (m.get(r.e.reason ?? '') ?? 0) + 1)
  const gaps = lost.filter((r) => r.gap !== null)
  return { lost, won, decided: won + lost.length, open: all.filter((e) => e.status === 'Open').length, why: [...m].map(([reason, n]) => ({ reason, n, share: n / lost.length })).sort((a, b) => b.n - a.n || a.reason.localeCompare(b.reason)),
    gap: gaps.length ? sum(gaps, (r) => r.gap!) / gaps.length : null, gapN: gaps.length, teu: sum(lost, (r) => r.teu), unsized: lost.filter((r) => !r.teu).length }
}
