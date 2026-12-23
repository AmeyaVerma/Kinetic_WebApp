import { useCallback, useEffect, useMemo, useState } from 'react'
import { Trash2 } from 'lucide-react'
import type { Booking } from '../../lib/types'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import { useKlMoney } from '../../lib/klMoney'
import { loadCostLines, type KlCostLine } from '../../pages/kinetic/klBookings'
import { BkCard, amount } from '../rks-booking/ui'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { ItemPickField } from '../invoicing/ItemSearch'
import { KlSlotCostCard } from './KlSlotCostCard'
import { isSlotLine, realMargin, slotBoxCounts } from '../../pages/kinetic/klSlotRules'

type Prefill = { lines: { name: string; chargeCodeId: string | null; amount: number; currency: string }[]; nonce: number }


/**
 * Rates on a Kinetic NVOCC booking, laid out like the RKS Rates card (audit row 012). The costing is read from one place,
 * the booking_charge_lines view, the same source the Overview and the NVOCC list's profit read (K-F22). Who sees what,
 * as on RKS: Admin sees buy, sell and profit and edits the sheet; people with the amounts tick see the sell side only;
 * everyone else sees the tab locked.
 */
export function KlRatesTab({ booking, onPrefill }: { booking: Booking; onPrefill?: (p: Prefill) => void }) {
  const { seesProfit: admin, seesAmounts } = useKlMoney()
  const { addCharge, removeCharge } = useDataStore()
  const [data, setData] = useState<{ lines: KlCostLine[]; fromTable: boolean; error: string | null } | null>(null)
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((n) => n + 1), [])
  useEffect(() => {
    if (!booking.dbId || !seesAmounts) return
    let live = true
    void loadCostLines(booking.dbId).then((r) => { if (live) setData(r) })
    return () => { live = false }
  }, [booking.dbId, seesAmounts, tick])

  // rupee lines in dollars at the latest saved rate (24 Dec: it was a fixed 84); with no saved rate they are left out and the page says so
  const [fx, setFx] = useState<number | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void Promise.resolve(supabase.from('fx_rates').select('rate_inr').eq('currency', 'USD').order('rate_date', { ascending: false }).limit(1).maybeSingle())
      .then(({ data: d }) => { if (live) setFx(Number((d as { rate_inr: number | null } | null)?.rate_inr) || null) }, () => { if (live) setFx(null) })
    return () => { live = false }
  }, [])
  const usdEq = useCallback((n: number, cur: string) => (cur === 'INR' ? (fx ? n / fx : 0) : n), [fx])

  const [adding, setAdding] = useState(false)
  const [item, setItem] = useState<{ id: string; name: string } | null>(null)
  const [amt, setAmt] = useState(0)
  const [cur, setCur] = useState<'USD' | 'INR'>('USD')
  const [side, setSide] = useState<'sell' | 'buy'>('sell')
  const [picked, setPicked] = useState<string[]>([])

  const lines = useMemo(() => (data?.lines ?? []).filter((l) => admin || l.type === 'sell'), [data, admin])
  const totals = useMemo(() => {
    const sell = lines.filter((l) => l.type === 'sell').reduce((a, l) => a + usdEq(l.amount, l.currency), 0)
    const buy = lines.filter((l) => l.type === 'buy').reduce((a, l) => a + usdEq(l.amount, l.currency), 0)
    return { sell, buy, profit: sell - buy }
  }, [lines, usdEq])
  // 2510: the real margin splits the slot cost out of the buy side (Admin only)
  const boxes = useMemo(() => slotBoxCounts(booking).reduce((a, c) => a + c.boxes, 0), [booking])
  const real = useMemo(() => realMargin(lines, usdEq, boxes), [lines, boxes, usdEq])

  if (!seesAmounts) return <BkCard><p className="text-[13px] text-text-2">Rates are open to Admins, and to staff an Admin has given the amounts tick. Ask an Admin if you need something from them.</p></BkCard>
  if (!booking.dbId) return <p className="text-[13px] text-text-muted">Save the booking first.</p>
  if (!data || fx === undefined) return <p className="text-[13px] text-text-muted">Loading…</p>

  return (
    <div className="space-y-4">
      {admin ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <BkCard><p className="text-[12px] text-text-muted">Sell (USD equivalent)</p><p className="mt-1 text-xl font-semibold text-text">{amount(Math.round(real.sell), 'USD')}</p></BkCard>
          <BkCard><p className="text-[12px] text-text-muted">Slot cost (USD equivalent)</p><p className="mt-1 text-xl font-semibold text-text">{real.slotSaved ? amount(Math.round(real.slot), 'USD') : 'Not set'}</p></BkCard>
          <BkCard><p className="text-[12px] text-text-muted">Other buy (USD equivalent)</p><p className="mt-1 text-xl font-semibold text-text">{amount(Math.round(real.otherBuy), 'USD')}</p></BkCard>
          <BkCard>
            <p className="text-[12px] text-text-muted">{real.slotSaved ? 'Real margin' : 'Margin without slot'} (USD equivalent)</p>
            <p className={`mt-1 text-xl font-semibold ${real.margin < 0 ? 'text-chip-hold-fg' : 'text-text'}`}>{amount(Math.round(real.margin), 'USD')}</p>
            <p className="text-[11px] text-text-muted">{[real.perBox != null ? `${amount(Math.round(real.perBox), 'USD')} a box` : null, real.pct != null ? `${real.pct.toFixed(1)}% of sell` : null].filter(Boolean).join(' · ')}</p>
          </BkCard>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          <BkCard><p className="text-[12px] text-text-muted">Sell (USD equivalent)</p><p className="mt-1 text-xl font-semibold text-text">{amount(Math.round(totals.sell), 'USD')}</p></BkCard>
        </div>
      )}
      {lines.some((l) => l.currency === 'INR') && <p className="text-[12px] text-text-muted">{fx ? `Rupee lines at ₹${fx} to the dollar, the latest saved rate.` : 'Rupee lines are left out: no dollar rate is saved.'}</p>}
      {admin && !real.slotSaved && real.sell > 0 && <p className="bk-note bk-note-warn">No slot cost on this booking yet, so this margin is higher than the real one. Add it in Slot cost below.</p>}
      {admin && <KlSlotCostCard booking={booking} onSaved={reload} />}
      {data.fromTable && <p className="bk-note bk-note-warn">Read from the older charges table because the costing view could not be read. The figures are the same lines.</p>}
      {data.error && <p className="bk-note bk-note-danger">{data.error}</p>}

      <BkCard title="Costing" action={admin ? <Button size="sm" variant="secondary" onClick={() => setAdding((v) => !v)}>Add line</Button> : undefined}>
        {adding && admin && (
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-btn border border-border p-3">
            <Select value={side} onChange={(e) => setSide(e.target.value as 'sell' | 'buy')} aria-label="Sell or buy">
              <option value="sell">Sell</option>
              <option value="buy">Buy</option>
            </Select>
            <div className="min-w-[16rem] flex-1">
              <ItemPickField value={item?.name ?? ''} placeholder="Search the invoice items list" onPick={(it) => { setItem({ id: it.id, name: it.name }); if (!amt) setAmt(Number(it.default_rate) || 0) }} />
            </div>
            <TextInput type="number" placeholder="Amount" value={amt || ''} onChange={(e) => setAmt(+e.target.value)} aria-label="Amount" />
            <Select value={cur} onChange={(e) => setCur(e.target.value as 'USD' | 'INR')} aria-label="Currency"><option>USD</option><option>INR</option></Select>
            <Button size="sm" disabled={!item || !amt} onClick={() => {
              if (!item || !amt) return
              addCharge({ bookingId: booking.id, chargeCodeId: item.id, chargeName: item.name, type: side, amount: amt, currency: cur, vendorId: null })
              setItem(null); setAmt(0); setAdding(false)
              window.setTimeout(reload, 800)
            }}>Add</Button>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead className="text-[11px] uppercase tracking-wide text-text-muted">
              <tr>
                {onPrefill && <th className="w-8 py-2" />}
                <th className="py-2 pr-3">Charge</th>{admin && <th className="py-2 pr-3">Side</th>}<th className="py-2 pr-3 text-right">Amount</th><th className="py-2 pr-3">Currency</th>{admin && <th className="py-2" />}
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id} className="border-t border-border">
                  {onPrefill && <td className="py-2">{l.type === 'sell' && <input type="checkbox" aria-label={`Pick ${l.name}`} checked={picked.includes(l.id)} onChange={() => setPicked((p) => p.includes(l.id) ? p.filter((x) => x !== l.id) : [...p, l.id])} />}</td>}
                  <td className="py-2 pr-3 text-text">{l.name}</td>
                  {admin && <td className="py-2 pr-3 text-text-2">{l.type === 'buy' ? 'Buy' : 'Sell'}</td>}
                  <td className="py-2 pr-3 text-right text-text">{l.amount.toLocaleString('en-IN')}</td>
                  <td className="py-2 pr-3 text-text-2">{l.currency}</td>
                  {admin && <td className="py-2 text-right">{isSlotLine(l.name) ? <span className="text-[11px] text-text-muted">change in Slot cost</span> : <button type="button" aria-label={`Remove ${l.name}`} className="text-text-muted hover:text-chip-hold-fg" onClick={() => { removeCharge(l.id); window.setTimeout(reload, 800) }}><Trash2 size={14} /></button>}</td>}
                </tr>
              ))}
              {!lines.length && <tr><td colSpan={6} className="py-6 text-center text-text-muted">No charges on this booking yet.</td></tr>}
            </tbody>
          </table>
        </div>
        {onPrefill && lines.some((l) => l.type === 'sell') && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={!picked.length} onClick={() => {
              const chosen = lines.filter((l) => picked.includes(l.id))
              onPrefill({ lines: chosen.map((l) => ({ name: l.name, chargeCodeId: null, amount: l.amount, currency: l.currency })), nonce: Date.now() })
              setPicked([])
            }}>Make an invoice from the picked lines</Button>
            <span className="text-[12px] text-text-muted">Opens the invoice editor on Invoicing. Nothing is saved until you save the draft there.</span>
          </div>
        )}
      </BkCard>
    </div>
  )
}
