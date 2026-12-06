/** E1.6 statement maths: from a customer's invoices to opening balance, rows and closing balance, one table per currency. Kept free of the database so a unit test can load it. */
export interface StReceipt { invoice_id: string; received_on: string; amount: number; tds_amount: number; reference: string | null }
export interface StInvoice { id?: string; doc_kind: string; invoice_no: string | null; erp_ref: string | null; invoice_date: string | null; created_at: string; currency: string; grand_total: number | null; paid_at: string | null; status: string | null }
export const AGE_LABELS = ['0-30 days', '31-60 days', '61-90 days', 'Over 90 days'] as const
export interface StTable { currency: string; opening: number; closing: number; /** closing balance by age of the oldest unpaid billing, four buckets (AGE_LABELS) */ ageing: number[]; rows: { date: string; doc: string; billed: number; received: number; balance: number }[] }

interface Ev { date: string; doc: string; billed: number; received: number; currency: string }
const dayOf = (s: string | null, fallback: string) => (s ?? fallback).slice(0, 10)

/** Tax Invoices bill, Credit Notes credit, each receipt (cash plus TDS, Phase 12a) is a payment line; an old invoice marked paid with no receipt adds one line on its paid date. Cancelled documents and proformas never count. */
export function buildStatement(invoices: StInvoice[], from: string, to: string, receipts: StReceipt[] = []): StTable[] {
  const evs: Ev[] = []
  for (const i of invoices) {
    if (i.status === 'Cancelled' || i.status === 'Void' || i.status === 'Draft') continue
    const amt = Number(i.grand_total ?? 0)
    const ref = i.erp_ref || i.invoice_no || 'Document'
    const d = dayOf(i.invoice_date, i.created_at)
    if (i.doc_kind === 'Tax Invoice') {
      evs.push({ date: d, doc: ref, billed: amt, received: 0, currency: i.currency })
      const mine = receipts.filter((r) => r.invoice_id === i.id)
      for (const r of mine) evs.push({ date: dayOf(r.received_on, d), doc: `Receipt for ${ref}${r.reference ? ` (${r.reference})` : ''}${Number(r.tds_amount) ? ' incl. TDS' : ''}`, billed: 0, received: Number(r.amount) + Number(r.tds_amount), currency: i.currency })
      if (mine.length === 0 && i.paid_at) evs.push({ date: dayOf(i.paid_at, d), doc: `Payment for ${ref}`, billed: 0, received: amt, currency: i.currency })
    } else if (i.doc_kind === 'Credit Note') evs.push({ date: d, doc: `Credit note ${ref}`, billed: 0, received: amt, currency: i.currency })
    else if (i.doc_kind === 'Debit Note') evs.push({ date: d, doc: `Debit note ${ref} (extra due)`, billed: amt, received: 0, currency: i.currency })
  }
  const out: StTable[] = []
  for (const cur of [...new Set(evs.map((e) => e.currency))].sort()) {
    const mine = evs.filter((e) => e.currency === cur).sort((a, b) => a.date.localeCompare(b.date))
    const opening = mine.filter((e) => e.date < from).reduce((a, e) => a + e.billed - e.received, 0)
    let bal = opening
    const rows = mine.filter((e) => e.date >= from && e.date <= to).map((e) => { bal += e.billed - e.received; return { date: e.date, doc: e.doc, billed: e.billed, received: e.received, balance: bal } })
    if (rows.length || opening !== 0) out.push({ currency: cur, opening, closing: bal, ageing: ageBuckets(mine.filter((e) => e.date <= to), to), rows })
  }
  return out
}

/** Ageing of what is still owed at `asOf`: receipts and credits settle the oldest billing first; what is left is aged by the billing date. Buckets add up to the closing balance when it is positive. */
function ageBuckets(evs: Ev[], asOf: string): number[] {
  const open: { date: string; left: number }[] = []
  let credit = 0
  for (const e of evs) {   // already sorted by date
    if (e.billed > 0) open.push({ date: e.date, left: e.billed })
    credit += e.received
  }
  for (const o of open) { const use = Math.min(o.left, credit); o.left -= use; credit -= use }
  const out = [0, 0, 0, 0]
  const t = Date.parse(asOf)
  for (const o of open) {
    if (o.left <= 0) continue
    const days = Math.floor((t - Date.parse(o.date)) / 86400000)
    out[days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3] += o.left
  }
  return out
}
