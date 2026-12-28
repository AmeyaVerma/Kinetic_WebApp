import { useCallback, useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'
import { useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'

/**
 * E1.4 Costing sheet: sell lines and cost lines side by side, with gross profit. For people with the Reports tab only: the SERVER answers has_tab('reports'),
 * and the vendor buy amounts are not returned at all to anyone without it (migration 0179). Costs come from vendor bills (rejected bills do not count).
 * The sheet is reviewed once, at the last lifecycle step; the review is a row in costing_reviews (who, when, note).
 */
interface Sell { id: string; item_name: string; quantity: number; unit: string; currency: 'INR' | 'USD'; sell_rate: number }
interface Cost { id: string; bill_no: string; vendor: string; amount_inr: number; status: string }
interface Review { reviewed_by_name: string | null; reviewed_at: string; note: string | null }

const f = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 2 })

interface LineBill { id: string; vendor: string | null; vendor_invoice_no: string | null; file_name: string; kind: string | null; same_as?: string | null; inv?: { currency: string | null; taxable: number | null } | null }

export function CostingSheet({ shipmentDbId, lastStepDone }: { shipmentDbId?: string; lastStepDone: boolean }) {
  const role = useCurrentUser()?.role
  const access = useAccess()
  const [allowed, setAllowed] = useState<boolean | null>(null)
  const [sell, setSell] = useState<Sell[]>([])
  const [costs, setCosts] = useState<Cost[]>([])
  const [docs, setDocs] = useState<LineBill[]>([])
  const [review, setReview] = useState<Review | null>(null)
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    if (!shipmentDbId) return
    // 7 Dec (Phase 16): Admin and Finance (Accounts) see the costing review; the server already gives both the vendor bills (0179).
    if (!access.can('rb.costing.view')) { setAllowed(false); return }
    setAllowed(true)
    const [s, b, v, r, d] = await Promise.all([
      supabase.from('ff_rate_lines').select('id, item_name, quantity, unit, currency, sell_rate').eq('ff_shipment_id', shipmentDbId).order('created_at'),
      supabase.from('vendor_bills').select('id, bill_no, amount_inr, status, vendor_line_id, vendor_name').eq('ff_shipment_id', shipmentDbId).order('created_at'),
      supabase.from('ff_vendor_lines').select('id, vendor_name, role').eq('ff_shipment_id', shipmentDbId),
      supabase.from('costing_reviews').select('reviewed_by_name, reviewed_at, note').eq('ff_shipment_id', shipmentDbId).maybeSingle(),
      // kr/066: the line and vendor invoices uploaded on Invoicing; RKS keeps its costs there, not as vendor bills. Nobody reads the table itself: the
      // list function hands out what this person may open
      supabase.rpc('purchase_docs_list', { p_ff: shipmentDbId, p_booking: null, p_invoice: null, p_all: false }),
    ])
    setDocs(d.error ? [] : ((d.data as { docs?: LineBill[] } | null)?.docs ?? []).filter((x) => !x.same_as)) // a second copy of an invoice is never counted
    const vm = new Map(((v.data as { id: string; vendor_name: string | null; role: string }[]) ?? []).map((x) => [x.id, x.vendor_name || x.role]))
    setSell(((s.data as Sell[]) ?? []).map((x) => ({ ...x, quantity: Number(x.quantity), sell_rate: Number(x.sell_rate) })))
    setCosts(((b.data as { id: string; bill_no: string; amount_inr: number; status: string; vendor_line_id: string | null; vendor_name: string | null }[]) ?? []).map((x) => ({ id: x.id, bill_no: x.bill_no, vendor: (x.vendor_line_id ? vm.get(x.vendor_line_id) : null) ?? x.vendor_name ?? '—', amount_inr: Number(x.amount_inr), status: x.status })))
    setReview((r.data as Review | null) ?? null)
  }, [shipmentDbId, role])
  useEffect(() => { void load() }, [load])

  if (!shipmentDbId || allowed === null) return null
  if (!allowed) return <p className="text-sm text-muted">The costing review shows profit, so it is for Admin only.</p>
  const markReviewed = async () => {
    const { error } = await supabase.rpc('review_costing', { p_ff: shipmentDbId, p_note: note })
    setMsg(error ? error.message : 'Costing reviewed.')
    if (!error) { setNote(''); await load() }
  }
  return (
    <div className="space-y-4" data-testid="costing-sheet">
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="p-4">
          <p className="mb-2 text-sm font-semibold text-heading">Sell</p>
          <table className="w-full text-xs"><tbody>
            {sell.map((l) => <tr key={l.id} className="border-b border-line last:border-0"><td className="py-1.5">{l.item_name}</td><td className="text-right text-muted">{l.quantity} {l.unit}</td><td className="text-right font-mono amt-sell">{l.currency} {f(l.quantity * l.sell_rate)}</td></tr>)}
            {sell.length === 0 && <tr><td className="py-2 text-muted">No sell lines yet.</td></tr>}
          </tbody></table>
        </Card>
        <Card className="p-4">
          <p className="mb-2 text-sm font-semibold text-heading">Cost (line and vendor invoices, before GST)</p>
          <table className="w-full text-xs"><tbody>
            {costs.map((c) => <tr key={c.id} className="border-b border-line last:border-0"><td className="py-1.5">{c.vendor} <span className="text-muted">· {c.bill_no}</span></td><td className="text-muted">{c.status}</td><td className="text-right font-mono amt-buy">INR {f(c.status === 'Rejected' ? 0 : c.amount_inr)}</td></tr>)}
            {docs.map((d) => <tr key={d.id} className="border-b border-line last:border-0" data-testid="costing-line-bill"><td className="py-1.5">{d.vendor || 'Line or vendor'} <span className="break-all text-muted">· {d.vendor_invoice_no || d.file_name}</span></td><td className="text-muted">{d.kind === 'freight' ? 'Freight' : d.kind === 'local' ? 'Local' : 'Uploaded'}</td><td className="text-right font-mono amt-buy">{d.inv?.taxable == null ? <span className="font-sans text-muted">Amount not read yet</span> : `${d.inv.currency ?? 'INR'} ${f(Number(d.inv.taxable))}`}</td></tr>)}
            {costs.length + docs.length === 0 && <tr><td className="py-2 text-muted">No line or vendor invoice yet, so no cost.</td></tr>}
          </tbody></table>
        </Card>
      </div>
      {review ? (
        <p className="text-xs text-muted">Reviewed by {review.reviewed_by_name ?? '—'} on {fmtDateTime(review.reviewed_at)}{review.note ? ` · ${review.note}` : ''}.</p>
      ) : lastStepDone ? (
        <div className="flex flex-wrap items-center gap-2"><TextInput className="max-w-sm" placeholder="Review note (optional)" value={note} onChange={(e) => setNote(e.target.value)} /><Button size="sm" onClick={() => void markReviewed()}>Mark costing reviewed</Button></div>
      ) : <p className="text-xs text-muted">The costing is reviewed at the last lifecycle step. It opens for review once that step is ticked.</p>}
      {msg && <p className="text-xs text-heading">{msg}</p>}
    </div>
  )
}
