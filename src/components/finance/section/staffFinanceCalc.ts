/**
 * RKS staff Finance (SQL 1980, Ameya 19 Dec): the plain arithmetic behind the Overview, Receivables, Payables and the new reports,
 * kept apart from React so tests/finance/staff-calc.test.mjs can check it. Nothing here works out a sell rate, cost, GP or margin:
 * it only ages balances, groups documents by party or month, and counts. Sales and purchase TOTALS are Admin only (Ameya:
 * "sales and purchase total only for admin"), so `registerTotals` answers null for staff and the screens show counts instead.
 */

export interface ArDoc {
  src: 'erp' | 'zoho'; doc_id: string; number: string; doc_kind: string; party: string; doc_date: string | null; due_date: string | null; currency: string
  sub_total: number | null; tax_total: number | null; total: number; total_inr: number; received: number | null; tds: number | null
  balance: number; balance_inr: number; status: string; booking_ref: string | null; ff_shipment_id: string | null
  /** Fedrex: which CFS */
  cfs?: string | null
}
export interface ApDoc {
  /** erp: a vendor or port invoice entered here, not a Zoho bill (Kinetic, SQL 4027) */
  src?: 'erp' | 'zoho'
  doc_id: string; number: string; reference: string; vendor: string; doc_date: string | null; due_date: string | null; currency: string
  sub_total: number | null; tax_total: number | null; total: number; total_inr: number; balance: number; balance_inr: number
  status: string; booking_ref: string | null; ff_shipment_id: string | null
  /** Fedrex: which CFS, TDS we cut, what is paid */
  cfs?: string | null; tds?: number; paid?: number
}
export interface Receipt {
  id: string; received_on: string; invoice_no: string; party: string; invoice_date: string | null; currency: string; amount: number; tds: number
  mode: string; reference: string; booking_ref: string | null; ff_shipment_id: string | null; days_to_collect: number | null
  /** Fedrex: the row opens this invoice */
  invoice_id?: string
}

export const AGE_BUCKETS = ['Not due', '1-30 days', '31-60 days', '61-90 days', 'Over 90 days'] as const
export type AgeBucket = typeof AGE_BUCKETS[number]

const DAY = 86_400_000
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / DAY)

/** Days past due on `today` (0 or less = not due). A document with no due date falls due on its own date. */
export function daysLate(due: string | null, date: string | null, today: string): number {
  const d = due ?? date
  return d ? daysBetween(d, today) : 0
}
export function bucketOf(late: number): AgeBucket {
  return late <= 0 ? AGE_BUCKETS[0] : late <= 30 ? AGE_BUCKETS[1] : late <= 60 ? AGE_BUCKETS[2] : late <= 90 ? AGE_BUCKETS[3] : AGE_BUCKETS[4]
}

export interface Ageing { bucket: AgeBucket; count: number; inr: number }
/** Open balances by age (INR). */
export function ageing<T>(rows: T[], get: (r: T) => { due: string | null; date: string | null; inr: number }, today: string): Ageing[] {
  const out = AGE_BUCKETS.map((bucket) => ({ bucket, count: 0, inr: 0 }))
  for (const r of rows) {
    const g = get(r)
    const b = out[AGE_BUCKETS.indexOf(bucketOf(daysLate(g.due, g.date, today)))]
    b.count++
    b.inr = round2(b.inr + g.inr)
  }
  return out
}

export interface PartyBalance { party: string; count: number; inr: number; overdueInr: number; oldestLate: number; byBucket: number[]; nextDue: string | null }
/** One line per customer (debtors) or vendor (creditors): what is open, how much of it is overdue, and the oldest item's lateness. */
export function byParty<T>(rows: T[], get: (r: T) => { party: string; due: string | null; date: string | null; inr: number }, today: string): PartyBalance[] {
  const m = new Map<string, PartyBalance>()
  for (const r of rows) {
    const g = get(r)
    const key = g.party.trim() || '(no name)'
    const p = m.get(key) ?? { party: key, count: 0, inr: 0, overdueInr: 0, oldestLate: -Infinity, byBucket: AGE_BUCKETS.map(() => 0), nextDue: null }
    const late = daysLate(g.due, g.date, today)
    p.count++
    p.inr = round2(p.inr + g.inr)
    if (late > 0) p.overdueInr = round2(p.overdueInr + g.inr)
    p.oldestLate = Math.max(p.oldestLate, late)
    p.byBucket[AGE_BUCKETS.indexOf(bucketOf(late))] = round2(p.byBucket[AGE_BUCKETS.indexOf(bucketOf(late))] + g.inr)
    const due = g.due ?? g.date
    if (due && due >= today && (!p.nextDue || due < p.nextDue)) p.nextDue = due
    m.set(key, p)
  }
  return [...m.values()].map((p) => ({ ...p, oldestLate: Number.isFinite(p.oldestLate) ? p.oldestLate : 0 })).sort((a, b) => b.inr - a.inr || a.party.localeCompare(b.party))
}

/** Months (YYYY-MM) from `from` to `to`, both included. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []
  let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7))
  const ey = Number(to.slice(0, 4)), em = Number(to.slice(5, 7))
  while ((y < ey || (y === ey && m <= em)) && out.length < 120) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)
    m++; if (m > 12) { m = 1; y++ }
  }
  return out
}

export interface MonthCount { month: string; count: number; inr: number }
/** Documents (or receipts) per month. `inr` is filled in only when `withAmounts` (Admin, or money staff may see such as collections). */
export function perMonth<T>(rows: T[], get: (r: T) => { date: string | null; inr: number }, months: string[], withAmounts: boolean): MonthCount[] {
  const m = new Map(months.map((k) => [k, { month: k, count: 0, inr: 0 }]))
  for (const r of rows) {
    const g = get(r)
    const x = g.date ? m.get(g.date.slice(0, 7)) : undefined
    if (!x) continue
    x.count++
    if (withAmounts) x.inr = round2(x.inr + g.inr)
  }
  return [...m.values()]
}

/** A register's total in INR: Admin only. Staff get null, and the screens show the number of documents instead. */
export function registerTotals<T>(rows: T[], inr: (r: T) => number, admin: boolean): number | null {
  return admin ? round2(rows.reduce((s, r) => s + inr(r), 0)) : null
}

export interface DueWeek { label: string; from: string; to: string; count: number; inr: number }
/** What falls due to vendors: already overdue, then each of the next `weeks` weeks from today. */
export function dueByWeek<T>(rows: T[], get: (r: T) => { due: string | null; date: string | null; inr: number }, today: string, weeks = 8): DueWeek[] {
  const add = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)
  const out: DueWeek[] = [{ label: 'Overdue', from: '0000-01-01', to: add(today, -1), count: 0, inr: 0 }]
  for (let i = 0; i < weeks; i++) out.push({ label: i === 0 ? 'This week' : `Week ${i + 1}`, from: add(today, i * 7), to: add(today, i * 7 + 6), count: 0, inr: 0 })
  out.push({ label: 'Later', from: add(today, weeks * 7), to: '9999-12-31', count: 0, inr: 0 })
  for (const r of rows) {
    const g = get(r)
    const d = g.due ?? g.date ?? today
    const w = out.find((x) => d >= x.from && d <= x.to)
    if (w) { w.count++; w.inr = round2(w.inr + g.inr) }
  }
  return out
}

export interface CollectSpeed { party: string; receipts: number; avgDays: number; slowest: number; collectedInr: number }
/** How fast each customer pays: average and slowest days from invoice date to the money coming in. */
export function collectionSpeed(rows: Receipt[], toInr: (r: Receipt) => number): CollectSpeed[] {
  const m = new Map<string, { party: string; n: number; sum: number; slowest: number; inr: number }>()
  for (const r of rows) {
    if (r.days_to_collect == null) continue
    const p = m.get(r.party) ?? { party: r.party, n: 0, sum: 0, slowest: 0, inr: 0 }
    p.n++; p.sum += r.days_to_collect; p.slowest = Math.max(p.slowest, r.days_to_collect); p.inr = round2(p.inr + toInr(r))
    m.set(r.party, p)
  }
  return [...m.values()].map((p) => ({ party: p.party, receipts: p.n, avgDays: Math.round(p.sum / p.n), slowest: p.slowest, collectedInr: p.inr })).sort((a, b) => b.avgDays - a.avgDays)
}

/** Indian quarter label for a date: Q3 FY 2026-27 for December 2026. */
export function fyQuarter(ymd: string): string {
  const y = Number(ymd.slice(0, 4)), m = Number(ymd.slice(5, 7))
  const fy = m >= 4 ? y : y - 1
  const q = m >= 4 && m <= 6 ? 1 : m >= 7 && m <= 9 ? 2 : m >= 10 ? 3 : 4
  return `Q${q} FY ${fy}-${String((fy + 1) % 100).padStart(2, '0')}`
}

/** Zoho Books link for one document (opens in the user's own Zoho login). */
export const zohoDocUrl = (kind: 'invoice' | 'bill', id: string) => `https://books.zoho.in/app#/${kind === 'invoice' ? 'invoices' : 'bills'}/${encodeURIComponent(id)}`

export const round2 = (n: number) => Math.round(n * 100) / 100
export const inr = (n: number) => (Math.round(n) < 0 ? '-' : '') + '₹' + Math.abs(Math.round(n)).toLocaleString('en-IN')
/** ₹12.3L / ₹1.2Cr for headline tiles. */
export function inrShort(n: number): string {
  const a = Math.abs(n), s = n < 0 ? '−' : ''
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(a >= 1e8 ? 1 : 2)} Cr`
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(a >= 1e6 ? 1 : 2)} L`
  return s + '₹' + Math.round(a).toLocaleString('en-IN')
}

/** The RKS staff reports (StaffFinance.tsx draws them), each opened by an existing page box (so an Admin ticks one box per area, not one per report). */
export const STAFF_REPORTS: { key: string; label: string; what: string; stem: 'fin.sales_register' | 'fin.purchases' | 'fin.receivables' | 'fin.payables' | 'fin.rep.tds' }[] = [
  { key: 'sales-register', label: 'Sales register', what: 'Every invoice, debit and credit note (ERP and Zoho) in the period.', stem: 'fin.sales_register' },
  { key: 'sales-by-customer', label: 'Invoices by customer', what: 'Who was billed in the period, and what is still unpaid.', stem: 'fin.sales_register' },
  { key: 'sales-by-month', label: 'Invoices by month', what: 'How many documents each month (amounts for an Admin).', stem: 'fin.sales_register' },
  { key: 'purchase-register', label: 'Purchase register', what: 'Every Zoho bill in the period.', stem: 'fin.purchases' },
  { key: 'purchases-by-vendor', label: 'Bills by vendor', what: 'Which vendors billed in the period, and what is still unpaid.', stem: 'fin.purchases' },
  { key: 'receivables-ageing', label: 'Receivables ageing', what: 'What each customer owes, split by how late it is.', stem: 'fin.receivables' },
  { key: 'debtors', label: 'Debtors', what: 'Customer balances with the oldest item and the next due date.', stem: 'fin.receivables' },
  { key: 'payments-received', label: 'Payments received', what: 'Every payment recorded against an invoice, with TDS and UTR.', stem: 'fin.receivables' },
  { key: 'collection-speed', label: 'Collection speed', what: 'How many days each customer takes to pay, on average and at worst.', stem: 'fin.receivables' },
  { key: 'payables-ageing', label: 'Payables ageing', what: 'What we owe each vendor, split by how late it is.', stem: 'fin.payables' },
  { key: 'creditors', label: 'Creditors', what: 'Vendor balances with the oldest bill and the next due date.', stem: 'fin.payables' },
  { key: 'payments-due', label: 'Payments due calendar', what: 'Bills falling due week by week, and what is already overdue.', stem: 'fin.payables' },
  { key: 'tds-deducted', label: 'TDS deducted by customers', what: 'TDS customers cut from their payments, by customer and quarter.', stem: 'fin.rep.tds' },
]

/** Kinetic, RKS and Fedrex are the group's own companies, not customers (the same rule as SQL 3360, _rks_sister). */
export const isGroupCompany = (party: string | null | undefined): boolean => /^(kinetic|rks|fedrex)\b/i.test((party ?? '').trim())
/** F62: what customers owe by its parts: tax invoices, proformas, and older invoices that stand only in Zoho. */
export function arParts(rows: Pick<ArDoc, 'src' | 'doc_kind' | 'balance_inr'>[]): { key: 'tax' | 'proforma' | 'zoho'; n: number; inr: number }[] {
  const of = (r: Pick<ArDoc, 'src' | 'doc_kind'>) => (r.src === 'zoho' ? 'zoho' : r.doc_kind === 'Proforma' ? 'proforma' : 'tax')
  return (['tax', 'proforma', 'zoho'] as const).map((key) => { const l = rows.filter((r) => of(r) === key); return { key, n: l.length, inr: l.reduce((a, r) => a + r.balance_inr, 0) } }).filter((x) => x.n)
}
