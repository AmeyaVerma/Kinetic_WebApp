import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Card } from './ui'
import { fmtDate, inr } from '../../lib/cfs/core'
import { fxLines, paidDays } from '../../lib/cfs/fedrexDoc'
import { inWords } from '../../lib/cfs/charges'
import type { InvContV, InvFull, InvLineV } from '../../pages/cfs/CfsInvoicePrint'

const F = ({ l, v }: { l: string; v: ReactNode }) => <div className="min-w-0"><p className="text-[12px] text-mut">{l}</p><div className="mt-1 min-h-[38px] break-words rounded-btn border border-line bg-bg px-3 py-2 text-[13.5px] text-ink">{v || '—'}</div></div>
const Sum = ({ l, v, bold }: { l: string; v: number; bold?: boolean }) => <div className={`flex justify-between ${bold ? 'border-t border-line pt-1 font-semibold' : ''}`}><span>{l}</span><span>{inr(v)}</span></div>
const GST = { intra: 'CGST + SGST', inter: 'IGST', none: 'No GST' } as const

/** A saved invoice on the invoice screen, to read (RKS: a locked invoice keeps the same screen with its boxes closed). The PDF is behind its button. */
export function InvoiceSheet({ inv, jo, joId, lines, conts }: { inv: InvFull; jo: string | null; joId: string | null; lines: InvLineV[]; conts: InvContV[] }) {
  const x = inv as InvFull & { proforma_no?: string | null; rcm?: string | null; payment_mode?: string | null; irn?: string | null; remarks?: string | null; round_off?: number | null }
  const calc = fxLines(lines as unknown as Parameters<typeof fxLines>[0], inv.gst_mode as 'intra' | 'inter' | 'none')
  const ro = Number(x.round_off ?? 0)
  return (
    <div data-testid="fx-invoice-sheet">
      <Card title="Invoice">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <F l="Bill to" v={inv.customer_name} /><F l="GSTIN" v={inv.customer_gstin} /><F l="Place of supply" v={inv.place_of_supply} /><F l="GST" v={GST[inv.gst_mode as keyof typeof GST] ?? inv.gst_mode} />
          <F l="CFS" v={inv.partner_code} /><F l="Job order" v={joId && jo ? <Link className="text-acc hover:underline" to={`/cfs/job-orders/${joId}`}>{jo}</Link> : jo} /><F l="Proforma number" v={x.proforma_no} />
          {inv.status !== 'draft' && <F l="Tax invoice number" v={inv.invoice_no} />}
          <F l={inv.status === 'draft' ? 'Proforma date' : 'Invoice date'} v={fmtDate(inv.invoice_date)} /><F l="Storage upto" v={fmtDate(inv.delivery_date)} /><F l="Tax on RCM" v={x.rcm ?? 'No'} /><F l="Payment mode" v={x.payment_mode} />
          {x.irn && <F l="IRN" v={x.irn} />}{x.remarks && <F l="Remarks" v={x.remarks} />}
        </div>
      </Card>
      <Card className="mt-5" title="Charges (one line per service)" pad={false}>
        <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-[13.5px]"><thead><tr className="border-b border-line text-left text-[11.5px] uppercase text-mut"><th className="px-4 py-3">Service</th><th className="px-2">SAC</th><th className="px-2 text-right">Qty</th><th className="px-2 text-right">Rate</th><th className="px-2 text-right">GST</th><th className="px-4 text-right">Taxable</th><th className="px-4 text-right">Total</th></tr></thead>
          <tbody>{lines.map((l, i) => <tr key={i} className="border-b border-line"><td className="px-4 py-3 font-medium text-ink">{l.description}</td><td className="px-2">{l.sac}</td><td className="px-2 text-right">{Number(l.qty)}</td><td className="px-2 text-right">{inr(l.rate)}</td><td className="px-2 text-right">{calc[i]?.gstRate ?? 0}%</td><td className="px-4 text-right">{inr(calc[i]?.taxable ?? 0)}</td><td className="px-4 text-right">{inr(calc[i]?.amount ?? 0)}</td></tr>)}</tbody></table></div>
        <div className="space-y-1 p-4 text-[13.5px] sm:ml-auto sm:max-w-[340px]"><Sum l="Taxable value" v={inv.subtotal} />{inv.cgst > 0 && <Sum l="CGST" v={inv.cgst} />}{inv.sgst > 0 && <Sum l="SGST" v={inv.sgst} />}{inv.igst > 0 && <Sum l="IGST" v={inv.igst} />}{ro !== 0 && <Sum l="Round-off" v={ro} />}<Sum l="Total" v={inv.total} bold /><p className="pt-1 text-[12px] text-mut">{inWords(inv.total)}</p></div>
      </Card>
      {conts.length > 0 && <Card className="mt-5" title="Containers" pad={false}>
        <div className="overflow-x-auto"><table className="w-full min-w-[820px] text-[13px]"><thead><tr className="border-b border-line text-left text-[11.5px] uppercase text-mut"><th className="px-4 py-2">Container</th><th>Size</th><th>Cargo</th><th>Scan</th><th>Examine</th><th>Weight</th><th>Gate in</th><th>Storage upto</th><th>Free days</th><th>Paid days</th></tr></thead>
          <tbody>{conts.map((c) => <tr key={c.id || c.container_no} className="border-b border-line"><td className="px-4 py-2 font-mono">{c.container_no}</td><td>{c.size}</td><td>{c.cargo}</td><td>{c.scan_type}</td><td>{c.examine}</td><td>{c.weight}</td><td>{fmtDate(c.gate_in)}</td><td>{fmtDate(c.gate_in ? c.storage_to ?? inv.delivery_date : null)}</td><td>{c.free_days}</td><td>{paidDays(c as unknown as Parameters<typeof paidDays>[0])}</td></tr>)}</tbody></table></div>
      </Card>}
    </div>
  )
}
