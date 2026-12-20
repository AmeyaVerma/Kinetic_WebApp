import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useConfig, fmtDate, inr } from '../../lib/cfs/core'
import { inWords } from '../../lib/cfs/charges'
import { Button } from '../../components/ui/Button'
import { Note } from '../../components/cfs/ui'

interface Doc { receipt_no: string; receipt_date: string }
interface Inv { invoice_no: string; invoice_date: string; customer_name: string; customer_gstin: string | null; customer_address: string | null; total: number; partner_code: string; bl_no: string | null }
interface Rc { received_on: string; mode: string; reference: string | null; amount: number; tds_amount: number; voided_at: string | null }

/** Payment receipt (the RKS Make Receipt for Fedrex): one per invoice, only once it is paid in full; the number is kept if made again. */
export function CfsReceiptPrint() {
  const { id } = useParams(); const cfg = useConfig()
  const [s, setS] = useState<{ doc: Doc | null; inv: Inv | null; rc: Rc[]; err: string | null }>({ doc: null, inv: null, rc: [], err: null })
  useEffect(() => {
    void (async () => {
      const [d, i, r] = await Promise.all([
        supabase.from('cfs_receipt_docs').select('receipt_no, receipt_date').eq('invoice_id', id).maybeSingle(),
        supabase.from('cfs_invoices').select('invoice_no, invoice_date, customer_name, customer_gstin, customer_address, total, partner_code, bl_no').eq('id', id).maybeSingle(),
        supabase.from('cfs_receipts').select('received_on, mode, reference, amount, tds_amount, voided_at').eq('invoice_id', id).is('voided_at', null).order('received_on'),
      ])
      setS({ doc: d.data as Doc | null, inv: i.data as Inv | null, rc: (r.data as Rc[] | null) ?? [], err: d.error?.message ?? i.error?.message ?? null })
    })()
  }, [id])
  if (s.err) return <Note tone="red">{s.err}</Note>
  if (!s.inv) return <p className="text-sm text-mut">Loading…</p>
  if (!s.doc) return <Note tone="amber">No receipt yet. Make the receipt from the job order’s Invoicing tab once the invoice is paid in full.</Note>
  const got = s.rc.reduce((a, r) => a + r.amount, 0); const tds = s.rc.reduce((a, r) => a + r.tds_amount, 0)
  const cell = 'border border-black px-2 py-1.5'
  return (
    <div className="bg-white p-4 text-black">
      <div className="mb-4 flex justify-end gap-2 print:hidden"><Button onClick={() => window.print()}>Print or save as PDF</Button></div>
      <div className="keep-width mx-auto max-w-[820px] text-[12.5px]">
        <table className="w-full border-collapse"><tbody>
          <tr><td className={`${cell} text-center`}><b className="block text-[15px]">{cfg.map.legal_name || 'Fedrex Terminals'}</b>{cfg.map.gstin ? `GSTIN ${cfg.map.gstin}` : ''}</td></tr>
          <tr><td className={`${cell} text-center text-[15px] font-bold`}>Payment Receipt</td></tr>
        </tbody></table>
        <table className="w-full border-collapse"><tbody>
          <tr><td className={`${cell} w-[150px] font-semibold`}>Receipt No</td><td className={cell}>{s.doc.receipt_no}</td><td className={`${cell} font-semibold`}>Date</td><td className={cell}>{fmtDate(s.doc.receipt_date)}</td></tr>
          <tr><td className={`${cell} font-semibold`}>Received from</td><td className={cell} colSpan={3}>{s.inv.customer_name}{s.inv.customer_gstin ? `, GSTIN ${s.inv.customer_gstin}` : ''}<br />{s.inv.customer_address}</td></tr>
          <tr><td className={`${cell} font-semibold`}>Against invoice</td><td className={cell}>{s.inv.invoice_no} of {fmtDate(s.inv.invoice_date)}</td><td className={`${cell} font-semibold`}>Invoice total</td><td className={cell}>₹ {inr(s.inv.total)}</td></tr>
          {s.inv.bl_no && <tr><td className={`${cell} font-semibold`}>BL No</td><td className={cell} colSpan={3}>{s.inv.bl_no}</td></tr>}
        </tbody></table>
        <table className="mt-3 w-full border-collapse"><thead><tr>{['Date', 'Mode', 'UTR / cheque', 'Amount', 'TDS'].map((h) => <th key={h} className={`${cell} text-left`}>{h}</th>)}</tr></thead>
          <tbody>{s.rc.map((r, i) => <tr key={i}><td className={cell}>{fmtDate(r.received_on)}</td><td className={cell}>{r.mode}</td><td className={cell}>{r.reference}</td><td className={`${cell} text-right`}>{inr(r.amount)}</td><td className={`${cell} text-right`}>{inr(r.tds_amount)}</td></tr>)}
            <tr className="font-semibold"><td className={cell} colSpan={3}>Total received</td><td className={`${cell} text-right`}>{inr(got)}</td><td className={`${cell} text-right`}>{inr(tds)}</td></tr></tbody></table>
        <p className="mt-3">Received with thanks the sum of <b>{inWords(got)}</b>{tds ? `, with TDS of ₹ ${inr(tds)} deducted,` : ''} in full settlement of the invoice above.</p>
        <p className="mt-10 text-right">For {cfg.map.legal_name || 'Fedrex Terminals'}<br /><br />Authorised signatory</p>
        <p className="mt-6 text-[11px] text-[#555]">This is a computer-made receipt.</p>
      </div>
    </div>
  )
}
