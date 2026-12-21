import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { PageHeader } from '../../components/ui/PageHeader'
import { Card, Note } from '../../components/cfs/ui'
import { FxPdfButtons, fedrexPdf, useFedrexCompany } from '../../components/cfs/FxPdf'
import { fedrexReceiptDoc, type FxInvoice } from '../../lib/cfs/fedrexDoc'

interface Doc { receipt_no: string; receipt_date: string }
interface Rc { received_on: string; mode: string; reference: string | null; amount: number; tds_amount: number; voided_at: string | null }

/** Payment receipt (the RKS Make Receipt for Fedrex, 21 Dec in the RKS receipt design): one per invoice, only once it is paid in full; the number is kept if made again. */
export function CfsReceiptPrint() {
  const { id } = useParams()
  const fx = useFedrexCompany()
  const [s, setS] = useState<{ doc: Doc | null; inv: (FxInvoice & { job_order_id: string | null }) | null; jo: string | null; rc: Rc[]; err: string | null; done: boolean }>({ doc: null, inv: null, jo: null, rc: [], err: null, done: false })
  useEffect(() => {
    void (async () => {
      const [d, i, r] = await Promise.all([
        supabase.from('cfs_receipt_docs').select('receipt_no, receipt_date').eq('invoice_id', id).maybeSingle(),
        supabase.from('cfs_invoices').select('*').eq('id', id).maybeSingle(),
        supabase.from('cfs_receipts').select('received_on, mode, reference, amount, tds_amount, voided_at').eq('invoice_id', id).is('voided_at', null).order('received_on'),
      ])
      const inv = i.data as (FxInvoice & { job_order_id: string | null }) | null
      const jo = inv?.job_order_id ? ((await supabase.from('cfs_job_orders').select('jo_no').eq('id', inv.job_order_id).maybeSingle()).data as { jo_no: string } | null)?.jo_no ?? null : null
      setS({ doc: d.data as Doc | null, inv, jo, rc: (r.data as Rc[] | null) ?? [], err: d.error?.message ?? i.error?.message ?? null, done: true })
    })()
  }, [id])
  const receipt = useMemo(() => (s.doc && s.inv ? fedrexReceiptDoc(s.doc.receipt_no, s.doc.receipt_date, { ...s.inv, jo_no: s.jo }, s.rc, fx.co) : null), [s, fx.co])
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!receipt) return
    let made: string | null = null; let live = true
    void fedrexPdf({ receipt }).then((b) => { if (live) { made = URL.createObjectURL(b); setUrl(made) } })
    return () => { live = false; if (made) URL.revokeObjectURL(made) }
  }, [receipt])
  if (s.err) return <Note tone="red">{s.err}</Note>
  if (!s.done || !s.inv) return <p className="text-sm text-mut">Loading…</p>
  if (!s.doc) return <Note tone="amber">No receipt yet. Make the receipt from the job order’s Invoicing tab once the invoice is paid in full.</Note>
  return (
    <>
      <div className="mb-1 text-[13px] text-mut"><Link to={`/cfs/invoices/${id}`} className="hover:underline">Invoice {s.inv.invoice_no}</Link> / Receipt</div>
      <PageHeader title={`Payment receipt ${s.doc.receipt_no}`} subtitle={s.inv.customer_name} actions={receipt ? <FxPdfButtons make={() => ({ receipt })} name={s.doc.receipt_no} label="Receipt" /> : undefined} />
      <Card pad={false}><div className="p-3">{url ? <iframe title="Receipt" src={`${url}#toolbar=0&navpanes=0&view=FitH`} className="keep-width w-full rounded-[10px] border border-line bg-white" style={{ height: 1000 }} /> : <p className="p-4 text-[13px] text-mut">Making the receipt…</p>}</div></Card>
    </>
  )
}
