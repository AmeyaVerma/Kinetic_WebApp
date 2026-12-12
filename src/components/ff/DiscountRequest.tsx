import { useCallback, useEffect, useState } from 'react'
import { Percent } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'

/**
 * Lower the sell price of a shipment that came from a quotation (REQ-156). A reduction
 * within the allowed share of the quoted price is applied at once; a bigger one is
 * sent to an Admin or Approver with a reason and applied only when they approve.
 * Shipments with no quoted price show nothing.
 */
export function DiscountRequest({ shipmentDbId }: { shipmentDbId: string }) {
  const [quoted, setQuoted] = useState<number | null>(null)
  const [sell, setSell] = useState(0)
  const [next, setNext] = useState('')
  const [reason, setReason] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [{ data: ref }, { data }] = await Promise.all([supabase.rpc('ff_discount_reference', { p_ff: shipmentDbId }), supabase.rpc('ff_booking_money', { p_ids: [shipmentDbId] })]) // sell is Admin-only in the database (0831)
    if (ref === null || ref === undefined) return setQuoted(null)
    setQuoted(Number(ref))
    setSell(Number((data as { sell_amount: number | null }[] | null)?.[0]?.sell_amount ?? 0))
  }, [shipmentDbId])
  useEffect(() => {
    void load()
  }, [load])

  if (quoted === null) return null

  const send = async () => {
    setBusy(true)
    setMsg('')
    const { data, error } = await supabase.rpc('request_discount', { p_ff: shipmentDbId, p_new: Number(next), p_reason: reason })
    setBusy(false)
    if (error) return setMsg(error.message)
    setMsg(data === 'applied' ? 'The new sell price is within the allowed reduction and is applied.' : 'Sent for approval. The sell price stays as it is until an Admin or Approver approves.')
    setNext('')
    setReason('')
    await load()
  }

  const cls = 'rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading focus:border-primary focus:outline-none'
  return (
    <Card className="space-y-2 p-5">
      <h3 className="flex items-center gap-2 text-[15px] font-semibold"><Percent size={16} className="text-primary" /> Sell price against the quote or rate card</h3>
      <p className="text-xs text-muted">Reference price ${quoted.toLocaleString()} (the quote, or the matching rate cards) · current sell ${sell.toLocaleString()}. A reduction beyond the allowed share of the quote needs an Admin or Approver.</p>
      <div className="flex flex-wrap items-center gap-2">
        <input type="number" min={0} value={next} onChange={(e) => setNext(e.target.value)} placeholder="New sell price" className={`${cls} w-36`} />
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" className={`${cls} min-w-[14rem] flex-1`} />
        <Button size="sm" disabled={busy || !next} className="disabled:opacity-50" onClick={() => void send()}>{busy ? 'Sending…' : 'Change price'}</Button>
      </div>
      {msg && <p className="text-xs text-muted">{msg}</p>}
    </Card>
  )
}
