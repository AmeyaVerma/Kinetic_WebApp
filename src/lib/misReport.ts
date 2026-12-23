import { boxesOf, daysBetween, type CrInvoice, type Report, type Ship } from './companyReport'

/**
 * Monthly MIS report (Siddharth, 24 Dec: "capt sir would need the monthly mis report as well, build it for both kinetic and rks"; he and Seema ma'am have it
 * too). Pure rules over the Company report (lib/companyReport.ts) and mis_report_data() (SQL 3150), so both reports always agree and the tests can check them.
 *
 *  New bookings   by the day the booking request came in; the day it was added when that is not entered (the rule of Reports and Home).
 *  Sales          tax invoices and debit notes of the month less credit notes, without GST. The ERP's invoice and its Zoho copy count once.
 *  Purchases      Zoho bills of the month, and uploaded line invoices whose bill is not in Zoho yet, without GST.
 *  Received       customer payments by the day they came in, with the TDS they cut.
 *  Money still to receive and to pay is as on today: what stood open on an older month's last day is not kept anywhere, so it is never shown as if it were.
 *  Sister companies are left out, as on the Company report.
 */
export interface MisDoc { id: string; k: 'invoice' | 'bill'; no: string; party: string | null; date: string | null; due: string | null; ff: string | null; net: number | null; inr: number; bal: number }
export interface MisData {
  booked: Record<string, string>; zdocs: MisDoc[]
  credits: { id: string; no: string; party: string | null; date: string | null; net: number | null }[]
  receipts: { on: string; inr: number; tds: number; party: string | null; no: string }[]
}
const isSister = (p: string | null | undefined) => /^(kinetic|rks|fedrex)\b/i.test((p ?? '').trim())
const key = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const name = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ')
export const ymAdd = (ym: string, n: number) => { const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7) }
export const ymWord = (ym: string, long = true) => long ? new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${ym}-01T00:00:00Z`)) : `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`

export interface MisSale { id: string; no: string; party: string; date: string; net: number; ff: string | null; old: boolean }
export interface MisBuy { id: string; no: string; party: string; date: string; net: number; ff: string | null }

const netOf = (i: CrInvoice) => Math.round(Number(i.net ?? i.inr ?? i.total) || 0)
/** Every sale and purchase once, whichever system holds it. */
export function ledger(r: Report, d: MisData): { sales: MisSale[]; buys: MisBuy[] } {
  const erp = [...r.invoices, ...r.old].filter((i) => (i.kind === 'Tax Invoice' || i.kind === 'Debit Note') && !!i.date && !isSister(i.party) && (i.old || i.status !== 'Draft'))
  const have = new Set(erp.map((i) => key(i.no)))
  const sales: MisSale[] = [
    ...erp.map((i) => ({ id: i.id, no: i.no, party: name(i.party), date: i.date!, net: netOf(i), ff: i.ff, old: !!i.old })),
    ...d.zdocs.filter((z) => z.k === 'invoice' && !!z.date && !isSister(z.party) && !have.has(key(z.no))).map((z) => ({ id: z.id, no: z.no, party: name(z.party), date: z.date!, net: z.net ?? z.inr, ff: z.ff, old: false })),
    ...d.credits.filter((c) => !!c.date && !isSister(c.party)).map((c) => ({ id: c.id, no: c.no, party: name(c.party), date: c.date!, net: -(c.net ?? 0), ff: null, old: false })),
  ]
  const buys: MisBuy[] = [
    ...d.zdocs.filter((z) => z.k === 'bill' && !!z.date && !isSister(z.party)).map((z) => ({ id: z.id, no: z.no, party: name(z.party), date: z.date!, net: z.net ?? z.inr, ff: z.ff })),
    ...r.data.buys.filter((b) => !b.zb && b.rd && !isSister(b.vendor)).map((b) => ({ id: b.id, no: b.rd!.no, party: name(b.vendor), date: b.rd!.date ?? b.at, net: Math.round(Number(b.rd!.net ?? b.rd!.inr) || 0), ff: b.ff })),
  ]
  return { sales, buys }
}

const sum = <T,>(l: T[], f: (x: T) => number) => l.reduce((a, x) => a + f(x), 0)
/** Days late, in the four bands of an ageing report. */
export const BANDS = ['Not due yet', '1 to 30 days late', '31 to 60 days late', 'More than 60 days late'] as const
const bandOf = (days: number) => (days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : 3)
export const ageing = (l: { days: number; inr: number | null }[]) => BANDS.map((label, i) => { const x = l.filter((r) => bandOf(r.days) === i); return { label, n: x.length, inr: sum(x, (r) => r.inr ?? 0) } })

export interface MisMonth {
  ym: string; booked: Ship[]; sailed: Ship[]; arrived: Ship[]; closed: Ship[]; doOut: Ship[]; teu: number; boxes: number; empties: number
  sales: number; salesN: number; oldN: number; buys: number; buysN: number; received: number; tds: number; margin: number | null
}

export function misOf(r: Report, d: MisData) {
  const { sales, buys } = ledger(r, d)
  const bookedOn = (s: Ship) => (d.booked[s.id] || s.created || '').slice(0, 10)
  const inM = (x: string | null | undefined, ym: string) => !!x && x.slice(0, 7) === ym
  const receipts = d.receipts.filter((x) => !isSister(x.party))
  const month = (ym: string): MisMonth => {
    const booked = r.ships.filter((s) => inM(bookedOn(s), ym)), sl = sales.filter((x) => inM(x.date, ym)), by = buys.filter((x) => inM(x.date, ym)), rc = receipts.filter((x) => inM(x.on, ym))
    const s = sum(sl, (x) => x.net), b = sum(by, (x) => x.net)
    return {
      ym, booked, teu: sum(booked, (x) => x.teu), boxes: boxesOf(booked),
      sailed: r.ships.filter((x) => x.stage !== 'pipeline' && inM(x.etd, ym)), arrived: r.ships.filter((x) => (x.type === 'Import' || x.nv) && (x.stage === 'arrived' || x.stage === 'closed') && inM(x.arrivedOn, ym)),
      closed: r.ships.filter((x) => x.stage === 'closed' && inM(x.closed_on, ym)), doOut: r.ships.filter((x) => inM(x.doOut, ym)), empties: sum(r.ships, (x) => x.boxes.filter((q) => inM(q.drop, ym)).length),
      sales: s, salesN: sl.length, oldN: sl.filter((x) => x.old).length, buys: b, buysN: by.length, received: sum(rc, (x) => x.inr), tds: sum(rc, (x) => x.tds),
      // with no purchase in the month there is nothing to take off, so no margin is claimed
      margin: by.length && sl.length ? s - b : null,
    }
  }
  /** who and where, for one month's new bookings */
  const group = (l: Ship[], f: (s: Ship) => string) => {
    const m = new Map<string, { name: string; n: number; boxes: number; teu: number }>()
    for (const s of l) { const k = f(s) || 'Not set', id = key(k) || '-'; const g = m.get(id) ?? { name: k, n: 0, boxes: 0, teu: 0 }; g.n++; g.boxes += s.n; g.teu += s.teu; m.set(id, g) }
    return [...m.values()].sort((a, b) => b.teu - a.teu || b.boxes - a.boxes || b.n - a.n || a.name.localeCompare(b.name))
  }
  const customers = (ym: string) => {
    const m = new Map<string, { id: string; name: string; teu: number; n: number; sales: number; owes: number }>()
    const at = (n: string | null) => { const k = key(n) || '-', g = m.get(k) ?? { id: k, name: name(n) || 'Not set', teu: 0, n: 0, sales: 0, owes: 0 }; m.set(k, g); return g }
    for (const s of month(ym).booked) { const g = at(s.customer); g.teu += s.teu; g.n++ }
    for (const x of sales) if (inM(x.date, ym)) at(x.party).sales += x.net
    for (const x of r.receivable) { const g = m.get(key(x.party) || '-'); if (g) g.owes += x.inr }
    return [...m.values()].sort((a, b) => b.sales - a.sales || b.teu - a.teu || a.name.localeCompare(b.name))
  }
  const vendors = (ym: string) => {
    const m = new Map<string, { id: string; name: string; n: number; net: number }>()
    for (const x of buys) if (inM(x.date, ym)) { const k = key(x.party) || '-', g = m.get(k) ?? { id: k, name: x.party || 'Not set', n: 0, net: 0 }; g.n++; g.net += x.net; m.set(k, g) }
    return [...m.values()].sort((a, b) => b.net - a.net)
  }
  /** average days between two dates over the bookings that have both, for work finished in the month */
  const pace = (ym: string) => {
    const avg = (l: number[]) => (l.length ? { days: Math.round((sum(l, (x) => x) / l.length) * 10) / 10, n: l.length } : null)
    const both = (l: [string | null, string | null][]) => l.filter((x): x is [string, string] => !!x[0] && inM(x[1], ym)).map(([a, b]) => daysBetween(a, b)).filter((n) => n >= 0 && n < 200)
    return {
      transit: avg(both(r.ships.filter((s) => !s.byDate).map((s) => [s.etd, s.arrivedOn]))),
      toDo: avg(both(r.ships.filter((s) => !s.byDate).map((s) => [s.arrivedOn, s.doOut]))),
      toEmpty: avg(both(r.ships.flatMap((s) => s.boxes.map((b) => [b.dis ?? s.arrivedOn, b.drop] as [string | null, string | null])))),
    }
  }
  const now = r.today.slice(0, 7)
  // the months that hold anything, at most the last 6, so an empty month before the ERP started is not drawn as a bad one
  const all = Array.from({ length: 6 }, (_, i) => month(ymAdd(now, i - 5)))
  const from = all.findIndex((m) => m.booked.length || m.salesN || m.buysN || m.received || m.sailed.length || m.arrived.length)
  return { month, group, customers, vendors, pace, trend: from < 0 ? all.slice(-1) : all.slice(from), owedAge: ageing(r.receivable), payAge: ageing(r.payable) }
}
export type Mis = ReturnType<typeof misOf>
/** "+3", "-12%": how this month stands against the last one; blank when there is nothing to compare with. */
export function change(a: number, b: number, money = false): string {
  if (!b || a === b) return a === b && b ? 'Same' : ''
  return money || Math.abs(b) >= 20 ? `${a > b ? '+' : '-'}${Math.round((Math.abs(a - b) / Math.abs(b)) * 100)}%` : `${a > b ? '+' : '-'}${Math.round(Math.abs(a - b) * 10) / 10}`
}
