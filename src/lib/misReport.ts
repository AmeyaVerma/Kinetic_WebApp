import { boxesOf, dayIn, daysBetween, inrShort, sumInr, type CrInvoice, type Report, type Ship } from './companyReport'
import { closedProfit } from './mdHomeKl'
import { portShown } from './portDisplay'

/**
 * Monthly MIS report, RKS and Kinetic: a tab of the Company report (owner, 24 and 26 Dec 2026). Pure rules over the Company report (lib/companyReport.ts) and
 * mis_report_data() (SQL 3581), so both always agree and the tests can check them.
 *
 *  New bookings   by the day the booking request came in; the day it was added when that is not entered (the rule of Reports and Home).
 *  Sales          tax invoices and debit notes of the month less credit notes, without GST. The ERP's invoice and its Zoho copy count once.
 *  Costs          Zoho bills of the month, and uploaded line invoices whose bill is not in Zoho yet, without GST.
 *  Office         the month's office expenses (SQL 3580) before GST that is claimed back.
 *  Staff          the month's total salaries, for Admins only, by the month they are for (SQL 3581). With one person paid the database gives office and staff together and no
 *                 separate figure. A month with none entered says so and is called "before salaries"; it is never compared as if it were better.
 *  Profit         of the bookings closed in the month (owner, 2 Jan 2027, SQL 4083), so never this month's sales less this month's bills. With none counted it is not known.
 *  Left over      that profit less office less salaries.
 *  Received       customer payments by the day they came in, with the TDS they cut.
 *  What customers owe and what we owe are as on today: what stood open on an older month's last day is not kept anywhere, so it is never shown as if it were.
 *  Sister companies are left out, as on the Company report.
 */
export interface MisDoc { id: string; k: 'invoice' | 'bill'; no: string; party: string | null; date: string | null; due: string | null; ff: string | null; net: number | null; inr: number; bal: number }
export interface MisData {
  booked: Record<string, string>; zdocs: MisDoc[]
  credits: { id: string; no: string; party: string | null; date: string | null; net: number | null }[]
  receipts: { on: string; inr: number; tds: number; party: string | null; no: string }[]
  office?: { m: string; name: string; inr: number }[]; /** monthly items with nothing typed, per month */ office_wait?: Record<string, number>; /** total salaries per month; one: a single person was paid, so inr is office and staff together (null when no office expense is typed) */ salaries?: { m: string; inr: number | null; one?: boolean }[]; renewals?: { name: string; by: string }[]
}
const isSister = (p: string | null | undefined) => /^(kinetic|rks|fedrex)\b/i.test((p ?? '').trim())
const key = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const name = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ')
export const ymAdd = (ym: string, n: number) => { const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7) }
export const monthName = (ym: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(new Date(`${ym}-01T00:00:00Z`))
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
  sales: number; salesN: number; /** how many of them are credit notes */ creditN: number; oldN: number; buys: number; buysN: number; received: number; tds: number; /** profit of the bookings closed in the month; null when none is counted */ margin: number | null; /** closed in the month, and how many of them are counted */ shut: number; counted: number
  /** office expenses of the month; null when none is typed */ office: number | null; /** total salaries; null when not entered or not to be shown alone */ staff: number | null
  /** one person paid: office and staff as one figure */ both: number | null; /** one person paid, with or without a figure */ one: boolean
  /** what is left; null when no closed booking is counted */ left: number | null
}
/** the month's salaries are counted */
export const paidIn = (m: MisMonth) => m.staff !== null || m.both !== null
/** what is left before salaries; null when it is not known, or would give one person's pay away */
export const beforePay = (m: MisMonth) => (m.margin === null || m.both !== null ? null : m.margin - (m.office ?? 0))
/** The salaries of the month in one short sentence, for the places that do not show them as a line. */
export const payNote = (m: MisMonth): string => (m.both !== null ? 'Staff salaries are included in office and staff costs.' : m.one ? 'Salaries are not counted yet: they are shown only together with office expenses, and none is typed.' : m.staff === null ? 'Salaries not entered for this month.' : '')

export function misOf(r: Report, d: MisData) {
  const { sales, buys } = ledger(r, d)
  const bookedOn = (s: Ship) => (d.booked[s.id] || s.created || '').slice(0, 10)
  const inM = (x: string | null | undefined, ym: string) => !!x && x.slice(0, 7) === ym
  const receipts = d.receipts.filter((x) => !isSister(x.party))
  const month = (ym: string): MisMonth => {
    const booked = r.ships.filter((s) => inM(bookedOn(s), ym)), sl = sales.filter((x) => inM(x.date, ym)), by = buys.filter((x) => inM(x.date, ym)), rc = receipts.filter((x) => inM(x.on, ym))
    const s = sum(sl, (x) => x.net), b = sum(by, (x) => x.net), of = (d.office ?? []).filter((x) => x.m === ym), office = of.length ? sum(of, (x) => Number(x.inr)) : null, cp = closedProfit(r, ym), margin = cp.n || cp.apart ? cp.inr : null
    const pay = (d.salaries ?? []).find((x) => x.m === ym), one = !!pay?.one, both = one && pay!.inr !== null ? Number(pay!.inr) : null, staff = pay && !one && pay.inr !== null ? Number(pay.inr) : null
    return {
      ym, booked, teu: sum(booked, (x) => x.teu), boxes: boxesOf(booked),
      sailed: r.ships.filter((x) => x.stage !== 'pipeline' && inM(x.etd, ym)), arrived: r.ships.filter((x) => (x.type === 'Import' || x.nv) && (x.stage === 'arrived' || x.stage === 'closed') && inM(dayIn(x), ym)),
      closed: r.ships.filter((x) => x.stage === 'closed' && inM(x.closed_on, ym)), doOut: r.ships.filter((x) => inM(x.doOut, ym)), empties: sum(r.ships, (x) => x.boxes.filter((q) => inM(q.drop, ym)).length),
      sales: s, salesN: sl.length, creditN: d.credits.filter((c) => inM(c.date, ym) && !isSister(c.party)).length, oldN: sl.filter((x) => x.old).length, buys: b, buysN: by.length, received: sum(rc, (x) => x.inr), tds: sum(rc, (x) => x.tds),
      margin, shut: cp.of, counted: cp.n, office, staff, both, one, left: margin === null ? null : margin - (both ?? (office ?? 0) + (staff ?? 0)),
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
  /** a month's office expenses, one line per name, biggest first */
  const office = (ym: string) => { const m = new Map<string, { name: string; inr: number }>(); for (const x of d.office ?? []) if (x.m === ym) { const k = key(x.name), g = m.get(k) ?? { name: x.name, inr: 0 }; g.inr += Number(x.inr); m.set(k, g) } return { rows: [...m.values()].sort((a, b) => b.inr - a.inr), waiting: d.office_wait?.[ym] ?? 0 } }
  /** where the containers of new bookings come from (imports) or go to (exports), biggest first, the rest as Others */
  const lanes = (ym: string, max = 5) => { const l = group(month(ym).booked, (s) => (s.type === 'Import' ? port(s.pol) || 'POL not set' : `${port(s.pod) || 'POD not set'} (export)`)); return l.length <= max ? l : [...l.slice(0, max - 1), l.slice(max - 1).reduce((a, x) => ({ ...a, n: a.n + x.n, boxes: a.boxes + x.boxes, teu: a.teu + x.teu }), { name: 'Others', n: 0, boxes: 0, teu: 0 })] }
  return { month, group, lanes, office, customers, vendors, pace, noReceipts: !receipts.length, renewals: d.renewals ?? [], trend: from < 0 ? all.slice(-1) : all.slice(from), owedAge: ageing(r.receivable), payAge: ageing(r.payable) }
}
export type Mis = ReturnType<typeof misOf>
/** "NHAVA SHEVA (INNSA)" → "Nhava Sheva" */
const port = (p: string | null) => portShown(p).replace(/\s*\([^)]*\)\s*$/, '')

/** "+3", "-12%": how this month stands against the last one; blank when there is nothing to compare with. */
export function change(a: number, b: number, money = false): string {
  if (!b || a === b) return a === b && b ? 'Same' : ''
  return money || Math.abs(b) >= 20 ? `${a > b ? '+' : '-'}${Math.round((Math.abs(a - b) / Math.abs(b)) * 100)}%` : `${a > b ? '+' : '-'}${Math.round(Math.abs(a - b) * 10) / 10}`
}
export const inrWord = (v: number) => (v ? inrShort(v) : '₹0')

/* ── the headline and its sentence: fixed rules, no AI ── */
export interface MisHead { label: string; big: string; bold: string; rest: string; say: string; /** the month still runs */ running: boolean }
const over60 = (r: Report) => sumInr(r.receivable.filter((x) => x.days > 60))
const pct = (a: number, b: number) => Math.round((Math.abs(a - b) / Math.abs(b)) * 100)
/** How sales and line costs moved, in one short sentence. */
function moved(a: MisMonth, b: MisMonth, last: string, running: boolean): string {
  if (!a.salesN || !b.salesN || b.sales <= 0) return !a.salesN ? 'No invoice is made yet.' : ''
  const up = a.sales > b.sales, s = pct(a.sales, b.sales), knowCost = a.buysN > 0 && b.buysN > 0 && b.buys > 0, cUp = a.buys > b.buys, c = knowCost ? pct(a.buys, b.buys) : 0
  if (s >= 200 && up) return `Sales are ${(a.sales / b.sales).toFixed(1).replace('.0', '')} times ${running ? 'all of ' : ''}${last}.`
  if (running) return `Sales are ${s === 0 ? 'level with' : `${s}% ${up ? 'above' : 'below'}`} all of ${last}${knowCost ? ` and line costs ${c === 0 ? 'level' : `${c}% ${cUp ? 'above' : 'below'}`}` : ''}.`
  const sales = s === 0 ? 'Sales stayed level' : `Sales ${up ? 'rose' : 'fell'} ${s}%`
  if (!knowCost) return `${sales}.`
  if (c === 0) return `${sales} and line costs stayed level.`
  if (s !== 0 && up === cUp) return up && c < s ? `${sales} and line costs only ${c}%.` : up ? `${sales}, but line costs rose ${c}%.` : `${sales} and line costs ${c}%.`
  return `${sales} while line costs ${cUp ? 'rose' : 'fell'} ${c}%.`
}
/** One month against another, like with like: a cost that only one of them holds is left out of both, and the words say so. */
export function versus(a: MisMonth, b: MisMonth): { d: number; base: number; note: string } | null {
  if (a.left === null || b.left === null) return null
  const has = (m: MisMonth) => m.office !== null || m.both !== null, solo = a.both !== null || b.both !== null, out = (w: string) => `, both before ${w}`
  if (paidIn(a) === paidIn(b) && has(a) === has(b)) return { d: a.left - b.left, base: b.left, note: '' }
  if (solo || (paidIn(a) !== paidIn(b) && has(a) !== has(b))) return { d: a.margin! - b.margin!, base: b.margin!, note: out('office and salary costs') }
  if (paidIn(a) !== paidIn(b)) return { d: beforePay(a)! - beforePay(b)!, base: beforePay(b)!, note: out('salaries') }
  return { d: a.margin! - (a.staff ?? 0) - b.margin! + (b.staff ?? 0), base: b.margin! - (b.staff ?? 0), note: out('office expenses') }
}
/** "Profit less office and salary costs" */
export const leftWord = (m: MisMonth) => { const l = [...(m.office !== null || m.both !== null ? ['office'] : []), ...(paidIn(m) ? ['salary'] : [])]; return l.length ? `Profit less ${l.join(' and ')} costs` : 'Profit' }
/** Which bookings the profit stands for: closed ones only, and how many of them are left out. */
export const closedWord = (m: Pick<MisMonth, 'shut' | 'counted'>, ym: string) => {
  const all = `${m.shut} booking${m.shut === 1 ? '' : 's'} closed in ${monthName(ym)}`
  return !m.shut ? `No booking was closed in ${monthName(ym)}.` : m.counted === m.shut ? `On ${all}.` : `On ${m.counted} of ${all}, the others have no sell or buy yet.`
}
export function headOf(r: Report, mis: Mis, ym: string): MisHead {
  const running = ym === r.today.slice(0, 7), a = mis.month(ym), b = mis.month(ymAdd(ym, -1)), last = monthName(ymAdd(ym, -1)), whole = running ? `all of ${last}` : last
  const late = over60(r), anyLate = sumInr(r.receivable.filter((x) => x.days > 0))
  const weak = late > 0 ? `The weak spot is collection: ${inrShort(late)} is more than 60 days late.` : anyLate > 0 ? `${inrShort(anyLate)} is late, none of it by more than 60 days.` : r.receivable.length ? 'No customer is late.' : ''
  const out = (label: string, big: string, bold: string, rest: string, ...say: string[]): MisHead => ({ label, big, bold, rest, running, say: say.filter(Boolean).join(' ') })
  if (a.left === null) {
    const why = !a.shut ? `No booking ${running ? 'is' : 'was'} closed in ${monthName(ym)}${running ? ' yet' : ''}, so there is no profit to show.` : `${a.shut === 1 ? 'The booking' : `None of the ${a.shut} bookings`} closed in ${monthName(ym)} has ${a.shut === 1 ? 'no sell or buy' : 'a sell and a buy'} entered, so the profit is not known.`
    const d = a.sales - b.sales
    return out(running ? 'Sales so far' : 'Sales', inrWord(a.sales), b.salesN && a.salesN ? `${inrShort(Math.abs(d))} ${d >= 0 ? 'more' : 'less'}` : '', b.salesN && a.salesN ? `than ${whole}` : '', why, a.salesN ? moved(a, b, last, running) : '', weak)
  }
  const label = `${leftWord(a)}${running ? ', so far' : ''}${paidIn(a) ? '' : ', before salaries'}`, tail = [closedWord(a, ym), a.office === null && a.both === null && !a.one ? `No office expense is typed for ${monthName(ym)}.` : '', a.both === null ? payNote(a) : ''].filter(Boolean).join(' ')
  const v = versus(a, b)
  if (!v) return out(label, inrWord(a.left), '', `${last} has no full figure to compare with`, moved(a, b, last, running), tail, weak)
  const d = v.d, near = Math.abs(d) <= Math.max(1, Math.abs(v.base) * 0.05)
  const lead = running ? (d > 0 && !near ? `Already better than ${last}.` : `${monthName(ym)} is still running.`) : near ? `Much the same as ${last}.` : d > 0 ? 'A better month.' : 'A weaker month.'
  return out(label, inrWord(a.left), near ? 'About the same' : `${inrShort(Math.abs(d))} ${d > 0 ? 'more' : 'less'}`, `${near ? 'as' : 'than'} ${whole}${v.note}`, lead, moved(a, b, last, running), tail, weak)
}

/* ── what to look at: as on today, each line opens its list ── */
export interface MisLook { key: string; bold: string; text: string; to: string }
/** `losses`: a closed booking that lost money (lib/companyFunds.ts). */
export function lookAt(r: Report, mis: Mis, losses: { profit: number }[], ym: string): MisLook[] {
  const late = r.receivable.filter((x) => x.days > 60), who = new Set(late.map((x) => key(x.party))).size, now = r.today.slice(0, 7), out: MisLook[] = []
  const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`
  if (late.length) out.push({ key: 'late', bold: many(who, 'customer'), text: `${who === 1 ? 'is' : 'are'} over 60 days late, together ${inrShort(sumInr(late))}.`, to: '/company?tab=money&late=60' })
  if (losses.length) out.push({ key: 'loss', bold: many(losses.length, 'booking'), text: `made a loss. The largest is ${inrShort(Math.abs(Math.min(...losses.map((x) => x.profit))))}.`, to: '/company?tab=profit&loss=1' })
  if (r.noBills) out.push({ key: 'nobills', bold: 'No line or vendor bill', text: 'is in the ERP, so costs and what we owe are not known.', to: '/company?tab=money&show=out' })
  else { const n = noBill(r).length; if (n) out.push({ key: 'nobill', bold: many(n, 'sailed booking'), text: `${n === 1 ? 'has' : 'have'} no line invoice yet, so ${n === 1 ? 'its' : 'their'} local profit is not known.`, to: '/company?tab=ships&bill=none' }) }
  const wait = mis.office(ym).waiting
  if (wait) out.push({ key: 'office', bold: many(wait, 'office bill'), text: `${wait === 1 ? 'is' : 'are'} not typed for ${monthName(ym)}.`, to: `/finance/office-expenses${ym === now ? '' : `?m=${ym}`}` })
  // at Kinetic there is no place to enter them yet, so nobody is sent looking for one
  if (ym < now && !r.kl && !paidIn(mis.month(ym)) && !mis.month(ym).one) out.push({ key: 'pay', bold: 'Salaries', text: `are not entered for ${monthName(ym)}, so the profit after costs is too high.`, to: '/hr' })
  if (mis.renewals.length) { const past = mis.renewals.filter((x) => x.by < r.today).length; out.push({ key: 'renew', bold: many(mis.renewals.length, 'renewal'), text: `${mis.renewals.length === 1 ? 'is' : 'are'} due in the next 30 days${past ? `, ${past} already late` : ''}.`, to: '/finance/office-expenses#renewals' }) }
  return out
}
/** Sailed and not closed, with no line invoice or bill of any kind on it. The Shipments tab shows the same list (?bill=none). */
export const noBill = (r: Report): Ship[] => r.open.filter((s) => s.stage !== 'pipeline' && !r.data.buys.some((b) => b.ff === s.id) && !(r.data.bkbills ?? []).some((b) => b.ff === s.id))
