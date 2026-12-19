import { supabase } from '../supabaseClient'
import { amountInWords } from '../invoiceCalc'
import { fmtDate } from '../dates'
import { cinFromTerms, loadInvoiceSnapshot } from './invoiceSnapshot'
import type { RksReceipt } from './templates/RksReceiptDocument'

/**
 * The RKS Payment Receipt's own terms (Ameya 20 Dec 2026: "add terms and conditions, a few"; approved with the format, "Build it").
 * These are the receipt's terms only. The invoice terms are separate and are never changed here.
 */
export const RKS_RECEIPT_TERMS = [
  'This receipt is valid only once the payment is credited to our bank account. A cheque payment is subject to realisation.',
  'TDS shown on this receipt is accepted subject to the credit appearing in our Form 26AS. If it does not appear, that amount stays payable by the customer.',
  'This receipt covers only the Tax Invoice named above. It does not settle any other invoice or charge on the booking.',
  'Please check the details and tell us of any difference within 7 days of the receipt date.',
  'Subject to Mumbai jurisdiction.',
]

const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/**
 * Builds the Payment Receipt for one paid RKS Tax Invoice: the number and date from rks_make_receipt (the database gives the next
 * RKSR number the first time and the same one after), the customer and the invoice from the saved invoice (as on its PDF), and
 * every payment recorded through Paid that is not voided.
 */
export async function loadRksReceiptDoc(invoiceId: string): Promise<RksReceipt> {
  const { data: made, error } = await supabase.rpc('rks_make_receipt', { p_invoice: invoiceId })
  if (error) throw new ReceiptRefused(error.message)
  const m = made as { receipt_no: string; receipt_date: string }
  const [snap, { data: rs, error: re }] = await Promise.all([
    loadInvoiceSnapshot(invoiceId),
    supabase.from('invoice_receipts').select('received_on, amount, tds_amount, mode, reference, voided_at').eq('invoice_id', invoiceId).is('voided_at', null).order('received_on').order('created_at'),
  ])
  if (re) throw new Error(re.message)
  const payments = ((rs ?? []) as { received_on: string; amount: number | string; tds_amount: number | string; mode: string | null; reference: string | null }[])
    .map((r, i) => ({ n: i + 1, date: fmtDate(r.received_on), mode: r.mode ?? '', reference: r.reference ?? '', amount: Number(r.amount || 0), tds: Number(r.tds_amount || 0) }))
  const received = payments.reduce((a, p) => a + p.amount, 0)
  const tds = payments.reduce((a, p) => a + p.tds, 0)
  const cur = snap.currency
  const confirm = `We confirm receipt of ${cur} ${money(received)}${tds > 0 ? ` and TDS of ${cur} ${money(tds)}` : ''} against Tax Invoice ${snap.details.number} dated ${snap.details.date}.`
  return {
    title: 'PAYMENT RECEIPT', sub: 'Original for customer', watermark: null,
    company: { legalName: snap.company.legalName, addressLines: snap.company.addressLines, gstin: snap.company.gstin, pan: snap.company.pan, cin: snap.rks?.cin || cinFromTerms(snap.company.terms), logoUrl: snap.company.logoUrl },
    party: snap.billTo,
    receiptNo: m.receipt_no, receiptDate: fmtDate(m.receipt_date),
    invoiceNo: snap.details.number, invoiceDate: snap.details.date,
    booking: snap.details.booking, hbl: snap.rks?.hbl ?? '',
    currency: cur, invoiceTotal: snap.totals.grand,
    payments, words: amountInWords(received, cur), confirm,
    terms: RKS_RECEIPT_TERMS, footLeft: null,
    logoSize: /^rks/i.test(snap.company.legalName) ? null : [170, 25],
  }
}

/** The database refused the receipt (not paid, not a Tax Invoice, no access): its message is for the user. */
export class ReceiptRefused extends Error { constructor(msg: string) { super(msg); this.name = 'ReceiptRefused' } }
