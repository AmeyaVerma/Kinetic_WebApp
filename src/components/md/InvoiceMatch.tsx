import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { matchInvoices, type BuyDoc, type MatchRow, type SaleDoc } from '../../lib/invoiceMatch'
import { AdminOnly, Card } from '../ops/ui'
import { inr } from '../ops/format'
import type { DocToOpen } from './DocPdf'
import { MdNote, MdWait } from './MdRow'

/** Sales and purchase invoices of one booking beside one another (Siddharth, 30 Dec), on "Booking at a glance". The purchase side is what the reader found on each uploaded invoice. */
type Line = { line_no: number; particulars: string; qty: number; rate: number; currency: string; taxable_amount: number; non_taxable_amount: number; ex_rate: number }
interface Inv { id: string; erp_ref: string | null; invoice_no: string | null; proforma_no: string | null; doc_kind: string; status: string | null; currency: string | null; invoice_lines: Line[] }
interface Doc { id: string; same_as?: string | null; kind: string; file_name: string; vendor: string | null; vendor_invoice_no: string | null; read?: boolean; rate_notes?: string[] | null; buy_note?: string | null
  inv?: { currency: string | null; taxable: number | null; total: number | null; bl: string | null; boxes: string[] | null; charges: { name: string; cur: string; qty: number; rate: number }[] | null } | null }
const open = 'inline-flex min-h-9 items-center font-semibold text-link hover:underline max-md:min-h-10'

export function InvoiceMatch({ ff, booking, again = 0, noFreight, onOpen }: { ff?: string; booking?: string; again?: number; noFreight?: boolean; onOpen: (d: DocToOpen) => void }) {
  const [got, setGot] = useState<{ sales: SaleDoc[]; buys: BuyDoc[] } | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void (async () => {
      const q = supabase.from('invoices').select('id, erp_ref, invoice_no, proforma_no, doc_kind, status, currency, invoice_lines(line_no, particulars, qty, rate, currency, taxable_amount, non_taxable_amount, ex_rate)')
        .eq('type', 'AR').is('deleted_at', null).is('cancelled_at', null).in('doc_kind', ['Proforma', 'Tax Invoice'])
      const [s, p] = await Promise.all([ff ? q.eq('ff_shipment_id', ff) : q.eq('booking_id', booking!), supabase.rpc('purchase_docs_list', ff ? { p_ff: ff } : { p_booking: booking })])
      if (s.error || p.error) throw new Error('not read')
      const docs = (p.data as { docs?: Doc[] } | null)?.docs ?? []
      // is each invoice really this booking's: its BL and its containers against the booking's own
      const own = await Promise.all(docs.map((d) => (d.inv?.bl || d.inv?.boxes?.length ? Promise.resolve(supabase.rpc('purchase_invoice_check', { p_ff: ff ?? null, p_booking: booking ?? null, p_no: '', p_bl: d.inv.bl ?? '', p_boxes: d.inv.boxes ?? [], p_doc: d.id })).then(({ data }) => (data as string[] | null) ?? [], () => []) : [])))
      const sales = (s.data as unknown as Inv[]).filter((i) => !['Cancelled', 'Void'].includes(i.status ?? '')).map((i): SaleDoc => ({ id: i.id, no: i.erp_ref || i.invoice_no || i.proforma_no || 'No number yet', kind: i.doc_kind, draft: i.doc_kind === 'Proforma',
        lines: [...i.invoice_lines].sort((a, b) => a.line_no - b.line_no).map((l) => { const net = Number(l.taxable_amount) + Number(l.non_taxable_amount); return { name: l.particulars, qty: Number(l.qty), rate: Number(l.rate), currency: l.currency, inr: (i.currency ?? 'INR') === 'INR' ? net : net * Number(l.ex_rate || 1) } }) }))
      const buys = docs.map((d, n): BuyDoc => ({ id: d.id, no: d.vendor_invoice_no || d.file_name, vendor: d.vendor, kind: d.kind, copyOf: d.same_as ?? null, read: !!d.inv, currency: d.inv?.currency ?? 'INR', taxable: d.inv?.taxable == null ? null : Number(d.inv.taxable),
        charges: (d.inv?.charges ?? []).map((c) => ({ name: c.name, cur: c.cur || 'INR', qty: Number(c.qty) || 0, rate: Number(c.rate) || 0 })), notes: [...own[n], ...(d.buy_note ? [d.buy_note] : []), ...(d.rate_notes ?? [])] }))
      if (live) setGot({ sales, buys })
    })().catch(() => { if (live) setGot(null) })
    return () => { live = false }
  }, [ff, booking, again])
  const m = useMemo(() => (got ? matchInvoices(got.sales, got.buys, { noFreight }) : null), [got, noFreight])
  const diff = (s: number | null, b: number | null) => (s === null || b === null ? <span className="text-text-muted">—</span> : <span className={s - b < -1 ? 'font-semibold text-danger' : 'text-success'}>{s - b < 0 ? '−' : ''}{inr(Math.abs(s - b))}</span>)
  const cell = (v: number | null, sub: string, not: string, other?: string) => (v === null && !other ? <span className="text-text-muted">{not}</span> : <><span className="tabular-nums">{v === null ? other : inr(v)}</span>{sub && <span className="block text-[12px] tabular-nums text-text-muted">{sub}</span>}</>)
  const row = (r: MatchRow) => (
    <tr key={r.name} className="max-md:grid max-md:grid-cols-3 keep-grid max-md:gap-x-2 max-md:px-4 max-md:py-2 border-t border-border align-top">
      <td className="px-5 py-2 text-[13px] max-md:col-span-3 max-md:!p-0 max-md:pb-0.5">{r.name}</td>
      <td className="max-md:min-w-0 max-md:!p-0 max-md:!text-left px-3 py-2 text-right text-[13px]">{cell(r.sale, r.saleText, 'Not billed')}</td>
      <td className="max-md:min-w-0 max-md:!p-0 max-md:!text-left px-3 py-2 text-right text-[13px]">{cell(r.buy, r.buyText, 'Not on it', r.buyIn)}</td>
      <td className="max-md:min-w-0 max-md:!p-0 max-md:!text-left whitespace-nowrap px-5 py-2 text-right text-[13px] tabular-nums">{diff(r.sale, r.buy)}</td>
    </tr>)
  return (
    <Card title={<span className="inline-flex items-center gap-2">Sales and purchase invoices, cross-checked <AdminOnly /></span>}>
      {got === undefined ? <MdWait /> : got === null || !m ? <MdNote bad>The invoices could not be read just now. Reload to try again.</MdNote> : !got.sales.length && !got.buys.length ? <MdNote>No sales invoice and no purchase invoice on this booking yet.</MdNote> : (
        <div data-testid="invoice-match">
          <div className={`px-5 py-3 text-[13px] max-md:px-4 ${m.ok ? 'text-success' : ''}`} data-testid="match-checks">
            {m.ok ? <b className="font-semibold">Everything billed to us is billed to the customer. Nothing to check.</b> : <ul className="space-y-1.5">{m.checks.map((c) => <li key={c.text} className="flex !flex-nowrap gap-2"><span aria-hidden="true" className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${c.tone === 'bad' ? 'bg-danger' : 'bg-warning'}`} /><span className={c.tone === 'bad' ? 'font-semibold text-danger' : 'text-text'}>{c.text}</span></li>)}</ul>}
          </div>
          <div className="overflow-x-auto border-t border-border">
            <table className="w-full max-md:block max-md:[&_td]:!static max-md:[&_td]:!shadow-none max-md:[&_th]:!static max-md:[&_th]:!shadow-none max-md:[&_tbody]:block max-md:[&_thead]:block">
              <thead><tr className="max-md:grid max-md:grid-cols-3 keep-grid max-md:gap-x-2 max-md:px-4 max-md:py-2 text-[12px] text-text-muted"><th className="px-5 py-2 text-left font-medium max-md:col-span-3 max-md:!p-0">Before GST</th><th className="max-md:min-w-0 max-md:!p-0 max-md:!text-left px-3 py-2 text-right font-medium">Billed to customer</th><th className="max-md:min-w-0 max-md:!p-0 max-md:!text-left px-3 py-2 text-right font-medium">Billed to us</th><th className="max-md:min-w-0 max-md:!p-0 max-md:!text-left px-5 py-2 text-right font-medium">Difference</th></tr></thead>
              {m.groups.map((g) => (
                <tbody key={g.key} data-testid={`match-${g.key}`}>
                  <tr className="max-md:grid max-md:grid-cols-3 keep-grid max-md:gap-x-2 max-md:px-4 max-md:py-2 border-t border-border bg-surface-head text-[13px] font-semibold"><td className="px-5 py-2 max-md:col-span-3 max-md:!p-0">{g.key === 'freight' ? 'Freight' : 'Local charges'}</td><td className="max-md:min-w-0 max-md:!p-0 max-md:!text-left px-3 py-2 text-right tabular-nums">{g.sale === null ? '—' : inr(g.sale)}</td>
                    <td className="max-md:min-w-0 max-md:!p-0 max-md:!text-left px-3 py-2 text-right tabular-nums">{g.buy === null ? '—' : inr(g.buy)}{g.open && g.buy !== null && <span className="block text-[12px] font-normal text-text-muted">without what is not read</span>}</td><td className="max-md:min-w-0 max-md:!p-0 max-md:!text-left whitespace-nowrap px-5 py-2 text-right tabular-nums">{g.open ? <span className="text-text-muted">—</span> : diff(g.sale, g.buy)}</td></tr>
                  {g.rows.map(row)}
                </tbody>))}
            </table>
          </div>
          <div className="grid gap-x-6 border-t border-border px-5 py-2 text-[13px] max-md:px-4 md:grid-cols-2">
            {([['Sales', got.sales.map((s) => ({ d: { kind: 'sale', id: s.id, title: `${s.kind} ${s.no}` } as DocToOpen, sub: s.draft ? 'proforma' : 'tax invoice', no: s.no }))], ['Purchase', got.buys.map((b) => ({ d: { kind: 'buy', id: b.id, title: b.no, sub: b.vendor ?? undefined } as DocToOpen, sub: [b.vendor, b.kind === 'freight' ? 'freight' : b.kind === 'local' ? 'local' : b.kind].filter(Boolean).join(', '), no: b.no }))]] as const).map(([word, list]) => (
              <div key={word}><p className="pt-1 text-[12px] text-text-muted">{word} invoices, press one to open it</p>{list.length ? list.map((x) => <p key={x.d.id}><button type="button" className={`${open} max-w-full break-all text-left`} onClick={() => onOpen(x.d)}>{x.no}</button> <span className="text-text-muted">{x.sub}</span></p>) : <p className="py-2 text-text-muted">None yet</p>}</div>))}
          </div>
        </div>)}
    </Card>
  )
}
