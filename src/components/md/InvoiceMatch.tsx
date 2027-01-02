import { useMemo } from 'react'
import { matchInvoices, type MatchRow } from '../../lib/invoiceMatch'
import { AdminOnly, Card } from '../ops/ui'
import { inr } from '../ops/format'
import type { BookingInvoices } from './useBookingInvoices'
import { MdNote, MdWait } from './MdRow'

/** Sales and purchase invoices of one booking beside one another (Siddharth, 30 Dec), on "Booking at a glance". The purchase side is what the reader found on each uploaded invoice. */
/** Notes are no part of it: what the customer is billed stands on the proforma or the tax invoice. */
export function InvoiceMatch({ got, noFreight }: { got: BookingInvoices | null | undefined; noFreight?: boolean }) {
  const m = useMemo(() => (got ? matchInvoices(got.sales.filter((s) => s.kind === 'Proforma' || s.kind === 'Tax Invoice'), got.buys, { noFreight }) : null), [got, noFreight])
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
    <Card title={<span className="inline-flex items-center gap-2">All invoices cross-checked <AdminOnly /></span>}>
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
        </div>)}
    </Card>
  )
}
