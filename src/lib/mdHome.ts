import { containerShort, groupTypes } from './containerLabel'
import type { Report, Ship } from './companyReport'
import type { Outstanding } from './outstandingByCustomer'

/**
 * The MD view's own rules (mockups 1 and 2, 25 Dec 2026): Home's first row, "Booking at a glance" and what stands beside a proforma before it is
 * approved. Pure, over what md_company_report(), rks_soa_home() and the outstanding report already return, so every screen gives one answer.
 */

/** How the MD's Home greets them. */
export const mdName = (name: string | null | undefined): string => {
  const w = (name ?? '').trim().split(/\s+/)
  return /^capt\.?$/i.test(w[0] ?? '') ? 'Capt. sir' : /^seema$/i.test(w[0] ?? '') ? "Seema ma'am" : w[0] ?? ''
}

/** 10X20, or 2X20 + 1X40: the containers of a booking as people write them. */
export const mixOfShip = (s: Pick<Ship, 'n' | 'size' | 'boxes'>): string => containerShort({ count: s.n, types: groupTypes(s.boxes.map((b) => b.s)), size: s.size })

/* ── buy, sell or freight terms missing ── */
export interface RatesGap { buy: boolean; sell: boolean; terms: boolean }
/** What is not entered yet. A rate of 0 is a blank one. Every container type needs its own; terms are the MBL's (Collect or Prepaid). */
export function ratesGap(s: Pick<Ship, 'rates' | 'mbl_t'>): RatesGap {
  const r = s.rates ?? [], none = (k: 'buy' | 'sell') => !r.length || r.some((x) => !(Number(x[k]) > 0))
  return { buy: none('buy'), sell: none('sell'), terms: !/^\s*(collect|prepaid)/i.test(s.mbl_t ?? '') }
}
export const hasGap = (g: RatesGap) => g.buy || g.sell || g.terms
export interface RatesRow { ship: Ship; gap: RatesGap }
const ORDER: Record<Ship['stage'], number> = { pipeline: 0, ongoing: 1, arrived: 2, closed: 3 }
/** Open bookings, not on hold, with something missing: what sails next first, then what arrives next, then what is here (the latest first). */
export function ratesMissing(r: Pick<Report, 'open'>): RatesRow[] {
  const at = (s: Ship) => (s.stage === 'pipeline' ? s.etd : s.eta) ?? '9999'
  return r.open.filter((s) => !s.hold).map((ship) => ({ ship, gap: ratesGap(ship) })).filter((x) => hasGap(x.gap))
    .sort((a, b) => ORDER[a.ship.stage] - ORDER[b.ship.stage] || (a.ship.stage === 'arrived' ? at(b.ship).localeCompare(at(a.ship)) : at(a.ship).localeCompare(at(b.ship))) || a.ship.ref.localeCompare(b.ship.ref))
}

/* ── SOA to settle (SQL 3370) ── */
export interface SoaLine { agent_id: string; agent: string; month: string; step: 'Not started' | 'Draft' | 'Approved' | 'Sent'; bookings: number; rebate: number; credits: number; to_invoice: number; net: number; no_terms: number; no_buy: number; to_fix: number; invoiced: boolean }
export type SoaDo = 'fix' | 'approve' | 'debit' | 'send' | 'settle'
/** The one next thing for a month: fill what is missing, approve, raise the debit note, send, settle. */
export const soaDo = (l: SoaLine): SoaDo => (l.step === 'Sent' ? (l.to_invoice > 0 && !l.invoiced ? 'debit' : 'settle') : l.step === 'Approved' ? (l.to_invoice > 0 && !l.invoiced ? 'debit' : 'send') : l.to_fix > 0 ? 'fix' : 'approve')
export interface SoaAgent { id: string; name: string; /** the month to do first: an SOA is approved oldest month first */ first: SoaLine; months: SoaLine[]; bookings: number }
/** One row per agent, the oldest open month first. */
export function soaByAgent(lines: SoaLine[]): SoaAgent[] {
  const by = new Map<string, SoaLine[]>()
  for (const l of lines) by.set(l.agent_id, [...(by.get(l.agent_id) ?? []), l])
  return [...by.values()].map((l) => l.sort((a, b) => a.month.localeCompare(b.month))).map((m) => ({ id: m[0].agent_id, name: m[0].agent, first: m[0], months: m, bookings: m.reduce((n, x) => n + x.bookings, 0) }))
    .sort((a, b) => a.first.month.localeCompare(b.first.month) || a.name.localeCompare(b.name))
}

/* ── what the customer owes, beside a proforma ── */
/** The other unpaid invoices of the customer this invoice is for; null when the invoice is not in the outstanding report. The same figures as Invoicing.
 *  A proforma that waits for approval is not owed itself (kr/066): then all that its customer owes is "besides". */
export function owedBesides(o: Outstanding, invoiceId: string): { currency: string; amount: number }[] | null {
  const c = o.customers.find((x) => x.invoices.some((i) => i.id === invoiceId))
  if (!c) return invoiceId in o.held ? o.customers.find((x) => x.key === o.held[invoiceId])?.due ?? [] : null
  const mine = c.invoices.find((i) => i.id === invoiceId)!
  return c.due.map((d) => ({ currency: d.currency, amount: Math.round((d.amount - (d.currency === mine.currency ? mine.balance : 0)) * 100) / 100 })).filter((d) => d.amount > 0)
}

/** ₹4,10,000, or USD 1,200 */
export const owedText = (l: { currency: string; amount: number }[]): string => l.map((d) => `${d.currency === 'INR' ? '₹' : `${d.currency} `}${Math.round(d.amount).toLocaleString(d.currency === 'INR' ? 'en-IN' : 'en-US')}`).join(' and ')

/* ── ocean freight margin of a booking: sell less buy, per container type times its containers ── */
const feet = (v: string | null | undefined) => /(\d{2})/.exec(v ?? '')?.[1] ?? ''
/** null when a rate is missing or the containers of a type cannot be told apart, so a wrong figure never shows. Never local charges. */
export function marginOf(s: Pick<Ship, 'rates' | 'n' | 'boxes'>): { currency: string; amount: number }[] | null {
  const r = s.rates ?? []
  if (!r.length || r.some((x) => !(Number(x.buy) > 0) || !(Number(x.sell) > 0))) return null
  const out = new Map<string, number>()
  let counted = 0
  for (const x of r) {
    const same = s.boxes.filter((b) => b.s === x.t).length, byFeet = r.filter((y) => feet(y.t) === feet(x.t)).length === 1 ? s.boxes.filter((b) => feet(b.s) === feet(x.t)).length : 0
    const n = same || (r.length === 1 ? s.n : byFeet)
    if (!n) return null
    counted += n
    const cur = x.cur ?? 'USD'
    out.set(cur, (out.get(cur) ?? 0) + n * (Number(x.sell) - Number(x.buy)))
  }
  return counted === s.n ? [...out].map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 })) : null
}

/* ── Booking at a glance ── */
export interface GlanceSale { id: string; no: string; kind: string; owed: number; late: number }
export interface GlanceBuy { id: string; no: string; vendor: string | null; inr: number | null }
export interface Glance { sales: GlanceSale[]; buys: GlanceBuy[]; back: number; out: number; lastDay: string | null; margin: ReturnType<typeof marginOf> }
/** One booking's invoices (each with what is still to pay), its containers and the first last day among those still out. */
export function glanceOf(r: Pick<Report, 'data'>, s: Ship, free: { ffId: string; returned: string | null; discharged: string | null; ends: string | null }[]): Glance {
  const due = new Map(s.invoices.map((i) => [i.id, i]))
  const back = s.states.filter((x) => x === 'back').length, here = s.states.filter((x) => x === 'pod' || x === 'enroute' || x === 'fpod' || x === 'out').length
  const ends = free.filter((f) => f.ffId === s.id && !f.returned && f.discharged && f.ends).map((f) => f.ends!.slice(0, 10)).sort()
  return {
    sales: r.data.invoices.filter((i) => i.ff === s.id).map((i) => ({ id: i.id, no: i.no, kind: i.kind, owed: due.get(i.id)?.inr ?? 0, late: Math.max(0, due.get(i.id)?.days ?? 0) })),
    buys: r.data.buys.filter((b) => b.ff === s.id).map((b) => ({ id: b.id, no: b.no || b.file || '', vendor: b.vendor, inr: (b.zb ?? b.rd)?.inr ?? null })),
    back, out: here, lastDay: ends[0] ?? null, margin: marginOf(s),
  }
}
