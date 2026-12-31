import type { SheetSpec } from './dsrDownload'

/**
 * The four profit cards (siddharth, 30 Dec 2026; SQL 4070): ocean freight = sell less buy; gross = sales less purchase; net = gross less every indirect
 * expense; after tax = net less tax. Only what is complete is counted, and what is not is said: no figure here is ever a guess.
 */
export type ProfitKey = 'ocean' | 'gross' | 'net' | 'pat'
export type Period = 'month' | 'last' | 'fy' | 'lastfy'
export interface PBooking { id: string; ref: string; nv: boolean; customer: string; lane: string; n: number; m: string; sell: number | null; buy: number | null; terms: string | null; billed: boolean; sales: number; bills: number; freight: number; gross: number | null; complete: boolean; missing: string[] }
export interface PLoose { name: string; m: string; sales: number; bills: number; gross: number; complete: boolean; missing: string[] }
export interface PExpense { m: string; name: string; inr: number; k: 'office' | 'renewal' | 'salary' | 'both' }
export interface ProfitData {
  /** Fedrex (SQL 3923): bookings are job orders, sell and buy the billed charges and the CFS's bills, freight is other billing */
  fx?: boolean
  from: string; to: string; today: string; usd: number | null; fy: number; bookings: PBooking[]; loose: PLoose[]; expenses: PExpense[]
  no_office: string[]; no_salary: string[]; one_paid: string[]; zoho_loose: { n: number; inr: number }; tax: { rate: number; by: string | null; at: string } | null
}

const pad = (n: number) => String(n).padStart(2, '0')
export const PERIODS: { key: Period; label: string }[] = [{ key: 'month', label: 'This month' }, { key: 'last', label: 'Last month' }, { key: 'fy', label: 'This year' }, { key: 'lastfy', label: 'Last year' }]
/** First and last month of a period; a year is April to March. */
export function periodOf(p: Period, today: string): { from: string; to: string } {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7))
  if (p === 'month') return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-01` }
  if (p === 'last') { const d = m === 1 ? `${y - 1}-12-01` : `${y}-${pad(m - 1)}-01`; return { from: d, to: d } }
  const s = (m >= 4 ? y : y - 1) - (p === 'lastfy' ? 1 : 0)
  return { from: `${s}-04-01`, to: `${s + 1}-03-01` }
}
export const fyWord = (fy: number) => `${fy}-${pad((fy + 1) % 100)}`
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const ymShort = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
/** "Apr to Aug, Oct 2026": months in a row said as one stretch. */
export function monthsWord(l: string[]): string {
  const idx = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)), runs: string[][] = []
  for (const ym of [...l].sort()) { const last = runs[runs.length - 1]; if (last && idx(ym) === idx(last[last.length - 1]) + 1) last.push(ym); else runs.push([ym]) }
  return runs.map((r) => (r.length === 1 ? ymShort(r[0]) : `${r[0].slice(0, 4) === r[r.length - 1].slice(0, 4) ? ymShort(r[0]).slice(0, 3) : ymShort(r[0])} to ${ymShort(r[r.length - 1])}`)).join(', ')
}
export const rupees = (v: number) => { const r = Math.round(v); return `${r < 0 ? '-' : ''}₹${Math.abs(r).toLocaleString('en-IN')}` }

const sum = <T,>(l: T[], f: (x: T) => number) => l.reduce((a, x) => a + f(x), 0)
export interface ProfitFigures {
  ocean: { rows: PBooking[]; open: PBooking[]; sell: number; buy: number; profit: number | null }
  gross: { rows: PBooking[]; loose: PLoose[]; open: PBooking[]; looseOpen: PLoose[]; none: PBooking[]; sales: number; purchase: number; profit: number | null }
  net: { expenses: number; months: { m: string; rows: PExpense[]; inr: number }[]; typed: boolean; gaps: string[]; profit: number | null }
  pat: { rate: number | null; tax: number | null; profit: number | null }
  of: number
}
/** What a booking cost: the lines' and vendors' invoices, and on a Prepaid one the ocean freight we owe for it. */
export const purchaseOf = (b: Pick<PBooking, 'bills' | 'freight'>) => b.bills + b.freight

export function figuresOf(d: ProfitData): ProfitFigures {
  const both = d.bookings.filter((b) => b.sell !== null && b.buy !== null), rows = d.bookings.filter((b) => b.complete), loose = d.loose.filter((x) => x.complete)
  const sales = sum(rows, (b) => b.sales) + sum(loose, (x) => x.sales), purchase = sum(rows, purchaseOf) + sum(loose, (x) => x.bills)
  const gross = rows.length || loose.length ? sum(rows, (b) => b.gross ?? 0) + sum(loose, (x) => x.gross) : null
  const expenses = sum(d.expenses, (e) => e.inr), typed = d.expenses.length > 0
  const net = gross === null || !typed ? null : gross - expenses
  const rate = d.tax?.rate ?? null, tax = net === null || rate === null ? null : Math.max(0, net) * rate / 100
  const months = [...new Set(d.expenses.map((e) => e.m))].sort().reverse().map((m) => { const r = d.expenses.filter((e) => e.m === m); return { m, rows: r, inr: sum(r, (e) => e.inr) } })
  return {
    of: d.bookings.length,
    ocean: { rows: both, open: d.bookings.filter((b) => b.sell === null || b.buy === null), sell: sum(both, (b) => b.sell!), buy: sum(both, (b) => b.buy!), profit: both.length ? sum(both, (b) => b.sell! - b.buy!) : null },
    gross: { rows, loose, open: d.bookings.filter((b) => b.billed && !b.complete), looseOpen: d.loose.filter((x) => !x.complete), none: d.bookings.filter((b) => !b.billed), sales, purchase, profit: gross },
    net: { expenses, months, typed, gaps: gapWords(d), profit: net },
    pat: { rate, tax, profit: net === null || tax === null ? null : net - tax },
  }
}
/** What is not typed in yet, so nobody reads the net profit as the last word. */
function gapWords(d: ProfitData): string[] {
  const out: string[] = [], one = new Set(d.one_paid), sal = d.no_salary.filter((m) => !one.has(m))
  if (d.no_office.length) out.push(`No office expense is typed for ${monthsWord(d.no_office)}.`)
  if (sal.length) out.push(`No staff salary is entered for ${monthsWord(sal)}.`)
  if (d.one_paid.length) out.push(`${monthsWord(d.one_paid)}: one person was paid, so that salary is not shown or counted until an office expense is typed for the month.`)
  return out
}

export const CARD: Record<ProfitKey, { name: string; rule: string }> = {
  ocean: { name: 'Ocean freight profit', rule: 'Sell less buy, ocean freight only' },
  gross: { name: 'Gross profit', rule: 'Sales invoices less purchase invoices' },
  net: { name: 'Net profit', rule: 'Gross profit less every indirect expense' },
  pat: { name: 'Profit after tax', rule: 'Net profit less income tax' },
}
const FX_CARD: typeof CARD = {
  ocean: { name: 'CFS charges profit', rule: 'Charges billed less the CFS bills' },
  gross: { name: 'Gross profit', rule: 'Charges billed less CFS bills and other billing' },
  net: CARD.net, pat: CARD.pat,
}
export const cardOf = (k: ProfitKey, fx = false) => (fx ? FX_CARD : CARD)[k]
/** The figure of a card and the line under it. `value` null = not known yet, and `sub` says why. */
export function cardLine(k: ProfitKey, f: ProfitFigures, fx = false): { value: number | null; blank: string; sub: string } {
  const w = fx ? 'job order' : 'booking'
  const s = (n: number) => (n === 1 ? '' : 's')
  if (k === 'ocean') return { value: f.ocean.profit, blank: fx ? 'Not known yet' : 'No rates yet', sub: f.of ? `${f.ocean.rows.length} of ${f.of} ${w}${s(f.of)} ${fx ? 'finished' : 'with sell and buy'}` : `No ${w} in this period` }
  if (k === 'gross') return { value: f.gross.profit, blank: 'Not known yet', sub: f.of ? `${f.gross.rows.length} of ${f.of} ${w}${s(f.of)} with every invoice in` : `No ${w} in this period` }
  if (k === 'net') return { value: f.net.profit, blank: 'Not known yet', sub: !f.net.typed ? fx ? 'No office expense is entered' : 'No expense or salary is entered' : f.gross.profit === null ? 'Waits for the gross profit' : `After ${rupees(f.net.expenses)} of expenses${f.net.gaps.length ? ', not complete' : ''}` }
  return { value: f.pat.profit, blank: 'Not known yet', sub: f.pat.rate === null ? 'Tax rate is not set' : f.net.profit === null ? 'Waits for the net profit' : `Tax at ${f.pat.rate}%: ${rupees(f.pat.tax ?? 0)}` }
}

/** One line of a calculation. kind: a part, a part taken off, or a result. */
export interface Step { label: string; value: number | null; kind: 'part' | 'less' | 'total'; note?: string }
export function stepsOf(k: ProfitKey, f: ProfitFigures, fx = false): Step[] {
  const sales: Step[] = [{ label: 'Sales', value: f.gross.profit === null ? null : f.gross.sales, kind: 'part' }, { label: 'Purchase', value: f.gross.profit === null ? null : f.gross.purchase, kind: 'less' }, { label: 'Gross profit', value: f.gross.profit, kind: 'total' }]
  if (k === 'ocean') return [{ label: fx ? 'Charges billed' : 'Sell', value: f.ocean.profit === null ? null : f.ocean.sell, kind: 'part' }, { label: fx ? 'CFS bills' : 'Buy', value: f.ocean.profit === null ? null : f.ocean.buy, kind: 'less' }, { label: cardOf('ocean', fx).name, value: f.ocean.profit, kind: 'total' }]
  if (k === 'gross') return sales
  const net: Step[] = [{ label: 'Indirect expenses', value: f.net.typed ? f.net.expenses : null, kind: 'less', note: f.net.typed ? undefined : 'none entered' }, { label: 'Net profit', value: f.net.profit, kind: 'total' }]
  if (k === 'net') return [{ label: 'Gross profit', value: f.gross.profit, kind: 'part' }, ...net]
  return [...sales, ...net, { label: f.pat.rate === null ? 'Income tax' : `Income tax, ${f.pat.rate}% of the net profit`, value: f.pat.tax, kind: 'less', note: f.pat.rate === null ? 'rate not set' : f.net.profit !== null && f.net.profit <= 0 ? 'no tax on a loss' : undefined }, { label: CARD.pat.name, value: f.pat.profit, kind: 'total' }]
}

const cell = (v: number | null) => (v === null ? '' : String(Math.round(v)))
/** The Excel and PDF of an open card: the same rows as on the screen, the calculation at the foot. */
export function sheetOf(k: ProfitKey, d: ProfitData, f: ProfitFigures, period: string): Pick<SheetSpec, 'title' | 'subtitle' | 'cols' | 'rows' | 'rowKinds' | 'noGroups'> {
  const rows: string[][] = [], kinds: ('row' | 'band' | 'total')[] = []
  const put = (kind: 'row' | 'band' | 'total', r: string[], w: number) => { rows.push([...r, ...Array(Math.max(0, w - r.length)).fill('')]); kinds.push(kind) }
  let heads: string[]
  const fx = !!d.fx, BK = fx ? 'Job order' : 'Booking', LANE = fx ? 'CFS and BL' : 'POL and POD'
  const about = [`Period: ${period}`, cardOf(k, fx).rule]
  if (k === 'ocean') {
    heads = [BK, 'Month', 'Customer', LANE, 'Containers', fx ? 'Billed (INR)' : 'Sell (INR)', fx ? 'CFS bills (INR)' : 'Buy (INR)', 'Profit (INR)']
    for (const b of f.ocean.rows) put('row', [b.ref, ymShort(b.m), b.customer, b.lane, String(b.n), cell(b.sell), cell(b.buy), cell(b.sell! - b.buy!)], heads.length)
    put('total', ['Total', '', '', '', String(sum(f.ocean.rows, (b) => b.n)), cell(f.ocean.sell), cell(f.ocean.buy), cell(f.ocean.profit)], heads.length)
    if (f.ocean.open.length) { put('band', [fx ? 'Not counted: not finished' : 'Not counted: sell or buy is missing'], heads.length); for (const b of f.ocean.open) put('row', [b.ref, ymShort(b.m), b.customer, b.lane, String(b.n), cell(b.sell), cell(b.buy), ''], heads.length) }
  } else if (k === 'gross') {
    heads = [BK, 'Month', 'Customer', LANE, 'Sales (INR)', 'Purchase (INR)', 'Gross profit (INR)', 'Missing']
    for (const b of f.gross.rows) put('row', [b.ref, ymShort(b.m), b.customer, b.lane, cell(b.sales), cell(purchaseOf(b)), cell(b.gross), ''], heads.length)
    for (const x of f.gross.loose) put('row', [x.name, ymShort(x.m), '', '', cell(x.sales), cell(x.bills), cell(x.gross), ''], heads.length)
    put('total', ['Total', '', '', '', cell(f.gross.sales), cell(f.gross.purchase), cell(f.gross.profit), ''], heads.length)
    if (f.gross.open.length) { put('band', ['Not counted: an invoice is missing'], heads.length); for (const b of f.gross.open) put('row', [b.ref, ymShort(b.m), b.customer, b.lane, cell(b.sales), cell(purchaseOf(b)), '', b.missing.join(', ')], heads.length) }
  } else {
    heads = ['Line', 'Month', 'Amount (INR)']
    if (k === 'net') for (const m of f.net.months) for (const e of m.rows) put('row', [e.name, ymShort(m.m), cell(e.inr)], heads.length)
    put('band', ['Calculation'], heads.length)
    for (const s of stepsOf(k, f, fx)) put(s.kind === 'total' ? 'total' : 'row', [s.kind === 'less' ? `Less: ${s.label}` : s.label, '', s.value === null ? s.note ?? 'Not known yet' : cell(s.kind === 'less' ? -s.value : s.value)], heads.length)
    about.push(...f.net.gaps)
  }
  if (k !== 'net' && d.usd) about.push(`USD at ₹${d.usd}`)
  return { title: cardOf(k, fx).name, subtitle: about, cols: heads.map((label) => ({ label, group: '' })), rows, rowKinds: kinds, noGroups: true }
}
