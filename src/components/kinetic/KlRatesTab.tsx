import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Booking } from '../../lib/types'
import { askWhy, hidingOn, RemovedFold } from '../../lib/removed'
import { takeOffCharge } from './klTakeOffCharge'
import { useDataStore } from '../../store/useDataStore'
import { supabase } from '../../lib/supabaseClient'
import { toastError } from '../ui/Toast'
import { useKlMoney } from '../../lib/klMoney'
import { loadCostLines, loadPerBox, type KlCostLine } from '../../pages/kinetic/klBookings'
import { BkCard, amount } from '../rks-booking/ui'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { isOceanLine } from '../../lib/freightSell'
import { loadRateParts } from '../../lib/rateParts'
import { ItemPickField } from '../invoicing/ItemSearch'
import { KlSlotCostCard } from './KlSlotCostCard'
import { isSlotLine, realMargin, slotBoxCounts, usdEq } from '../../pages/kinetic/klSlotRules'
import { DeleteButton } from '../ui/DeleteButton'

type Prefill = { lines: { name: string; chargeCodeId: string | null; amount: number; currency: string }[]; nonce: number }

/** Prepaid or Collect beside the money it decides about, saved at once. It was only on the booking's edit form. What the database refuses (a BL that is out) is said and put back. */
function TermsHere({ booking }: { booking: Booking }) {
  const now = booking.freightTerms === 'Prepaid' || booking.freightTerms === 'Collect' ? booking.freightTerms : ''
  const [busy, setBusy] = useState(false), [bad, setBad] = useState(''), [saved, setSaved] = useState(false)
  const pick = async (v: '' | 'Prepaid' | 'Collect') => {
    if (busy || !v || v === now) return
    setBusy(true); setBad(''); setSaved(false)
    const { data, error } = await supabase.from('bookings').update({ freight_terms: v }).eq('id', booking.dbId!).select('id')
    setBusy(false)
    if (error || !data?.length) { setBad(`Not saved. ${error?.message ?? 'This booking may not be changed with your login.'}`); return }
    setSaved(true)
    useDataStore.setState((s) => ({ bookings: s.bookings.map((b) => (b.id === booking.id ? { ...b, freightTerms: v } : b)) }))
  }
  return (
    <BkCard title="Freight terms">
      <div className="flex flex-wrap items-center gap-3">
        <span className="block w-44"><Select value={now} disabled={busy} onChange={(e) => void pick(e.target.value as 'Prepaid' | 'Collect')} aria-label="Freight terms" data-testid="kl-terms">
          {!now && <option value="">Choose</option>}<option>Prepaid</option><option>Collect</option>
        </Select></span>
        {!now && !bad && <span className="text-[13px] font-medium text-chip-hold-fg">Not chosen yet</span>}
        {saved && <span className="text-[13px] text-text-muted" role="status">Saved</span>}
        {bad && <span className="text-[13px] font-medium text-er" role="alert">{bad}</span>}
      </div>
    </BkCard>
  )
}

/**
 * Costing on a Kinetic NVOCC booking: since 28 Dec (Siddharth) a part of the Invoicing tab, under the invoices, and no tab of its own (audit row 012). The costing is read from one place,
 * the booking_charge_lines view, the same source the Overview and the NVOCC list's profit read (K-F22). Who sees what,
 * by the database too (SQL 4025): Admin sees slot cost, buy, sell and margin and edits the sheet; people with the amounts tick see the sell
 * lines only; everyone else sees nothing here.
 */
export function KlRatesTab({ booking, onPrefill, toIt }: { booking: Booking; onPrefill?: (p: Prefill) => void; /** opened by an old link to the Rates tab: scroll down to it once it is there */ toIt?: boolean }) {
  const { seesProfit: admin, seesAmounts } = useKlMoney()
  const fetchCharges = useDataStore((s) => s.fetchCharges)
  const [busy, setBusy] = useState(false)
  const [data, setData] = useState<{ lines: KlCostLine[]; fromTable: boolean; error: string | null } | null>(null)
  const [tick, setTick] = useState(0), [per, setPer] = useState<Record<string, number>>({}), [inc, setInc] = useState(0)
  const reload = useCallback(() => setTick((n) => n + 1), [])
  useEffect(() => {
    if (!booking.dbId || !seesAmounts) return
    let live = true
    void loadCostLines(booking.dbId).then((r) => { if (live) setData(r) })
    if (admin) { void loadPerBox(booking.dbId).then((r) => { if (live) setPer(r) }); void loadRateParts({ nv: booking.dbId }).then((r) => { if (live) setInc(r.incentive ?? 0) }) }
    return () => { live = false }
  }, [booking.dbId, seesAmounts, admin, tick])

  const boxes = useMemo(() => slotBoxCounts(booking).reduce((a, c) => a + c.boxes, 0), [booking])
  const [adding, setAdding] = useState(false)
  const [item, setItem] = useState<{ id: string; name: string } | null>(null)
  const [amt, setAmt] = useState(0)
  const [cur, setCur] = useState<'USD' | 'INR'>('USD')
  const [side, setSide] = useBackState<'sell' | 'buy'>('kl-rates-tab.side', 'sell')
  const [picked, setPicked] = useState<string[]>([]), [msg, setMsg] = useState('')

  // Saved straight to the database and read back: the store may not hold this booking's charges, and then Remove did nothing.
  // siddharth, 30 Dec: the ocean freight sell is typed per container; the database works out the total (SQL 4054)
  const each = side === 'sell' && isOceanLine(item?.name), n = Math.max(1, boxes)
  const add = async () => {
    if (!item || !amt || !booking.dbId || busy) return
    setBusy(true)
    const { error } = await supabase.from('booking_charges').insert({ booking_id: booking.dbId, charge_code_id: item.id, item_id: item.id, charge_name: item.name, type: side, amount: each ? Math.round(amt * n * 100) / 100 : amt, per_box: each ? amt : null, currency: cur, vendor_id: null })
    setBusy(false)
    if (error) { toastError(`The charge was not saved. ${error.message}`); return }
    setItem(null); setAmt(0); setAdding(false); setMsg(''); reload(); void fetchCharges()
  }
  // Where removed lines are kept (SQL 3692) it is taken out with a reason, elsewhere deleted; both ways a line that is still there is said.
  const remove = async (l: { id: string; name: string }) => {
    if (busy) return
    const why = hidingOn() ? await askWhy(l.name) : undefined
    if (why === null) return
    setBusy(true); setMsg('')
    const bad = await takeOffCharge(l.id, why)
    setBusy(false)
    if (bad) setMsg(`The charge was not removed. ${bad}`)
    else void fetchCharges()
    reload()
  }

  const lines = useMemo(() => (data?.lines ?? []).filter((l) => admin || l.type === 'sell'), [data, admin])
  const totals = useMemo(() => {
    const sell = lines.filter((l) => l.type === 'sell').reduce((a, l) => a + usdEq(l.amount, l.currency), 0)
    const buy = lines.filter((l) => l.type === 'buy').reduce((a, l) => a + usdEq(l.amount, l.currency), 0)
    return { sell, buy, profit: sell - buy }
  }, [lines])
  // 2510: the real margin splits the slot cost out of the buy side (Admin only)
  const real = useMemo(() => {
    const m = realMargin(lines, usdEq, boxes), o = lines.find((l) => l.type === 'sell' && isOceanLine(l.name)), off = usdEq(inc * Math.max(1, boxes), o?.currency ?? 'USD') // January change 1: no incentive in the margin
    const margin = m.margin - off
    return { ...m, margin, perBox: boxes > 0 ? margin / boxes : null, pct: m.sell > 0 ? (margin / m.sell) * 100 : null }
  }, [lines, boxes, inc])

  const box = useRef<HTMLDivElement>(null), went = useRef(false)
  useEffect(() => { if (toIt && data && !went.current) { went.current = true; setTimeout(() => box.current?.scrollIntoView({ block: 'start' }), 400) } }, [toIt, data])

  if (!seesAmounts) return null
  if (!booking.dbId) return <p className="text-[13px] text-text-muted">Save the booking first.</p>
  if (!data) return <p className="text-[13px] text-text-muted">Loading…</p>

  return (
    <div className="space-y-4" id="costing" ref={box} style={{ scrollMarginTop: 120 }} data-testid="kl-costing">
      {admin && (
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
      )}
      {admin && !real.slotSaved && real.sell > 0 && <p className="bk-note bk-note-warn">No slot cost on this booking yet, so this margin is higher than the real one. Add it in Slot cost below.</p>}
      {admin && <TermsHere booking={booking} />}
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
            <TextInput type="number" placeholder={each ? 'Per container' : 'Amount'} value={amt || ''} onChange={(e) => setAmt(+e.target.value)} aria-label={each ? 'Amount per container' : 'Amount'} />
            <Select value={cur} onChange={(e) => setCur(e.target.value as 'USD' | 'INR')} aria-label="Currency"><option>USD</option><option>INR</option></Select>
            <Button size="sm" disabled={!item || !amt || busy} onClick={() => void add()}>Add</Button>
            {each && amt > 0 && <p className="w-full text-[12px] text-text-muted" data-testid="cost-per-box">Per container × {n} = {cur} {(Math.round(amt * n * 100) / 100).toLocaleString('en-IN')}</p>}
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
                  <td className="py-2 pr-3 text-right text-text">{l.amount.toLocaleString('en-IN')}{per[l.id] != null && <span className="block text-[11px] text-text-muted">{per[l.id].toLocaleString('en-IN')} per container</span>}</td>
                  <td className="py-2 pr-3 text-text-2">{l.currency}</td>
                  {admin && <td className="py-2 text-right">{isSlotLine(l.name) ? <span className="text-[11px] text-text-muted">change in Slot cost</span> : <DeleteButton asks={!hidingOn()} verb="Remove" what={l.name} disabled={busy} onConfirm={() => remove(l)} />}</td>}
                </tr>
              ))}
              {!admin && lines.length > 1 && <tr className="border-t border-border font-semibold">{onPrefill && <td />}<td className="py-2 pr-3 text-text">Total, USD equivalent</td><td className="py-2 pr-3 text-right text-text">{Math.round(totals.sell).toLocaleString('en-US')}</td><td className="py-2 pr-3 text-text-2">USD</td></tr>}
              {!lines.length && <tr><td colSpan={6} className="py-6 text-center text-text-muted">No charges on this booking yet.</td></tr>}
            </tbody>
          </table>
        </div>
        {msg && <p className="mt-2 text-[13px] text-er" role="alert">{msg}</p>}
        {admin && <RemovedFold kinds={['charge']} parent={booking.dbId} version={data} onBack={reload} />}
        {onPrefill && lines.some((l) => l.type === 'sell') && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={!picked.length} onClick={() => {
              const chosen = lines.filter((l) => picked.includes(l.id))
              onPrefill({ lines: chosen.map((l) => ({ name: l.name, chargeCodeId: null, amount: l.amount, currency: l.currency })), nonce: Date.now() })
              setPicked([])
            }}>Make an invoice from the picked lines</Button>
            <span className="text-[12px] text-text-muted">Opens the invoice editor above. Nothing is saved until you save the draft there.</span>
          </div>
        )}
      </BkCard>
    </div>
  )
}
