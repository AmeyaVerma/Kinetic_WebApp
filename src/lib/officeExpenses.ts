import type { SheetSpec } from './dsrDownload'

/**
 * Office expenses (SQL 3580): the company's own monthly bills, the TDS on them and the yearly renewals. Pure rules, so the page, the Excel sheet and
 * the tests give the same answers. The database works the amounts out again when a bill is saved (office_bill_save), by the same rule.
 */
export interface OfficeBill {
  /** null: a monthly bill that came back by itself and has nothing typed yet */ id: string | null; item_id: string | null; monthly: boolean; name: string; month: string
  bill_date?: string | null; due_date?: string | null; paid_on?: string | null; base?: number | null; gst_pct?: number | null; gst_amt?: number | null; gst_claimable?: boolean; tds_pct?: number | null; tds_amt?: number | null
  amount?: number | null; cost?: number; note?: string | null; file_path?: string | null; file_name?: string | null; tds_deposited_on?: string | null; tds_ref?: string | null; updated_at?: string
}
export interface OldRenewal { id: string; last_renewed: string | null; renew_by: string; amount: number | null; file_path: string | null; file_name: string | null }
export interface OfficeRenewal {
  id: string; name: string; last_renewed: string | null; renew_by: string; amount: number | null; gst_pct: number | null; gst_claimable: boolean; note: string | null; file_path: string | null; file_name: string | null
  days: number; before: OldRenewal[]; updated_at: string
}
export interface OfficeTds { month: string; due: string; inr: number; bills: string[] }
export interface OfficeRemoved { kind: 'bill' | 'skip' | 'renewal' | 'item'; id: string; name: string; amount?: number | null; reason: string | null; at: string; by?: string | null; last_month?: string }
export interface OfficeMonth {
  today: string; month: string; can_use: boolean; months: string[]; bills: OfficeBill[]; renewals: OfficeRenewal[]; tds: OfficeTds[]
  tds_done: { month: string; on: string; ref: string | null; inr: number }[]; removed: OfficeRemoved[]
}

export type OfficeTone = 'ok' | 'am' | 'rd' | 'gy'
const day = (iso: string) => Date.parse(iso.slice(0, 10) + 'T00:00:00Z') / 86_400_000
export const daysTo = (iso: string, today: string) => Math.round(day(iso) - day(today))
export const dmy = (iso: string | null | undefined) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '')
const pl = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** Dates that cannot be right together. A note beside the bill, never a refusal. */
export function dateDoubt(b: Pick<OfficeBill, 'bill_date' | 'due_date' | 'paid_on'>, today: string): string {
  if (b.bill_date && b.due_date && b.due_date < b.bill_date) return 'Due before the bill date'
  if (b.bill_date && b.paid_on && b.paid_on < b.bill_date) return 'Paid before the bill date'
  if (b.paid_on && b.paid_on > today) return 'Payment date is ahead of today'
  return ''
}
export function billStatus(b: OfficeBill, today: string): { word: string; tone: OfficeTone; note?: string } {
  if (!b.id) return { word: 'Not typed yet', tone: 'gy' }
  const doubt = dateDoubt(b, today)
  if (doubt) return { word: 'Check dates', tone: 'am', note: doubt }
  if (b.paid_on) return { word: 'Paid', tone: 'ok' }
  if (!b.due_date) return { word: 'Not paid', tone: 'gy' }
  const n = daysTo(b.due_date, today)
  return n < 0 ? { word: `Late ${pl(-n, 'day')}`, tone: 'rd' } : n === 0 ? { word: 'Due today', tone: 'rd' } : { word: `Due in ${pl(n, 'day')}`, tone: n <= 3 ? 'am' : 'gy' }
}
export function renewalStatus(r: { renew_by: string }, today: string): { word: string; tone: OfficeTone } {
  const n = daysTo(r.renew_by, today)
  if (n < 0) return { word: `Late ${pl(-n, 'day')}`, tone: 'rd' }
  if (n === 0) return { word: 'Renew today', tone: 'rd' }
  if (n <= 45) return { word: `${pl(n, 'day')} left`, tone: n <= 10 ? 'rd' : n <= 30 ? 'am' : 'gy' }
  return { word: `${pl(Math.round(n / 30.4), 'month')} left`, tone: 'gy' }
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
/** "80,250", "₹ 86,670.00" → the number; null when empty; NaN when it is not a number. */
export function readAmount(v: string): number | null {
  const t = v.replace(/[₹,\s]/g, '')
  return t === '' ? null : /^\d*\.?\d*$/.test(t) && t !== '.' ? Number(t) : NaN
}
/** Amount before GST, GST and TDS → what is paid. TDS is on the amount before GST. With only the paid amount and the rates, the amount before GST is worked back. */
export function workOut(p: { base: number | null; gst: number | null; tds: number | null; amount: number | null }): { base: number | null; gst: number; tds: number; pay: number | null } {
  const g = (p.gst || 0) / 100, t = (p.tds || 0) / 100
  const base = p.base ?? (p.amount !== null && (g || t) ? r2(p.amount / (1 + g - t)) : null)
  if (base === null) return { base: null, gst: 0, tds: 0, pay: p.amount }
  const gst = r2(base * g), tds = r2(base * t)
  return { base, gst, tds, pay: r2(base + gst - tds) }
}

export interface OfficeTotals { typed: OfficeBill[]; waiting: number; amount: number; tds: number; unpaid: OfficeBill[]; toPay: number; tdsHead: string }
export function totalsOf(bills: OfficeBill[]): OfficeTotals {
  const typed = bills.filter((b) => b.id), unpaid = typed.filter((b) => !b.paid_on), sum = (l: OfficeBill[], k: 'amount' | 'tds_amt') => r2(l.reduce((a, b) => a + Number(b[k] ?? 0), 0))
  const rates = [...new Set(typed.filter((b) => Number(b.tds_amt) > 0).map((b) => Number(b.tds_pct)))]
  return { typed, waiting: bills.length - typed.length, amount: sum(typed, 'amount'), tds: sum(typed, 'tds_amt'), unpaid, toPay: sum(unpaid, 'amount'), tdsHead: rates.length === 1 ? `TDS ${rates[0]}%` : 'TDS' }
}
/** ₹1,03,192.42 · ₹0: paise only when there are some */
export const inrFull = (v: number) => `${v < 0 ? '-' : ''}₹${Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: Math.round(v * 100) % 100 ? 2 : 0, maximumFractionDigits: 2 })}`
export const inr2 = (v: number) => v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const monthWord = (ym: string, year = true) => new Intl.DateTimeFormat('en-GB', { month: 'long', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(new Date(`${ym.slice(0, 7)}-01T00:00:00Z`))
const addMonths = (ym: string, n: number) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7)

/** The month tabs: from the first month typed (at least the last three) to this one. */
export function monthTabs(months: string[], today: string): string[] {
  const now = today.slice(0, 7), first = [addMonths(now, -2), ...months.map((m) => m.slice(0, 7))].sort()[0], out: string[] = []
  for (let m = first; m <= now && out.length < 240; m = addMonths(m, 1)) out.push(m)
  return out
}

export interface OfficeTile { label: string; value: string; note: string; bad?: boolean; go: 'bills' | 'tds' | 'renewals' }
/** The four figures at the top. */
export function tilesOf(d: OfficeMonth): OfficeTile[] {
  const t = totalsOf(d.bills), m = monthWord(d.month, false), next = d.renewals[0], tds = d.tds[0], dues = t.unpaid.map((b) => b.due_date).filter((x): x is string => !!x).sort()[0], more = d.tds.length - 1
  const wait = t.waiting ? `, ${t.waiting} not typed yet` : ''
  return [
    { label: `${m} bills`, value: inrFull(t.amount), note: !t.typed.length ? (t.waiting ? `${pl(t.waiting, 'bill')} not typed yet` : 'No bill typed') : `${pl(t.typed.length, 'bill')}${t.unpaid.length ? `, ${t.unpaid.length} not paid` : t.waiting ? '' : t.typed.length === 1 ? ', paid' : ', all paid'}${wait}`, go: 'bills' },
    { label: 'Still to pay', value: inrFull(t.toPay), note: !t.unpaid.length ? (t.waiting ? 'Nothing typed is open' : 'Nothing due this month') : dues ? `${dues < d.today ? 'Late since' : 'Next due'} ${dmy(dues)}` : pl(t.unpaid.length, 'bill'), bad: !!dues && dues < d.today, go: 'bills' },
    { label: 'TDS to deposit', value: inrFull(tds?.inr ?? 0), note: tds ? `${tds.due < d.today ? 'Late, was due' : 'By'} ${dmy(tds.due)}${more > 0 ? `, and ${pl(more, 'later month')}` : ''}` : 'Nothing waiting', bad: !!tds && tds.due < d.today, go: 'tds' },
    { label: 'Next renewal', value: next ? (next.days < 0 ? `Late ${pl(-next.days, 'day')}` : next.days === 0 ? 'Today' : next.days <= 45 ? pl(next.days, 'day') : pl(Math.round(next.days / 30.4), 'month')) : 'None', note: next ? next.name : 'No renewal typed', bad: !!next && next.days < 0, go: 'renewals' },
  ]
}

const sheetDay = (iso: string | null | undefined) => (iso ? `${iso.slice(8, 10)}-${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(iso.slice(5, 7)) - 1]}-${iso.slice(0, 4)}` : '')
/** The owner's own sheet: Customer name, Bill generate, Due date, Payment date, Amt, TDS, Grand total; the renewals under it. Amt is the bill with GST, Grand total what is paid after TDS. */
export function officeSheet(d: OfficeMonth, brand: Pick<SheetSpec, 'company' | 'footer' | 'logoUrl'>): SheetSpec {
  const t = totalsOf(d.bills), rows: string[][] = [], kinds: NonNullable<SheetSpec['rowKinds']> = [], n = (v: number | null | undefined) => (v === null || v === undefined ? '' : v.toFixed(2))
  const add = (k: 'row' | 'band' | 'total', ...c: string[]) => { rows.push([...c, '', '', '', '', '', '', ''].slice(0, 7)); kinds.push(k) }
  const full = (b: OfficeBill) => Number(b.amount ?? 0) + Number(b.tds_amt ?? 0)
  for (const b of d.bills) add('row', b.name, sheetDay(b.bill_date), sheetDay(b.due_date), sheetDay(b.paid_on), b.id ? n(full(b)) : '', Number(b.tds_amt) ? n(Number(b.tds_amt)) : '', b.id ? n(Number(b.amount)) : '')
  add('total', 'Total', '', '', '', n(r2(t.typed.reduce((a, b) => a + full(b), 0))), n(t.tds), n(t.amount))
  if (d.renewals.length) {
    add('band', 'Yearly renewals'); add('total', 'Renewal', 'Last renewed', 'Renew by', '', '', '', 'Amount')
    for (const r of d.renewals) add('row', r.name, sheetDay(r.last_renewed), sheetDay(r.renew_by), '', '', '', r.amount === null ? '' : n(Number(r.amount)))
  }
  return { title: `Office expenses ${monthWord(d.month)}`, ...brand, heading: [`Office expenses, ${monthWord(d.month)}`, `As on ${dmy(d.today)}`], noGroups: true, numbers: true, rowKinds: kinds, rows,
    cols: ['Customer name', 'Bill generate', 'Due date', 'Payment date', 'Amt', t.tdsHead, 'Grand total'].map((label) => ({ label, group: 'Office expenses' })) }
}

const FIELD: Record<string, string> = {
  name: 'Name', bill_date: 'Bill date', due_date: 'Due date', paid_on: 'Payment date', base: 'Amount before GST', gst_pct: 'GST %', gst_amt: 'GST', gst_claimable: 'GST claimed back', tds_pct: 'TDS %', tds_amt: 'TDS', amount: 'Amount paid', note: 'Note', file_name: 'Bill file',
  tds_deposited_on: 'TDS deposited on', tds_ref: 'Challan number', last_renewed: 'Last renewed', renew_by: 'Renew by',
}
/** One change in plain words: "Amount paid: 80 to 90". */
export function historyLines(action: string, ch: { f: string; was: string | null; now: string | null }[]): { title: string; lines: string[] } {
  const at = (f: string) => ch.find((c) => c.f === f), show = (f: string, v: string | null) => (v === null || v === '' ? 'empty' : /_(date|on|by)$|^paid_on$|^last_renewed$/.test(f) ? dmy(v) : f === 'gst_claimable' ? (v === 'true' ? 'yes' : 'no') : v)
  const gone = at('removed_at'), title = action === 'INSERT' ? 'Added' : gone ? (gone.now ? 'Removed' : 'Brought back') : at('renewed_at')?.now ? 'Renewed, kept as the old record' : 'Changed'
  const lines = ch.filter((c) => FIELD[c.f] && !(action === 'INSERT' && c.f === 'gst_claimable')).map((c) => (action === 'INSERT' ? `${FIELD[c.f]}: ${show(c.f, c.now)}` : `${FIELD[c.f]}: ${show(c.f, c.was)} to ${show(c.f, c.now)}`))
  const why = at('removed_reason')?.now
  return { title, lines: why ? [`Reason: ${why}`, ...lines] : lines }
}
