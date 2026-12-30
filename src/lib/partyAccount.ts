/**
 * kr/066: what one customer owes on tax invoices and notes, worked out once for the customer page (Overview, Bookings and statement) and Finance > Statements,
 * the way the ledger does it: invoices and debit notes, less credit notes, less every payment with its TDS and rounding. Below zero is money in credit.
 * Proformas are not billed yet and are never in here; what is asked by proforma stands on its own line.
 */
export interface AccountDoc {
  kind: string | null; currency: string; total: number | string | null; status: string | null; paid_at?: string | null; paid?: number | string | null
  /** payments with TDS and rounding (SQL 4032); undefined on an older database, null when there is no payment */
  settled?: number | string | null
  tds?: number | string | null
  /** false: an invoice of the old ERP. At Kinetic those count as paid. */
  made_here?: boolean | null
  /** where both are read, an invoice taken back in full by its credit notes is not counted as unpaid */
  id?: string; against_invoice_id?: string | null
}
const n = (v: unknown) => Number(v ?? 0)
const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
export const isBilled = (d: AccountDoc): boolean => d.kind !== 'Proforma' && !['Draft', 'Cancelled', 'Void'].includes(d.status ?? '')
export const isCredit = (d: AccountDoc): boolean => d.kind === 'Credit Note'

/** What has come in on a document. Marked paid with no payment entered here counts as paid in full. */
export function settledOn(d: AccountDoc, oldPaid = false): number {
  if (isCredit(d)) return 0
  if (d.paid_at || d.status === 'Paid' || (oldPaid && d.made_here === false)) return Math.max(n(d.settled), n(d.paid) + n(d.tds), d.settled == null && d.paid == null ? n(d.total) : 0, d.status === 'Paid' ? n(d.total) : 0)
  return n(d.settled)
}
export const leftOn = (d: AccountDoc, oldPaid = false): number => r2(n(d.total) - settledOn(d, oldPaid))

export interface AccountSum { currency: string; billed: number; credit: number; settled: number; left: number; unpaid: number }
/** One line per currency, rupees first. `left` is billed less credit notes less payments: below zero the customer is in credit. */
export function partyAccount(docs: AccountDoc[], oldPaid = false): AccountSum[] {
  const m = new Map<string, AccountSum>(), credited = new Map<string, number>()
  for (const d of docs) if (isBilled(d) && isCredit(d) && d.against_invoice_id) credited.set(d.against_invoice_id, (credited.get(d.against_invoice_id) ?? 0) + n(d.total))
  for (const d of docs) {
    if (!isBilled(d)) continue
    const c = m.get(d.currency) ?? { currency: d.currency, billed: 0, credit: 0, settled: 0, left: 0, unpaid: 0 }
    if (isCredit(d)) c.credit += n(d.total)
    else { c.billed += n(d.total); c.settled += settledOn(d, oldPaid); if (leftOn(d, oldPaid) - (d.id ? credited.get(d.id) ?? 0 : 0) > 0.005) c.unpaid += 1 }
    m.set(d.currency, c)
  }
  return [...m.values()].map((c) => ({ ...c, billed: r2(c.billed), credit: r2(c.credit), settled: r2(c.settled), left: r2(c.billed - c.credit - c.settled) }))
    .sort((a, b) => (a.currency === 'INR' ? -1 : b.currency === 'INR' ? 1 : a.currency.localeCompare(b.currency)))
}

/** The word beside a document on the customer's statement. */
export function docWord(d: AccountDoc, oldPaid = false): string {
  if (d.status === 'Cancelled' || d.status === 'Void') return d.status
  if (d.kind === 'Proforma') return 'Proforma (not billed)'
  if (d.status === 'Draft') return 'Draft'
  if (isCredit(d)) return 'Taken off the balance'
  const got = settledOn(d, oldPaid)
  return leftOn(d, oldPaid) <= 0.005 ? 'Paid' : got > 0.005 ? 'Part paid' : 'Unpaid'
}
