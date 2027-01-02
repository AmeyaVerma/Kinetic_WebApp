import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import type { BuyDoc, SaleDoc } from '../../lib/invoiceMatch'

/** Every sales and purchase invoice of one booking, as the MD's booking page shows them. The purchase side is what the reader found on each uploaded invoice. */
type Line = { line_no: number; particulars: string; qty: number; rate: number; currency: string; taxable_amount: number; non_taxable_amount: number; ex_rate: number }
interface Inv { id: string; erp_ref: string | null; invoice_no: string | null; proforma_no: string | null; doc_kind: string; bill_type: string | null; party_name: string | null; invoice_date: string | null; grand_total: number | null; status: string | null; currency: string | null; invoice_lines: Line[] }
interface Doc { id: string; same_as?: string | null; kind: string; file_name: string; vendor: string | null; vendor_invoice_no: string | null; read?: boolean; rate_notes?: string[] | null; buy_note?: string | null; zoho?: { party?: string; currency?: string; total?: number } | null
  inv?: { date: string | null; currency: string | null; taxable: number | null; total: number | null; bl: string | null; boxes: string[] | null; charges: { name: string; cur: string; qty: number; rate: number }[] | null } | null }
export interface SaleRow extends SaleDoc { party: string | null; date: string | null; total: number | null; currency: string; type: string | null }
export interface BuyRow extends BuyDoc { date: string | null; total: number | null; totalIn: string }
export interface BookingInvoices { sales: SaleRow[]; buys: BuyRow[] }
const n = (v: number | null | undefined) => (v === null || v === undefined ? null : Number(v))

export function useBookingInvoices({ ff, booking, again = 0 }: { ff?: string; booking?: string; again?: number }): BookingInvoices | null | undefined {
  const [got, setGot] = useState<BookingInvoices | null | undefined>(undefined)
  useEffect(() => {
    if (!ff && !booking) return
    let live = true
    void (async () => {
      const q = supabase.from('invoices').select('id, erp_ref, invoice_no, proforma_no, doc_kind, bill_type, party_name, invoice_date, grand_total, status, currency, invoice_lines(line_no, particulars, qty, rate, currency, taxable_amount, non_taxable_amount, ex_rate)')
        .eq('type', 'AR').is('deleted_at', null).is('cancelled_at', null).in('doc_kind', ['Proforma', 'Tax Invoice', 'Debit Note', 'Credit Note']).order('invoice_date')
      const [s, p] = await Promise.all([ff ? q.eq('ff_shipment_id', ff) : q.eq('booking_id', booking!), supabase.rpc('purchase_docs_list', ff ? { p_ff: ff } : { p_booking: booking })])
      if (s.error || p.error) throw new Error('not read')
      const docs = (p.data as { docs?: Doc[] } | null)?.docs ?? []
      // is each invoice really this booking's: its BL and its containers against the booking's own
      const own = await Promise.all(docs.map((d) => (d.inv?.bl || d.inv?.boxes?.length ? Promise.resolve(supabase.rpc('purchase_invoice_check', { p_ff: ff ?? null, p_booking: booking ?? null, p_no: '', p_bl: d.inv.bl ?? '', p_boxes: d.inv.boxes ?? [], p_doc: d.id })).then(({ data }) => (data as string[] | null) ?? [], () => []) : [])))
      const sales = (s.data as unknown as Inv[]).filter((i) => !['Cancelled', 'Void'].includes(i.status ?? '')).map((i): SaleRow => ({ id: i.id, no: i.erp_ref || i.invoice_no || i.proforma_no || 'No number yet', kind: i.doc_kind, draft: i.doc_kind === 'Proforma',
        party: i.party_name, date: i.invoice_date, total: n(i.grand_total), currency: i.currency ?? 'INR', type: i.bill_type,
        lines: [...i.invoice_lines].sort((a, b) => a.line_no - b.line_no).map((l) => { const net = Number(l.taxable_amount) + Number(l.non_taxable_amount); return { name: l.particulars, qty: Number(l.qty), rate: Number(l.rate), currency: l.currency, inr: (i.currency ?? 'INR') === 'INR' ? net : net * Number(l.ex_rate || 1) } }) }))
      const buys = docs.map((d, k): BuyRow => ({ id: d.id, no: d.vendor_invoice_no || d.file_name, vendor: d.vendor, kind: d.kind, copyOf: d.same_as ?? null, read: !!d.inv, currency: d.inv?.currency ?? 'INR', taxable: n(d.inv?.taxable),
        date: d.inv?.date ?? null, total: n(d.inv?.total ?? d.zoho?.total), totalIn: (d.inv?.total != null ? d.inv.currency : d.zoho?.currency) ?? 'INR',
        charges: (d.inv?.charges ?? []).map((c) => ({ name: c.name, cur: c.cur || 'INR', qty: Number(c.qty) || 0, rate: Number(c.rate) || 0 })), notes: [...own[k], ...(d.buy_note ? [d.buy_note] : []), ...(d.rate_notes ?? [])] })).reverse()
      if (live) setGot({ sales, buys })
    })().catch(() => { if (live) setGot(null) })
    return () => { live = false }
  }, [ff, booking, again])
  return got
}
