import { useEffect, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { loadAgentRateRows } from '../../lib/agentRates'
import { buyFacts, moneyText, partText, type BuyFacts, type BuyRow } from '../../lib/approvalBuy'
import type { FreightSell } from '../../lib/freightSell'
import type { ApprovalRequest } from '../../lib/invoiceApprovals'
import type { Outstanding } from '../../lib/outstandingByCustomer'
import { owedBesides, owedText } from '../../lib/mdHome'
import { loadBookingSlots } from '../../pages/kinetic/klSlot'

/** undefined while it is read, null when it could not be. The rates are read from tables only an Admin may read. */
async function readBuy(r: ApprovalRequest): Promise<BuyFacts | 'none' | null> {
  let nv: string | null = null
  if (!r.ff_id) {
    const { data, error } = await supabase.from('invoices').select('booking_id').eq('id', r.invoice_id).maybeSingle()
    if (error) return null
    nv = (data as { booking_id: string | null } | null)?.booking_id ?? null
    if (!nv) return 'none'
  }
  const sold = supabase.rpc('booking_freight_sell', { p_ff: r.ff_id, p_booking: nv })
  let buys: BuyRow[]
  if (r.ff_id) buys = (await loadAgentRateRows([r.ff_id])).map((x) => ({ type: x.container_type, currency: x.currency, rate: Number(x.buy_rate ?? 0), qty: null, incentive: x.incentive_rate }))
  else {
    const [s, p] = await Promise.all([loadBookingSlots(nv!), supabase.from('booking_rate_parts').select('incentive_rate').eq('booking_id', nv!).maybeSingle()])
    if (s.error || p.error) return null
    const each = Math.max(Number((p.data as { incentive_rate: number | null } | null)?.incentive_rate ?? 0), 0)
    buys = s.rows.map((x) => ({ type: x.boxType, currency: x.currency, rate: x.rate, qty: x.boxes, incentive: each }))
  }
  const { data, error } = await sold
  return error ? null : buyFacts(buys, (data as FreightSell | null)?.lines ?? [])
}

const Fact = ({ name, children, id }: { name: string; children: ReactNode; id?: string }) => (
  <div data-testid={id} className="flex items-baseline gap-2 max-sm:w-full max-sm:justify-between"><dt className="shrink-0 text-text-muted">{name}</dt><dd className="font-semibold tabular-nums text-text max-sm:text-right">{children}</dd></div>
)

/**
 * "Before you decide" (F160, mockup 2) over a proforma, Admins only: what this customer owes besides it (where the page has read it), the booking's buy and its freight margin.
 * The check against the booking and the line's invoice stands under it, as before.
 */
export function DecideFacts({ r, out, inBar = false }: { r: ApprovalRequest; /** in the bar over the pages, where it takes no line of its own */ inBar?: boolean; /** undefined: not shown on this page; null: still being read */ out?: Outstanding | null }) {
  const [buy, setBuy] = useState<BuyFacts | 'none' | null | undefined>(undefined)
  const { ff_id, invoice_id } = r
  useEffect(() => {
    let live = true
    setBuy(undefined)
    readBuy({ ff_id, invoice_id } as ApprovalRequest).then((b) => { if (live) setBuy(b) }, () => { if (live) setBuy(null) })
    return () => { live = false }
  }, [ff_id, invoice_id])
  const other = out ? owedBesides(out, r.invoice_id) : null
  if (out === undefined && buy === 'none') return null
  return (
    <dl data-testid="decide-facts" className={`flex flex-wrap gap-x-6 gap-y-1 text-[13.5px] ${inBar ? 'min-w-0 py-1.5 pl-1 md:pl-3' : 'border-b border-border px-3 py-2.5 md:px-5'}`}>
      {buy !== 'none' && <>
        <Fact name="Buy" id="decide-buy">{buy === undefined ? 'Reading…' : buy === null ? 'Could not be read' : !buy.parts.length ? 'Not entered' : <>{buy.total && moneyText(buy.total)}<span className={buy.total ? 'ml-1.5 font-normal text-text-muted' : ''}>{buy.parts.map(partText).join(' + ')}</span></>}</Fact>
        <Fact name="Freight margin" id="decide-margin">{buy === undefined ? 'Reading…' : buy?.margin ? moneyText(buy.margin) : buy?.lack ? `${buy.lack[0].toUpperCase()}${buy.lack.slice(1)} not entered` : 'Not known'}</Fact>
      </>}
      {out !== undefined && <Fact name="Customer also owes">{!out ? 'Reading…' : other === null ? 'Not known' : other.length ? owedText(other) : 'Nothing else'}</Fact>}
    </dl>
  )
}
