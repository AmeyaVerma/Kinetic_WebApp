/**
 * The company summary, the profit cards and the Profit page (January changes 4, 5, 6, 16 and 25), RKS and Kinetic: pure rules over company_figures()
 * (SQL 4083), so every page shows one and the same figure and the tests can check it.
 *
 *  Profit        only from closed bookings, in the month the booking was closed. Freight = ocean freight less buy (the incentive is left out),
 *                local = local sales less local purchases, ancillary = what an Admin typed as gained through our relations.
 *  Rates missing a closed booking without its sell or buy is in no profit figure; it is counted and said.
 *  Invoiced      tax invoices and debit notes less credit notes, with GST, by invoice date. Received: by the day the money came in.
 *  Bookings      by the day the booking request came in. Sister companies are left out, as in the Company report.
 *  Open bookings their profit stands apart and is never added to any other figure.
 */
export interface Parts { sell: number; inc: number; buy: number; freight: number; /** null: not every local invoice is in */ ls: number | null; lc: number | null; local: number | null; anc: number }
export interface FBooking {
  id: string; ref: string; nv: boolean; type: string | null; customer: string; cid: string | null; pol: string; pod: string; fpod: string; line: string | null; agent: string | null; aid: string | null
  n: number; teu: number; booked: string; sailed: string | null; eta: string | null; closed: string | null; /** rupees per USD on the closing day; today's for an open booking */ fx: number | null
  missing: string[]; lmiss: string[]; /** closed */ p?: Parts | null; /** open */ w?: Parts | null
}
export interface FInvoice { id: string; no: string; kind: 'Tax Invoice' | 'Debit Note' | 'Credit Note'; party: string; pid: string | null; d: string; inr: number; net: number; bk: string | null; z: boolean; sis: boolean }
export interface FReceipt { id: string; d: string; no: string; inv: string; party: string; mode: string | null; bk: string | null; inr: number; tds: number; sis: boolean }
export interface FLoose { name: string; m: string; inr: number; open: boolean }
export interface FExpense { m: string; name: string; inr: number; k: 'office' | 'renewal' | 'salary' | 'both' }
export interface CompanyFigures {
  from: string; today: string; usd: number | null; bookings: FBooking[]; loose: FLoose[]; invoices: FInvoice[]; receipts: FReceipt[]; outstanding: { n: number; inr: number }
  expenses: FExpense[]; no_office: string[]; no_salary: string[]; one_paid: string[]; tax: Record<string, { rate: number; by: string | null; at: string }>
}

/* ── the period ── */
export type SpanKey = 'month' | 'quarter' | 'fy' | 'year' | 'range'
export const SPANS: { key: SpanKey; label: string }[] = [{ key: 'month', label: 'This month' }, { key: 'quarter', label: 'Quarter' }, { key: 'fy', label: 'Financial year' }, { key: 'year', label: 'Calendar year' }, { key: 'range', label: 'Date range' }]
export interface Range { from: string; to: string }
export interface Span extends Range { key: SpanKey; /** "Financial year 2026-27" */ name: string }
const pad = (n: number) => String(n).padStart(2, '0')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const isDay = (s: string | null | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))
const utc = (iso: string) => new Date(`${iso}T00:00:00Z`)
export const dayAdd = (iso: string, n: number) => new Date(utc(iso).getTime() + n * 86_400_000).toISOString().slice(0, 10)
/** The same day n months on; 31 May less one month is 30 April. */
export function monthAdd(iso: string, n: number): string {
  const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)) - 1 + n, last = new Date(Date.UTC(y, m + 1, 0)), d = Math.min(Number(iso.slice(8, 10)), last.getUTCDate())
  return `${last.getUTCFullYear()}-${pad(last.getUTCMonth() + 1)}-${pad(d)}`
}
export const fyOf = (iso: string) => Number(iso.slice(0, 4)) - (Number(iso.slice(5, 7)) >= 4 ? 0 : 1)
export const fyName = (fy: number) => `${fy}-${pad((fy + 1) % 100)}`
export const dayWord = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`
export const ymWords = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
/** A period up to today; a date range as typed. An impossible range is the financial year. */
export function spanOf(key: SpanKey, today: string, from?: string | null, to?: string | null): Span {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)), fy = fyOf(today)
  if (key === 'month') return { key, from: `${today.slice(0, 7)}-01`, to: today, name: ymWords(today) }
  if (key === 'quarter') { const s = Math.floor((m - 1) / 3) * 3 + 1, q = s === 1 ? 4 : (s - 1) / 3; return { key, from: `${y}-${pad(s)}-01`, to: today, name: `Quarter ${q} of ${fyName(fy)}` } }
  if (key === 'year') return { key, from: `${y}-01-01`, to: today, name: `Calendar year ${y}` }
  if (key === 'range' && isDay(from) && isDay(to) && from <= to) return { key, from, to, name: 'Date range' }
  return { key: 'fy', from: `${fy}-04-01`, to: today, name: `Financial year ${fyName(fy)}` }
}
export const spanWords = (s: Range) => (s.from === s.to ? dayWord(s.from) : `${dayWord(s.from)} to ${dayWord(s.to)}`)
/**
 * What the figures are held against (change 25). Each side covers the same number of days, so a month that has just begun is not held against a whole one.
 * A year is shown against last year, and its running month against last month.
 */
export interface Against { word: string; now: Range; was: Range }
export function againstOf(s: Span): Against[] {
  const shift = (r: Range, n: number): Range => ({ from: monthAdd(r.from, n), to: monthAdd(r.to, n) }), lastYear = (r: Range): Against => ({ word: 'last year', now: r, was: shift(r, -12) })
  const mine = { from: s.from, to: s.to }
  if (s.key === 'month') return [{ word: 'last month', now: mine, was: shift(mine, -1) }, lastYear(mine)]
  if (s.key === 'quarter') return [{ word: 'last quarter', now: mine, was: shift(mine, -3) }, lastYear(mine)]
  if (s.key === 'range') { const n = Math.round((utc(s.to).getTime() - utc(s.from).getTime()) / 86_400_000) + 1; return [{ word: 'the days before', now: mine, was: { from: dayAdd(s.from, -n), to: dayAdd(s.from, -1) } }, lastYear(mine)] }
  const month = { from: `${s.to.slice(0, 7)}-01`, to: s.to }
  return [{ word: 'last month', now: month, was: shift(month, -1) }, lastYear(mine)]
}
/** The first day the figures have to be read from: the earliest day any of them needs, so a change of period seldom reads again. */
export function readFrom(s: Span, today: string): string {
  const need = [s.from, ...againstOf(s).map((a) => a.was.from), `${fyOf(today) - 1}-04-01`].sort()[0], oldest = dayAdd(today, -1490)
  return `${(need < oldest ? oldest : need).slice(0, 7)}-01`
}

/* ── the figures ── */
const sum = <T,>(l: T[], f: (x: T) => number) => l.reduce((a, x) => a + f(x), 0)
export const inR = (d: string | null | undefined, r: Range) => !!d && d.slice(0, 10) >= r.from && d.slice(0, 10) <= r.to
/** Freight profit in USD at the rate it was counted with. */
export const freightUsd = (b: FBooking) => { const p = b.p ?? b.w; return p && b.fx ? p.freight / b.fx : 0 }
export const perTeu = (v: number, teu: number): number | null => (teu > 0 ? v / teu : null)

export interface Money3 { freight: number; usd: number; teu: number; n: number; local: number; /** TEUs and bookings whose local profit is known */ localTeu: number; localN: number; ls: number; lc: number; anc: number; ancN: number; inc: number }
/** The three parts of profit over bookings that count. */
export function partsOf(rows: FBooking[]): Money3 {
  const ok = rows.filter((b) => b.p ?? b.w), loc = ok.filter((b) => (b.p ?? b.w)!.local !== null), P = (b: FBooking) => (b.p ?? b.w)!
  return {
    freight: sum(ok, (b) => P(b).freight), usd: sum(ok, freightUsd), teu: sum(ok, (b) => b.teu), n: ok.length, local: sum(loc, (b) => P(b).local!), localTeu: sum(loc, (b) => b.teu), localN: loc.length,
    ls: sum(loc, (b) => P(b).ls ?? 0), lc: sum(loc, (b) => P(b).lc ?? 0), anc: sum(ok, (b) => P(b).anc), ancN: ok.filter((b) => P(b).anc !== 0).length, inc: sum(ok, (b) => P(b).inc),
  }
}
export interface Figures extends Money3 {
  invoices: FInvoice[]; invoiced: number; receipts: FReceipt[]; received: number; booked: FBooking[]; teuBooked: number
  /** closed in the period */ closed: FBooking[]; /** with their rates in */ counted: FBooking[]; /** closed, sell or buy missing */ noRates: FBooking[]; /** rates in, local charges not all in */ noLocal: FBooking[]
  /** Kinetic: costs and bills on no booking */ loose: FLoose[]; looseInr: number
  gross: number | null; expenses: FExpense[]; spent: number | null; net: number | null; /** null: a rate is missing */ tax: number | null; after: number | null; /** financial years without a tax rate */ noTax: number[]; rates: number[]
}
export function figuresIn(d: CompanyFigures, r: Range): Figures {
  const invoices = d.invoices.filter((i) => !i.sis && inR(i.d, r)), receipts = d.receipts.filter((x) => !x.sis && inR(x.d, r)), booked = d.bookings.filter((b) => inR(b.booked, r))
  const closed = d.bookings.filter((b) => inR(b.closed, r)), counted = closed.filter((b) => b.p), m = partsOf(counted)
  const inM = (ym: string, q: Range) => ym >= q.from.slice(0, 7) && ym <= q.to.slice(0, 7)
  const loose = d.loose.filter((x) => inM(x.m, r)), looseOk = loose.filter((x) => !x.open)
  // one stretch per financial year, so each year's tax rate falls on its own profit
  const fys: { fy: number; r: Range }[] = []
  for (let fy = fyOf(r.from); fy <= fyOf(r.to); fy++) fys.push({ fy, r: { from: [r.from, `${fy}-04-01`].sort()[1], to: [r.to, `${fy + 1}-03-31`].sort()[0] } })
  const grossIn = (q: Range) => { const c = counted.filter((b) => inR(b.closed, q)), x = partsOf(c), l = looseOk.filter((o) => inM(o.m, q)); return c.length || l.length ? x.freight + x.local + x.anc + sum(l, (o) => o.inr) : null }
  const gross = grossIn(r), expenses = d.expenses.filter((e) => inM(e.m, r)), spent = expenses.length ? sum(expenses, (e) => e.inr) : null, net = gross === null || spent === null ? null : gross - spent
  const rateOf = (fy: number) => d.tax[String(fy)]?.rate ?? null, used = fys.filter((f) => grossIn(f.r) !== null || d.expenses.some((e) => inM(e.m, f.r))), noTax = used.filter((f) => rateOf(f.fy) === null).map((f) => f.fy)
  const tax = net === null || noTax.length || !used.length ? null : sum(used, (f) => Math.max(0, (grossIn(f.r) ?? 0) - sum(d.expenses.filter((e) => inM(e.m, f.r)), (e) => e.inr)) * rateOf(f.fy)! / 100)
  return {
    ...m, invoices, invoiced: sum(invoices, (i) => i.inr), receipts, received: sum(receipts, (x) => x.inr), booked, teuBooked: sum(booked, (b) => b.teu), closed, counted, noRates: closed.filter((b) => !b.p), noLocal: counted.filter((b) => b.p!.local === null),
    loose, looseInr: sum(looseOk, (x) => x.inr), gross, expenses, spent, net, tax, after: net === null || tax === null ? null : net - tax, noTax, rates: [...new Set(used.map((f) => rateOf(f.fy)).filter((x): x is number => x !== null))],
  }
}
/** What is not typed in for the months of the period, so nobody reads the net profit as the last word. */
export function gapsIn(d: CompanyFigures, r: Range): string[] {
  const mine = (l: string[]) => l.filter((m) => m >= r.from.slice(0, 7) && m <= r.to.slice(0, 7)), one = mine(d.one_paid), out: string[] = []
  const office = mine(d.no_office), pay = mine(d.no_salary).filter((m) => !one.includes(m))
  if (office.length) out.push(`No office expense is typed for ${monthsList(office)}.`)
  if (pay.length) out.push(`No staff salary is entered for ${monthsList(pay)}.`)
  if (one.length) out.push(`${monthsList(one)}: one person was paid, so that salary is not shown or counted until an office expense is typed for the month.`)
  return out
}
/** "Apr to Aug 2026, Oct 2026" */
export function monthsList(l: string[]): string {
  const at = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)), runs: string[][] = []
  for (const ym of [...l].sort()) { const last = runs[runs.length - 1]; if (last && at(ym) === at(last[last.length - 1]) + 1) last.push(ym); else runs.push([ym]) }
  return runs.map((r) => { const a = r[0], b = r[r.length - 1]; return a === b ? ymWords(a) : `${a.slice(0, 4) === b.slice(0, 4) ? ymWords(a).slice(0, 3) : ymWords(a)} to ${ymWords(b)}` }).join(', ')
}
/** Everything open, with its rates in and without. */
export function openOf(d: CompanyFigures) {
  const open = d.bookings.filter((b) => !b.closed), rows = open.filter((b) => b.w)
  return { ...partsOf(rows), rows, missing: open.filter((b) => !b.w), of: open.length }
}

/* ── by customer, POL, line ── */
export type By = 'customer' | 'pol' | 'pod' | 'line' | 'lane' | 'agent'
export const BY: Record<By, { head: string; none: string }> = { customer: { head: 'Customer', none: 'Customer not set' }, pol: { head: 'POL', none: 'POL not set' }, pod: { head: 'POD', none: 'POD not set' }, line: { head: 'Line', none: 'Line not set' }, lane: { head: 'Lane', none: 'Ports not set' }, agent: { head: 'Agent', none: 'No agent' } }
export const tight = (s: string) => s.toUpperCase().replace(/\s*\([^)]*\)/g, '').replace(/[^A-Z0-9]/g, '')
export const shown = (s: string) => s.trim().replace(/\s*\([^)]*\)\s*$/, '')
export const nameBy = (b: FBooking, by: By): string => (by === 'customer' ? (b.customer === '—' ? '' : b.customer) : by === 'line' ? b.line?.trim() || (b.nv ? 'Kinetic NVOCC' : '') : by === 'agent' ? b.agent ?? '' : by === 'pol' ? shown(b.pol) : by === 'pod' ? shown(b.pod) : b.pol || b.pod ? `${shown(b.pol) || 'POL'} → ${shown(b.pod) || 'POD'}` : '')
export const keyBy = (b: FBooking, by: By): string => (by === 'customer' && b.cid ? b.cid : by === 'agent' && b.aid ? b.aid : tight(nameBy(b, by)) || '-')
export interface Group extends Money3 { key: string; name: string; rows: FBooking[]; /** all of its TEUs, also of bookings that do not count */ teuAll: number; noRates: number }
/** One line per customer, port, line or lane, the largest profit first; those without a known profit last. */
export function groupBy(rows: FBooking[], by: By): Group[] {
  const m = new Map<string, FBooking[]>()
  for (const b of rows) { const k = keyBy(b, by); m.set(k, [...(m.get(k) ?? []), b]) }
  return [...m].map(([key, l]) => ({ key, name: nameBy(l[0], by) || BY[by].none, rows: l, teuAll: sum(l, (b) => b.teu), noRates: l.filter((b) => !(b.p ?? b.w)).length, ...partsOf(l) }))
    .sort((a, b) => Number(b.n > 0) - Number(a.n > 0) || (b.freight + b.local + b.anc) - (a.freight + a.local + a.anc) || b.teuAll - a.teuAll || a.name.localeCompare(b.name))
}
export const routeOf = (b: Pick<FBooking, 'pol' | 'pod' | 'fpod'>) => { const p = shown(b.pod), f = shown(b.fpod); return `${shown(b.pol) || 'POL'} → ${p || f || 'POD'}${f && p && tight(f) !== tight(p) ? `, ${f}` : ''}` }

/* ── how figures are written ── */
export const rs = (v: number) => { const r = Math.round(v); return `${r < 0 ? '-' : ''}₹${Math.abs(r).toLocaleString('en-IN')}` }
export const us = (v: number) => { const r = Math.round(v); return `${r < 0 ? '-' : ''}USD ${Math.abs(r).toLocaleString('en-US')}` }
export const rsShort = (v: number) => { const a = Math.abs(v), s = v < 0 ? '-' : ''; return a >= 1e7 ? `${s}₹${(a / 1e7).toFixed(2)} Cr` : a >= 1e5 ? `${s}₹${(a / 1e5).toFixed(2)} L` : rs(v) }

/** One comparison line: how a figure stands against an earlier one. */
export interface Delta { word: string; /** null: the ERP has nothing for that time */ text: string | null; up: boolean | null; title: string; /** set when the line is about the running month under a longer period's figure */ lead?: string }
export type FigurePick = { of: (f: Figures) => number | null; /** how the difference is written */ as: 'percent' | 'rupees' | 'bookings' | 'TEUs' | 'usd' }
/** The first day the ERP holds anything from; before it there is nothing to compare with. */
export const firstDay = (d: CompanyFigures) => [...d.bookings.map((b) => b.booked), ...d.invoices.map((i) => i.d)].filter(Boolean).sort()[0] ?? d.today
export function deltasOf(s: Span, pick: FigurePick, at: (r: Range) => Figures, first: string): Delta[] {
  return againstOf(s).map(({ word, now, was }) => {
    const title = `${spanWords(now)} against ${spanWords(was)}`, lead = s.key === 'month' || now.from === s.from ? undefined : 'This month', a = pick.of(at(now)), b = was.to < first ? null : pick.of(at(was))
    if (a === null || b === null) return { word, text: null, up: null, title, lead }
    const diff = a - b, size = Math.abs(diff)
    if (Math.round(size) === 0) return { word, text: 'Same', up: null, title, lead }
    const words = pick.as === 'percent' ? (b ? `${Math.round((size / Math.abs(b)) * 100)}%` : rsShort(size)) : pick.as === 'rupees' ? rsShort(size) : pick.as === 'usd' ? us(size) : `${Math.round(size * 10) / 10} ${pick.as === 'bookings' ? (size === 1 ? 'booking' : 'bookings') : size === 1 ? 'TEU' : 'TEUs'}`
    return { word, text: words, up: diff > 0, title, lead }
  })
}

/** A booking whose customer is only a name takes the link of another booking, or of a customer in `more`, with exactly that name; never when two customers share it. */
export function linkNames(rows: FBooking[], more: { id: string | null; name: string }[] = []): FBooking[] {
  const m = new Map<string, string | null>()
  for (const x of [...rows.map((b) => ({ id: b.cid, name: b.customer })), ...more]) { const k = tight(x.name); if (x.id && k) m.set(k, m.has(k) && m.get(k) !== x.id ? null : x.id) }
  return rows.map((b) => { const id = b.cid ? null : m.get(tight(b.customer)); return id ? { ...b, cid: id } : b })
}
