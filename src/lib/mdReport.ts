import { figuresIn, firstDay, fyName, fyOf, gapsIn, groupBy, inR, linkNames, monthAdd, perTeu, ymWords, type By, type CompanyFigures, type Figures, type Range, type Span, dayAdd, dayWord } from './companyFigures.ts'
import { customersIn, daysWord, droppingOf, pct, type CustomerData } from './customerFigures.ts'
import { agentsIn, dayWords, type AgentData } from './agentFigures.ts'
import { ageing, type MoneyData, type SoaNet } from './moneyFigures.ts'
import { lanesOf, linesOf, type RepData, type Stat } from './reportFigures.ts'
import { lineName, place, type RatesBoard } from './ratesBoard.ts'
import { alertsOf, type LineOver } from './alerts.ts'
/**
 * The month-end MD report (January change 41), RKS and Kinetic: what was kept on the day it was made (SQL 4093), worked out with the same rules as the pages, as plain tables for the PDF.
 * Everything of the month is of that month only. Outstanding, funds and alerts are as on the day the report was made, and say so.
 */
export interface ReportData {
  company: CompanyFigures; customers: CustomerData; money: MoneyData; agents: AgentData; soa: SoaNet; rates: RatesBoard; report: RepData
  over: LineOver[]; settings: { key: string; scope: string; value: number }[]; /** md_company_report(), for the funds */ funds: unknown
}
export interface Kept { month: string; at: string; /** null: by the ERP itself, on the 1st */ by: string | null; data: ReportData }
/** In the order they are read; the company figures start a report afresh. */
export const PARTS = ['company', 'customers', 'money', 'agents', 'soa', 'rates', 'report', 'over', 'settings', 'funds'] as const
/** What the report needs of fundsOf(). */
export interface FundsIn { weeks: { key: string; label: string; need: number; come: number; run: number }[]; next30: { need: number; come: number }; noBills: boolean; /** bookings with a part not known yet */ left: number; of: number }

export interface RCol { label: string; /** share of the width */ w: number; right?: boolean }
export interface RTable { title: string; cols: RCol[]; rows: string[][]; total?: string[]; notes?: string[]; /** said in place of a table without a row */ none: string }
export interface RCard { label: string; value: string; sub: string }
export interface RSection { title: string; /** in the list on the cover */ inside: string; cards?: RCard[]; tables: RTable[] }
export interface MdReport { ym: string; month: string; made: string; by: string | null; cover: RCard[]; sections: RSection[] }

const n0 = (v: number) => { const r = Math.round(v); return `${r < 0 ? '-' : ''}${Math.abs(r).toLocaleString('en-US')}` }
const inr = (v: number) => { const r = Math.round(v); return `${r < 0 ? '-' : ''}${Math.abs(r).toLocaleString('en-IN')}` }
const one = (v: number) => String(Math.round(v * 10) / 10), or = (v: number | null, f: (x: number) => string) => (v === null ? '—' : f(v))
const rupees = (v: number) => `${v < 0 ? '-' : ''}₹${inr(Math.abs(v))}`, usd = (v: number) => `${Math.round(v) < 0 ? '-' : ''}USD ${n0(Math.abs(v))}`
const short = (v: number) => { const a = Math.abs(v), s = v < 0 ? '-' : ''; return a >= 1e7 ? `${s}₹${(a / 1e7).toFixed(2)} Cr` : a >= 1e5 ? `${s}₹${(a / 1e5).toFixed(2)} L` : rupees(v) }
const many = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`, add = <T,>(l: T[], f: (x: T) => number) => l.reduce((a, x) => a + f(x), 0)
const L = (label: string, w: number): RCol => ({ label, w }), R = (label: string, w: number): RCol => ({ label, w, right: true })

export const monthRange = (ym: string): Range => ({ from: `${ym}-01`, to: dayAdd(monthAdd(`${ym}-01`, 1), -1) })
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const monthName = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`

/** The months that have ended and have something in the ERP, the latest first, at most twelve. */
export function monthsToShow(today: string, first: string | null, kept: string[]): string[] {
  const out: string[] = [], from = first?.slice(0, 7) ?? '9999'
  for (let i = 1; i <= 12; i++) { const ym = monthAdd(`${today.slice(0, 7)}-01`, -i).slice(0, 7); if (ym >= from || kept.includes(ym)) out.push(ym) }
  return out
}

export function mdReport(k: Kept, funds: FundsIn): MdReport {
  const x = k.data, ym = k.month.slice(0, 7), month = monthRange(ym), made = new Date(Date.parse(k.at) + 19_800_000).toISOString().slice(0, 10), asOn = `as on ${dayWord(made)}`
  const ids = [...x.customers.terms, ...x.customers.pays.map((p) => ({ id: p.cid, name: p.party })), ...x.customers.owed.map((o) => ({ id: o.cid, name: o.party }))]
  const d: CompanyFigures = { ...x.company, bookings: linkNames(x.company.bookings, ids) }, first = firstDay(d), f = figuresIn(d, month), name = monthName(ym)

  /* 1. the month against the month before, the same month last year and the year so far */
  const before = monthRange(monthAdd(month.from, -1).slice(0, 7)), last = monthRange(monthAdd(month.from, -12).slice(0, 7)), year: Range = { from: `${fyOf(month.from)}-04-01`, to: month.to }
  const of = (r: Range) => (r.to < first ? null : figuresIn(d, r)), side = [f, of(before), of(last), figuresIn(d, year)]
  const line = (label: string, pick: (q: Figures) => number | null, as: (v: number) => string) => [label, ...side.map((q) => or(q && pick(q), as))]
  const closed = (q: Figures, v: number) => (q.counted.length ? v : null)
  const summary: RTable = {
    title: `${name} in figures`, none: '', cols: [L('Figure', 30), R(ymWords(ym), 17), R(ymWords(before.from), 17), R(ymWords(last.from), 17), R(`FY ${fyName(fyOf(month.from))} so far`, 19)],
    rows: [
      line('Invoiced', (q) => q.invoiced, rupees), line('Receipts', (q) => q.received, rupees), line('Bookings', (q) => q.booked.length, n0), line('TEUs', (q) => q.teuBooked, one),
      line('Bookings closed', (q) => q.closed.length, n0), line('Freight profit, closed', (q) => closed(q, q.usd), usd), line('Local profit, closed', (q) => (q.localN ? q.local : null), rupees), line('Ancillary profit', (q) => closed(q, q.anc), rupees),
      line('Gross profit', (q) => q.gross, rupees), line('Indirect expenses', (q) => q.spent, rupees), line('Net profit', (q) => q.net, rupees), line('Profit after tax', (q) => q.after, rupees),
    ],
    notes: [
      'Profit is of bookings closed in the month, the incentive left out. Invoiced and Receipts are with GST; group companies are left out. A dash means the ERP has no figure.',
      ...(f.noRates.length ? [`${many(f.noRates.length, 'booking')} closed in the month ${f.noRates.length === 1 ? 'has' : 'have'} no sell or buy and ${f.noRates.length === 1 ? 'is' : 'are'} in no profit figure: ${f.noRates.map((b) => b.ref).join(', ')}.`] : []),
      ...(f.noLocal.length ? [`Local profit is not known for ${f.noLocal.map((b) => b.ref).join(', ')}: not every local invoice is in.`] : []), ...gapsIn(d, month),
      ...(f.noTax.length && f.net !== null ? [`The income tax rate of ${f.noTax.map(fyName).join(' and ')} is not set.`] : []),
    ],
  }

  /* 2. profit */
  const profit = (by: By, title: string, head: string): RTable => {
    const g = groupBy(f.closed, by)
    return {
      title, none: 'No booking was closed in the month.', cols: [L(head, 30), R('Bookings', 10), R('TEUs', 9), R('Freight (USD)', 14), R('USD per TEU', 12), R('Local (₹)', 13), R('Ancillary (₹)', 12)],
      rows: g.map((r) => [r.name, n0(r.rows.length), one(r.teuAll), r.n ? n0(r.usd) : '—', r.n ? or(perTeu(r.usd, r.teu), n0) : '—', r.localN ? inr(r.local) : '—', r.n ? inr(r.anc) : '—']),
      total: ['Total', n0(f.closed.length), one(add(f.closed, (b) => b.teu)), f.counted.length ? n0(f.usd) : '—', or(perTeu(f.usd, f.teu), n0), f.localN ? inr(f.local) : '—', f.counted.length ? inr(f.anc) : '—'],
    }
  }

  /* 3. customers */
  const span: Span = { key: 'month', ...month, name: ymWords(ym) }, all = customersIn(d, x.customers, span), cust = all.filter((c) => c.n || c.closedN || c.noRates || c.paysN), drop = droppingOf(all), pays = x.customers.pays.filter((p) => inR(p.paid, month))
  const customers: RTable = {
    title: 'Customers', none: 'No booking, closing or payment in the month.', cols: [L('Customer', 31), R('Bookings', 10), R('TEUs', 9), R('Share of TEUs', 13), R('Profit (USD)', 12), R('Share of profit', 13), R('Payment days', 12)],
    rows: cust.map((c) => [c.name || 'Customer not set', n0(c.n), one(c.teu), pct(c.share), or(c.usd, n0), pct(c.profitShare), or(c.days, daysWord)]),
    total: ['Total', n0(f.booked.length), one(f.teuBooked), '', f.counted.length ? n0(f.usd) : '—', '', pays.length ? daysWord(add(pays, (p) => p.days) / pays.length) : '—'],
    notes: ['Payment days run from the day the customer was asked to the day the last money came in, on invoices paid in full in the month.'],
  }
  const dropping: RTable = {
    title: `Volume dropping against ${ymWords(before.from)}`, none: 'No customer booked clearly less than the month before.', cols: [L('Customer', 52), R(`TEUs ${ymWords(ym)}`, 16), R(`TEUs ${ymWords(before.from)}`, 16), R('Less by', 16)],
    rows: drop.map((c) => [c.name, one(c.now), one(c.was), one(c.was - c.now)]),
  }

  /* 4. lines, lanes and agents, on what was booked in the month */
  const stat = (title: string, head: string, l: Stat[]): RTable => ({
    title, none: 'No booking in the month.', cols: [L(head, 31), R('Bookings', 10), R('TEUs', 8), R('Transit', 10), R('Roll-overs', 11), R('Final sell', 11), R('Buy', 9), R('Margin', 10)],
    rows: l.map((r) => [r.name.replace(/\s*→\s*/g, ' to '), n0(r.n), one(r.teu), or(r.transit, daysWord), n0(r.rolls), or(r.sell, n0), or(r.buy, n0), or(r.margin, n0)]), total: ['Total', n0(add(l, (r) => r.n)), one(add(l, (r) => r.teu)), '', n0(add(l, (r) => r.rolls)), '', '', ''],
  })
  const lines = stat('Lines', 'Line', linesOf(f.booked, x.report, x.rates.rows, x.rates.usd)), lanes = stat('Lanes', 'Lane', lanesOf(f.booked, x.report, x.rates.rows, x.rates.usd))
  lanes.notes = ['Sell, buy and margin in USD per TEU, on the bookings of the month with both rates, open ones too. The incentive is in the final sell and not in the margin.']
  const ag = agentsIn(d, x.agents, x.rates.rows, month), agents: RTable = {
    title: 'Agents', none: 'No booking with an agent in the month.', cols: [L('Agent', 34), R('Bookings', 11), R('TEUs', 9), R('Time to confirm', 16), R('Avg. buy (USD)', 15), R('Rebate (USD)', 15)],
    rows: ag.map((a) => [a.name, n0(a.n), one(a.teu), or(a.days, dayWords), or(a.buy, n0), n0(a.rebate)]), total: ['Total', n0(add(ag, (a) => a.n)), one(add(ag, (a) => a.teu)), '', '', n0(add(ag, (a) => a.rebate))],
  }

  /* 5. as on the day it was made */
  const aged = ageing(x.money.owed, x.money.today), sum = (p: 'a' | 'b' | 'c' | 'sum') => inr(add(aged, (r) => r[p])), { need, come } = funds.next30
  const owed: RTable = {
    title: `Outstanding ageing (₹), ${asOn}`, none: 'Nothing is Outstanding.', cols: [L('Customer', 34), R('Invoices', 9), R('0 to 30 days', 14), R('31 to 60 days', 14), R('Over 60 days', 14), R('Total', 15)],
    rows: aged.map((r) => [r.name || 'Customer not set', n0(r.n), inr(r.a), inr(r.b), inr(r.c), inr(r.sum)]), total: ['Total', n0(add(aged, (r) => r.n)), sum('a'), sum('b'), sum('c'), sum('sum')], notes: ['Counted from the date of the invoice. Approved proformas not paid yet are in it.'],
  }
  const weeks: RTable = {
    title: `Funds week by week (₹), ${asOn}`, none: 'Nothing is due.', cols: [L('Week, by ETA', 34), R('Payables', 16), R('Receivables', 16), R('Left or short', 17), R('Running total', 17)],
    rows: funds.weeks.filter((w) => w.need || w.come).map((w) => [w.key === '00' || w.key === 'zz' ? w.label : `Week of ${dayWord(w.key)}`, inr(w.need), inr(w.come), inr(w.come - w.need), inr(w.run)]),
    notes: ['The bank balance is not counted.', ...(funds.noBills ? ['No line or vendor bill is in the ERP, so the payables are not complete.'] : []), ...(funds.left ? [`Freight is not counted for ${funds.left} of ${many(funds.of, 'shipment')} with no sell or buy.`] : [])],
  }
  const total = add(aged, (r) => r.sum), late = add(aged, (r) => r.c), net = x.soa.net

  /* 6. alerts */
  const floor = x.settings.find((s) => s.key === 'margin_floor' && !s.scope), al = alertsOf(d, x.customers, floor ? Number(floor.value) : null, x.over.map((o) => ({ ...o, billed: Number(o.billed), payable: Number(o.payable), excess: Number(o.excess) })))
  const port = (b: { pol: string; pod: string; fpod: string }) => `${place(b.pol) || 'POL not set'} to ${place(b.fpod) || place(b.pod) || 'POD not set'}`
  const alerts: RTable[] = [
    { title: `Below the margin floor${floor ? ` of ${usd(Number(floor.value))} per TEU` : ''}`, none: floor ? 'No open booking is below the floor.' : 'No margin floor is set, so this is not checked.', cols: [L('Booking', 19), L('Customer', 29), L('Lane', 28), L('Line', 12), R('USD per TEU', 12)], rows: al.below.map(({ b, per }) => [b.ref, b.customer, port(b), lineName(b as never) || '—', n0(per)]) },
    { title: 'No booking in the last 30 days', none: 'Every customer of the last 12 months booked in the last 30 days.', cols: [L('Customer', 52), R('Last booking', 18), R('Days ago', 12), R('TEUs, last 90 days', 18)], rows: al.idle.map((i) => [i.name, dayWord(i.last), n0(i.days), one(i.teu90)]) },
    { title: 'Over the credit limit (₹)', none: x.customers.terms.some((t) => t.limit !== null) ? 'No customer is over the credit limit.' : 'No credit limit is set, so this is not checked.', cols: [L('Customer', 49), R('Outstanding', 17), R('Credit limit', 17), R('Over by', 17)], rows: al.credit.map((c) => [c.name, inr(c.owed), inr(c.limit ?? 0), inr(c.owed - (c.limit ?? 0))]) },
    { title: 'Line invoice above payable to line (USD)', none: 'No line billed more than what is payable to it.', cols: [L('Booking', 25), L('Line', 27), R('Billed', 16), R('Payable to line', 16), R('Above by', 16)], rows: al.over.map((o) => [o.ref, o.line ?? '—', n0(o.billed), n0(o.payable), n0(o.excess)]) },
  ]

  return {
    ym, month: name, made, by: k.by,
    cover: [{ label: 'Invoiced', value: short(f.invoiced), sub: many(f.invoices.length, 'document') }, { label: 'Receipts', value: short(f.received), sub: many(f.receipts.length, 'receipt') }, { label: 'TEUs', value: one(f.teuBooked), sub: many(f.booked.length, 'booking') },
      { label: 'Freight profit, closed', value: f.counted.length ? usd(f.usd) : 'None closed', sub: f.counted.length ? `${many(f.counted.length, 'booking')}, ${one(f.teu)} TEUs` : 'in the month' }],
    sections: [
      { title: 'Summary', inside: 'Summary against last month and last year', tables: [summary] },
      { title: 'Profit', inside: 'Profit: freight, local, ancillary, by customer, port and line', tables: [profit('customer', 'By customer', 'Customer'), profit('pol', 'By port of loading', 'POL'), profit('line', 'By line', 'Line')] },
      { title: 'Customers', inside: 'Customers: share, payment days, dropping volume', tables: [customers, dropping] },
      { title: 'Lines, lanes and agents', inside: 'Lines, lanes and agents', tables: [lines, lanes, agents] },
      { title: 'Outstanding and funds', inside: 'Outstanding ageing and funds for next month',
        cards: [{ label: 'Outstanding', value: short(total), sub: late ? `${short(late)} over 60 days` : 'none over 60 days' }, { label: 'Payables, next 30 days', value: funds.noBills ? 'Not known' : short(need), sub: 'bills, and freight and locals to come' }, { label: 'Receivables, next 30 days', value: short(come), sub: 'Outstanding, and still to invoice' },
          { label: 'Agent SOA net', value: usd(Math.abs(net)), sub: net > 0 ? 'owed to us' : net < 0 ? 'we owe' : 'nothing owed' }], tables: [owed, weeks] },
      { title: `Alerts still open, ${asOn}`, inside: 'Alerts still open', tables: alerts },
    ],
  }
}

/** A row with its unit in front of every amount: the unit goes to the name, so that Excel holds numbers. */
const bare = ([name, ...v]: string[]): string[] => { const u = v.some((x) => x.includes('₹')) ? '₹' : v.some((x) => x.includes('USD ')) ? 'USD' : ''; return u ? [`${name} (${u})`, ...v.map((x) => x.replace(/₹|USD /, ''))] : [name, ...v] }
/** The same report as plain tables one under the other, for Excel. */
export const reportTables = (r: MdReport): { title: string; headers: string[]; rows: string[][]; total?: string[] }[] => r.sections.flatMap((s, i) => [
  ...(s.cards ? [{ title: `${i + 1}. ${s.title}`, headers: ['Figure', 'Amount', ''], rows: s.cards.map((c) => [c.label, c.value, c.sub]) }] : []),
  ...s.tables.map((t) => ({ title: `${i + 1}. ${s.title}: ${t.title}`, headers: t.cols.map((c) => c.label), rows: t.rows.length ? t.rows.map(bare) : [[t.none]], total: t.total })),
])
