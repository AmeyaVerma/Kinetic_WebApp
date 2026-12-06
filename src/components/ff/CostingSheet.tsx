import { useCallback, useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'
import { costingMath } from '../../lib/costing'

/**
 * E1.4 Costing sheet: sell lines and cost lines side by side, with gross profit. For people with the Reports tab only: the SERVER answers has_tab('reports'),
 * and the vendor buy amounts are not returned at all to anyone without it (migration 0179). Costs come from vendor bills (rejected bills do not count).
 * The sheet is reviewed once, at the last lifecycle step; the review is a row in costing_reviews (who, when, note).
 */
interface Sell { id: string; item_name: string; quantity: number; unit: string; currency: 'INR' | 'USD'; sell_rate: number }
interface Cost { id: string; bill_no: string; vendor: string; amount_inr: number; status: string }
interface Review { reviewed_by_name: string | null; reviewed_at: string; note: string | null }

const f = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 2 })

export function CostingSheet({ shipmentDbId, lastStepDone }: { shipmentDbId?: string; lastStepDone: boolean }) {
  const [allowed, setAllowed] = useState<boolean | null>(null)
  const [sell, setSell] = useState<Sell[]>([])
  const [costs, setCosts] = useState<Cost[]>([])
  const [review, setReview] = useState<Review | null>(null)
  const [fx, setFx] = useState('84')
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    if (!shipmentDbId) return
    const ok = await supabase.rpc('has_tab', { p_tab: 'reports' })
    if (ok.data !== true) { setAllowed(false); return }
    setAllowed(true)
    const [s, b, v, r] = await Promise.all([
      supabase.from('ff_rate_lines').select('id, item_name, quantity, unit, currency, sell_rate').eq('ff_shipment_id', shipmentDbId).order('created_at'),
      supabase.from('vendor_bills').select('id, bill_no, amount_inr, status, vendor_line_id, vendor_name').eq('ff_shipment_id', shipmentDbId).order('created_at'),
      supabase.from('ff_vendor_lines').select('id, vendor_name, role').eq('ff_shipment_id', shipmentDbId),
      supabase.from('costing_reviews').select('reviewed_by_name, reviewed_at, note').eq('ff_shipment_id', shipmentDbId).maybeSingle(),
    ])
    const vm = new Map(((v.data as { id: string; vendor_name: string | null; role: string }[]) ?? []).map((x) => [x.id, x.vendor_name || x.role]))
    setSell(((s.data as Sell[]) ?? []).map((x) => ({ ...x, quantity: Number(x.quantity), sell_rate: Number(x.sell_rate) })))
    setCosts(((b.data as { id: string; bill_no: string; amount_inr: number; status: string; vendor_line_id: string | null; vendor_name: string | null }[]) ?? []).map((x) => ({ id: x.id, bill_no: x.bill_no, vendor: (x.vendor_line_id ? vm.get(x.vendor_line_id) : null) ?? x.vendor_name ?? '—', amount_inr: Number(x.amount_inr), status: x.status })))
    setReview((r.data as Review | null) ?? null)
  }, [shipmentDbId])
  useEffect(() => { void load() }, [load])

  if (!shipmentDbId || allowed === null) return null
  if (!allowed) return <p className="text-sm text-muted">The costing sheet is for people with the Reports tab.</p>
  const m = costingMath(sell, costs, Number(fx) || 84)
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
            {sell.map((l) => <tr key={l.id} className="border-b border-line last:border-0"><td className="py-1.5">{l.item_name}</td><td className="text-right text-muted">{l.quantity} {l.unit}</td><td className="text-right font-mono">{l.currency} {f(l.quantity * l.sell_rate)}</td></tr>)}
            {sell.length === 0 && <tr><td className="py-2 text-muted">No sell lines yet.</td></tr>}
          </tbody></table>
        </Card>
        <Card className="p-4">
          <p className="mb-2 text-sm font-semibold text-heading">Cost (from vendor bills)</p>
          <table className="w-full text-xs"><tbody>
            {costs.map((c) => <tr key={c.id} className="border-b border-line last:border-0"><td className="py-1.5">{c.vendor} <span className="text-muted">· {c.bill_no}</span></td><td className="text-muted">{c.status}</td><td className="text-right font-mono">INR {f(c.status === 'Rejected' ? 0 : c.amount_inr)}</td></tr>)}
            {costs.length === 0 && <tr><td className="py-2 text-muted">No vendor bills yet, so no cost.</td></tr>}
          </tbody></table>
        </Card>
      </div>
      <Card className="flex flex-wrap items-end gap-6 p-4 text-sm">
        <label className="text-[11px] font-semibold text-muted">INR per USD used<TextInput type="number" className="mt-0.5 w-24" value={fx} onChange={(e) => setFx(e.target.value)} /></label>
        <div><p className="text-[11px] text-muted">Sell (INR)</p><p className="font-mono font-semibold">{f(m.sellInr)}</p></div>
        <div><p className="text-[11px] text-muted">Cost (INR)</p><p className="font-mono font-semibold">{f(m.costInr)}</p></div>
        <div><p className="text-[11px] text-muted">GP</p><p className={`font-mono font-semibold ${m.gp < 0 ? 'text-red-600' : 'text-primary'}`}>{f(m.gp)} ({m.gpPct.toFixed(1)}%)</p></div>
      </Card>
      {review ? (
        <p className="text-xs text-muted">Reviewed by {review.reviewed_by_name ?? '—'} on {fmtDateTime(review.reviewed_at)}{review.note ? ` · ${review.note}` : ''}.</p>
      ) : lastStepDone ? (
        <div className="flex flex-wrap items-center gap-2"><TextInput className="max-w-sm" placeholder="Review note (optional)" value={note} onChange={(e) => setNote(e.target.value)} /><Button size="sm" onClick={() => void markReviewed()}>Mark costing reviewed</Button></div>
      ) : <p className="text-xs text-muted">The costing is reviewed at the last lifecycle step. It opens for review once that step is ticked.</p>}
      {msg && <p className="text-xs text-heading">{msg}</p>}
    </div>
  )
}
