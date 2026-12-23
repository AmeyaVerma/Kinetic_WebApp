/**
 * What customers owe, for Capt. Khurana's Invoicing (Siddharth, 22 Dec 2026). Pure counting, no database.
 * The rows are the ones Invoicing > Reports > Outstanding payments uses (rks_invoice_report, SQL 1610), so the totals are the same as there:
 * every issued Tax Invoice and every saved Proforma with money still to come, less receipts and TDS, credit and debit notes counted on
 * their invoice. The Tax Invoice part alone is the figure of Receipts and ageing. Money is added in whole paise, and currencies are never
 * added together.
 */
import { fromPaise, toPaise } from './receipts'

export interface OwedRow {
  invoice_id: string; invoice_ref: string | null; doc: string; invoice_date: string; due_date: string | null; party_id: string | null; party_name: string | null
  currency: string; total: number | string; balance: number | string; days_past_due: number | string; booking_ref: string | null
  /** SQL 3120: an NVOCC booking's own fields come with the invoice */ ff_shipment_id?: string | null; pol?: string | null; pod?: string | null; shipper?: string | null; container_nos?: string | null
}
export interface Owed { currency: string; amount: number }
export interface OwedInvoice { id: string; ref: string; doc: 'Proforma' | 'Tax Invoice'; booking: string | null; due: string | null; currency: string; total: number; balance: number; days: number }
export interface OwedCustomer { key: string; name: string; due: Owed[]; /** days of the oldest unpaid one, 0 when none is late */ oldest: number; invoices: OwedInvoice[] }
export interface OwedTotals { currency: string; due: number; overdue: number; tax: number; proforma: number }
export interface Outstanding { customers: OwedCustomer[]; totals: OwedTotals[]; count: number }

/** Rupees first, then the other currencies by name. */
const byCurrency = (a: string, b: string) => (a === b ? 0 : a === 'INR' ? -1 : b === 'INR' ? 1 : a.localeCompare(b))
const dueIn = (c: OwedCustomer, cur: string) => c.due.find((d) => d.currency === cur)?.amount ?? 0

export function outstandingByCustomer(rows: OwedRow[]): Outstanding {
  const cust = new Map<string, { name: string; paise: Map<string, number>; invoices: OwedInvoice[] }>()
  const tot = new Map<string, { due: number; overdue: number; tax: number; proforma: number }>()
  let count = 0
  for (const r of rows) {
    const p = toPaise(r.balance)
    if (p <= 0) continue
    count += 1
    const doc = r.doc === 'Tax Invoice' ? 'Tax Invoice' : 'Proforma'
    const days = Math.max(0, Number(r.days_past_due) || 0)
    const key = r.party_id ?? r.party_name ?? ''
    const c = cust.get(key) ?? { name: r.party_name?.trim() || 'No customer name', paise: new Map<string, number>(), invoices: [] as OwedInvoice[] }
    c.paise.set(r.currency, (c.paise.get(r.currency) ?? 0) + p)
    c.invoices.push({ id: r.invoice_id, ref: r.invoice_ref || doc, doc, booking: r.booking_ref, due: r.due_date ?? r.invoice_date, currency: r.currency, total: fromPaise(toPaise(r.total)), balance: fromPaise(p), days })
    cust.set(key, c)
    const t = tot.get(r.currency) ?? { due: 0, overdue: 0, tax: 0, proforma: 0 }
    t.due += p
    if (days > 0) t.overdue += p
    if (doc === 'Tax Invoice') t.tax += p; else t.proforma += p
    tot.set(r.currency, t)
  }
  const totals = [...tot].map(([currency, t]) => ({ currency, due: fromPaise(t.due), overdue: fromPaise(t.overdue), tax: fromPaise(t.tax), proforma: fromPaise(t.proforma) }))
    .sort((a, b) => byCurrency(a.currency, b.currency))
  const customers = [...cust].map(([key, c]): OwedCustomer => ({
    key, name: c.name,
    due: [...c.paise].map(([currency, p]) => ({ currency, amount: fromPaise(p) })).sort((a, b) => byCurrency(a.currency, b.currency)),
    oldest: Math.max(...c.invoices.map((i) => i.days)),
    // oldest first, as in the report
    invoices: c.invoices.sort((a, b) => b.days - a.days || (a.due ?? '').localeCompare(b.due ?? '') || a.ref.localeCompare(b.ref)),
  })).sort((a, b) => {
    // who owes most comes first: by rupees, then by each other currency
    for (const t of totals) { const d = dueIn(b, t.currency) - dueIn(a, t.currency); if (d) return d }
    return a.name.localeCompare(b.name)
  })
  return { customers, totals, count }
}

/** 3,09,938.00 in rupees, 309,938.00 in any other currency, as the invoice PDF prints it. */
export const owedAmount = (currency: string, n: number): string =>
  n.toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const daysLate = (d: number): string => `${d} day${d === 1 ? '' : 's'} overdue`
