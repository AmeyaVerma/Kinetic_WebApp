/**
 * What is still owed, in one place, so Finance, reports, the job order, Home and the invoice screens can never show different figures.
 *  - a customer owes the invoice total, less approved credit notes, plus approved debit notes, less what was received (cash and TDS);
 *  - we owe a vendor the bill after TDS, less what was paid; a bill counts (as cost, input GST and money owed) once it is approved.
 * Pure maths, no database.
 */
export interface DueNote { invoice_id: string | null; bill_id?: string | null; kind: 'credit' | 'debit'; status: string; amount?: number | null; gst?: number | null; total?: number | null }
export interface DueInvoice { id: string; status: string; total: number; paid_amount: number }
export interface DueBill { status?: string | null; total: number; paid_amount: number; net_payable?: number | null }

const r2 = (n: number) => Math.round(n * 100) / 100
export const noteTotal = (n: DueNote) => Number(n.total && n.total > 0 ? n.total : Number(n.amount ?? 0) + Number(n.gst ?? 0))

/** approved notes per invoice: credit counts plus, debit counts minus */
export function creditByInvoice(notes: DueNote[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const n of notes) if (n.invoice_id && n.status === 'approved') m.set(n.invoice_id, r2((m.get(n.invoice_id) ?? 0) + (n.kind === 'credit' ? 1 : -1) * noteTotal(n)))
  return m
}
/** what the customer has to pay in all, after notes */
export const billedNet = (i: DueInvoice, credits: Map<string, number>) => r2(Number(i.total) - (credits.get(i.id) ?? 0))
/** still to receive; also right for a proforma (draft). Never below zero. */
export const toReceive = (i: DueInvoice, credits: Map<string, number>) => (i.status === 'cancelled' ? 0 : Math.max(0, r2(billedNet(i, credits) - Number(i.paid_amount))))
/** money owed on an issued tax invoice (what the outstanding lists count) */
export const invoiceDue = (i: DueInvoice, credits: Map<string, number>) => (i.status === 'issued' ? toReceive(i, credits) : 0)
/** customer paid more than the invoice after its notes: to refund or adjust */
export const overpaid = (i: DueInvoice, credits: Map<string, number>) => (i.status === 'issued' ? Math.max(0, r2(Number(i.paid_amount) - billedNet(i, credits))) : 0)

export const billCounts = (b: Pick<DueBill, 'status'>) => (b.status ?? 'approved') === 'approved'
/** entered and not turned down: it is a bill we have, approved or not */
export const billStands = (b: Pick<DueBill, 'status'>) => b.status !== 'rejected'
export const billNet = (b: DueBill) => Number(b.net_payable != null && b.net_payable > 0 ? b.net_payable : b.total)
export const billDue = (b: DueBill) => (billCounts(b) ? Math.max(0, r2(billNet(b) - Number(b.paid_amount))) : 0)
/** what is left of a bill that may still wait for approval (its own page and the list show it; no total does) */
export const billLeft = (b: DueBill) => (billStands(b) ? Math.max(0, r2(billNet(b) - Number(b.paid_amount))) : 0)

/** Fedrex works to the rupee: less than this is paid */
export const SMALL = 0.5

/** the TDS cut worked out from the part before GST */
export const tdsOf = (taxable: number, pct: number) => Math.round((taxable * pct) / 100)
export const ageBucket = (days: number) => (days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3)
