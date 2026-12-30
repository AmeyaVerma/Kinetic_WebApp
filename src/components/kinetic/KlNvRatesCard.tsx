import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Booking } from '../../lib/types'
import { useKlMoney } from '../../lib/klMoney'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import { loadCostLines, loadPerBox, type KlCostLine } from '../../pages/kinetic/klBookings'
import { loadBookingSlots, matchSlotRate, saveBookingSlots } from '../../pages/kinetic/klSlot'
import { isSlotLine, realMargin, slotBoxCounts, usdEq, type KlSlotRow } from '../../pages/kinetic/klSlotRules'
import { isOceanLine } from '../../lib/freightSell'
import { ItemPickField } from '../invoicing/ItemSearch'
import { AdminOnlyTag } from '../ui/AdminOnlyTag'
import { Select, TextInput } from '../ui/Field'
import { BkCard, Skel } from '../rks-booking/ui'

/**
 * Rates on the Overview of a Kinetic NVOCC booking (Siddharth, 29 Dec 2026), as on a freight booking: total sell, slot cost, other buy and margin,
 * typed in the card itself. The same lines as Costing on the Invoicing tab, so both always say the same. Admins only, by the database too.
 */
interface Line { key: string; id: string | null; itemId: string | null; name: string; type: 'sell' | 'buy'; amount: number | null; currency: string; was?: { amount: number; currency: string } }
/** siddharth, 30 Dec: the ocean freight sell is typed per container; the database works out the total (SQL 4054) */
const perBox = (l: Pick<Line, 'type' | 'name'>) => l.type === 'sell' && (!l.name || isOceanLine(l.name))
const round2 = (n: number) => Math.round(n * 100) / 100
interface Slot extends KlSlotRow { fromSheet: boolean }
const CURS = ['USD', 'INR'] as const
const short = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const cash = (n: number, cur: string) => `${n < 0 ? '−' : ''}${cur} ${short(Math.abs(n))}`
/** USD 9,750 + INR 84,500; '' when there is nothing */
const sums = (l: { amount: number; currency: string }[]) => CURS.flatMap((c) => { const x = l.filter((y) => y.currency === c); return x.length ? [cash(x.reduce((a, y) => a + y.amount, 0), c)] : [] }).join(' + ')
const fresh = (type: 'sell' | 'buy', currency = 'USD'): Line => ({ key: Math.random().toString(36).slice(2), id: null, itemId: null, name: '', type, amount: null, currency })
const slotKey = (rows: KlSlotRow[]) => JSON.stringify(rows.filter((r) => r.boxes > 0 && r.rate > 0).map((r) => [r.boxType, r.boxes, r.rate, r.currency, r.slotPartner]))

export function KlNvRatesCard({ booking, locked, onMore }: { booking: Booking; locked: boolean; onMore?: () => void }) {
  const { seesProfit } = useKlMoney()
  const fetchCharges = useDataStore((s) => s.fetchCharges)
  const id = booking.dbId
  const counts = useMemo(() => slotBoxCounts(booking), [booking]), boxes = counts.reduce((a, c) => a + c.boxes, 0), n = Math.max(1, boxes)
  const [cost, setCost] = useState<KlCostLine[] | null>(null), [slots, setSlots] = useState<KlSlotRow[]>([]), [slotOff, setSlotOff] = useState(false), [bad, setBad] = useState(''), [per, setPer] = useState<Record<string, number>>({})
  const [form, setForm] = useState<{ lines: Line[]; slots: Slot[] } | null>(null)
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    if (!id) return
    const [c, s, p] = await Promise.all([loadCostLines(id), loadBookingSlots(id), loadPerBox(id)])
    setPer(p); setCost(c.lines); setSlots(s.rows); setSlotOff(s.missing); setBad(c.error ?? s.error ?? '')
  }, [id])
  useEffect(() => { if (seesProfit) void load() }, [load, seesProfit])

  if (!seesProfit || !id) return null
  if (!cost) return <BkCard title="Rates" tag={<AdminOnlyTag />}><Skel h={80} /></BkCard>
  const real = realMargin(cost, usdEq, boxes)
  const sell = cost.filter((l) => l.type === 'sell'), slot = cost.filter((l) => l.type === 'buy' && isSlotLine(l.name)), other = cost.filter((l) => l.type === 'buy' && !isSlotLine(l.name))

  const start = async () => {
    setMsg(null); setBusy(true)
    // nothing saved yet: one row for each container type of the booking, with the rate of the slot rate sheet where one fits
    const rows: Slot[] = slots.length ? slots.map((r) => ({ ...r, fromSheet: false })) : await Promise.all(counts.map(async (c) => {
      const m = await matchSlotRate(id, c.boxType)
      return { boxType: c.boxType, boxes: c.boxes, rate: m?.rate ?? 0, currency: m?.currency ?? 'USD', slotPartner: m?.slotPartner ?? '', rateId: m?.id ?? null, fromSheet: !!m }
    }))
    const lines = [...sell, ...other].map((l): Line => {
      const amount = perBox(l) ? per[l.id] ?? round2(l.amount / n) : l.amount
      return { key: l.id, id: l.id, itemId: null, name: l.name, type: l.type, amount, currency: l.currency, was: { amount, currency: l.currency } }
    })
    if (!sell.length) lines.unshift(fresh('sell'))
    setForm({ lines, slots: rows }); setBusy(false)
  }
  const setLine = (key: string, p: Partial<Line>) => setForm((f) => f && { ...f, lines: f.lines.map((l) => (l.key === key ? { ...l, ...p } : l)) })
  const setSlot = (i: number, p: Partial<Slot>) => setForm((f) => f && { ...f, slots: f.slots.map((r, j) => (j === i ? { ...r, ...p, rateId: null, fromSheet: false } : r)) })

  const changed = form?.lines.filter((l) => l.was && l.amount !== null && (l.was.amount !== l.amount || l.was.currency !== l.currency)) ?? []
  const added = form?.lines.filter((l) => !l.id && l.itemId && l.amount) ?? []
  const half = form?.lines.find((l) => (l.id ? l.amount === null : !!l.itemId !== !!l.amount))
  const slotDirty = !!form && !slotOff && slotKey(form.slots) !== slotKey(slots)
  const dirty = changed.length > 0 || added.length > 0 || slotDirty
  const why = half ? (half.id ? `Type an amount for ${half.name}. To take the charge off, use Costing on the Invoicing tab.` : half.itemId ? `Type an amount for ${half.name}.` : 'Choose the charge from the items list.') : ''

  const save = async () => {
    if (!form || busy || !dirty || half) return
    setBusy(true); setMsg(null)
    const errs: string[] = []
    if (slotDirty) { const e = await saveBookingSlots(id, form.slots.filter((r) => r.rate > 0)); if (e) errs.push(`Slot cost: ${e}`) }
    for (const l of changed) {
      const { data, error } = await supabase.from('booking_charges').update({ ...(perBox(l) ? { per_box: l.amount } : { amount: l.amount }), currency: l.currency }).eq('id', l.id!).select('id')
      if (error || !data?.length) errs.push(`${l.name}: ${error?.message ?? 'it is no longer on this booking'}`)
    }
    if (added.length) {
      const { error } = await supabase.from('booking_charges').insert(added.map((l) => ({ booking_id: id, charge_code_id: l.itemId, item_id: l.itemId, charge_name: l.name, type: l.type, amount: perBox(l) ? round2((l.amount ?? 0) * n) : l.amount, per_box: perBox(l) ? l.amount : null, currency: l.currency, vendor_id: null })))
      if (error) errs.push(`New charges: ${error.message}`)
    }
    await load(); void fetchCharges()
    setBusy(false); setForm(null)
    setMsg(errs.length ? { ok: false, text: `Not everything was saved. ${errs.join('. ')}` } : { ok: true, text: 'Saved.' })
  }

  const amountBox = (label: string, value: number | null, tone: string, on: (n: number | null) => void, first = false) =>
    <TextInput type="number" inputMode="decimal" min={0} step="any" autoFocus={first} aria-label={label} className={`w-full text-right ${tone}`} value={value ?? ''} onChange={(e) => on(e.target.value === '' ? null : Math.max(0, +e.target.value))} />
  const curBox = (label: string, value: string, on: (c: string) => void) => <Select aria-label={label} value={value} onChange={(e) => on(e.target.value)}>{CURS.map((c) => <option key={c}>{c}</option>)}</Select>
  const grid = 'keep-grid grid grid-cols-[minmax(0,1fr)_7rem_5.25rem] items-center gap-x-2 py-1 text-[13px]'
  const part = (type: 'sell' | 'buy', title: string) => {
    const tone = type === 'sell' ? 'amt-sell' : 'amt-buy', l = form!.lines.filter((x) => x.type === type)
    return (
      <section aria-label={title}>
        <div className="flex items-center justify-between gap-2"><p className="text-[13px] font-semibold">{title} <span className="bk-muted font-normal">{type === 'sell' ? 'ocean freight per container' : 'total for the booking'}</span></p>
          <button type="button" className="bk-link min-h-[32px] text-[13px] font-semibold" onClick={() => setForm((f) => f && { ...f, lines: [...f.lines, fresh(type, l.at(-1)?.currency)] })}>+ Add charge</button></div>
        {l.map((x, i) => <div key={x.key} className={grid}>
          {x.id ? <span className="min-w-0 break-words">{x.name}</span> : <div className="min-w-0"><ItemPickField value={x.name} placeholder="Search the items list" side={type === 'sell' ? 'Sales' : 'Purchase'} onPick={(it) => setLine(x.key, { itemId: it.id, name: it.name })} /></div>}
          {amountBox(`${title}: ${x.name || 'new charge'}, amount`, x.amount, tone, (amount) => setLine(x.key, { amount }), type === 'sell' && i === 0 && !!x.id)}
          {curBox(`${title}: ${x.name || 'new charge'}, currency`, x.currency, (currency) => setLine(x.key, { currency }))}
          {type === 'sell' && !!x.name && !!x.amount && <p className="bk-muted col-span-full text-right text-[12px]" data-testid="nv-sell-total">{perBox(x) ? `per container × ${n} = ${cash(round2(x.amount * n), x.currency)}` : 'total for the booking'}</p>}
        </div>)}
      </section>
    )
  }
  const fig = (label: string, text: string, tone: string, none = 'Not set') => <div className="min-w-0"><div className="k">{label}</div><div className={`v ${text ? tone : ''}`}>{text || <span className="bk-muted font-normal">{none}</span>}</div></div>

  return (
    <BkCard title="Rates" tag={<AdminOnlyTag />} action={!locked && cost.length > 0 && !form ? <button type="button" className="bk-btn bk-btn-sm" disabled={busy} onClick={() => void start()} data-testid="nv-rates-edit">Edit</button> : undefined}>
      <div className="space-y-3" data-testid="nv-rates">
        {form ? (
          <form className="space-y-3" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void save() }}>
            {part('sell', 'Sell')}
            {!slotOff && <section aria-label="Slot cost" className="border-t pt-3" style={{ borderColor: 'var(--bk-row)' }}>
              <p className="text-[13px] font-semibold">Slot cost <span className="bk-muted font-normal">per container</span></p>
              {!form.slots.length && <p className="bk-muted text-[12px]">No containers on this booking yet.</p>}
              {form.slots.map((r, i) => <div key={i} className={grid}>
                <span className="min-w-0 break-words">{r.boxes} × {r.boxType}{(r.slotPartner || r.fromSheet) && <span className="bk-muted block text-[12px]">{[r.slotPartner, r.fromSheet && 'from the rate sheet'].filter(Boolean).join(', ')}</span>}</span>
                {amountBox(`Slot cost per ${r.boxType}`, r.rate || null, 'amt-buy', (n) => setSlot(i, { rate: n ?? 0 }))}
                {curBox(`Slot cost currency for ${r.boxType}`, r.currency, (currency) => setSlot(i, { currency }))}
              </div>)}
            </section>}
            <div className="border-t pt-3" style={{ borderColor: 'var(--bk-row)' }}>{part('buy', 'Other buy')}</div>
            {why && <p className="text-[12px] font-semibold text-warn" role="status">{why}</p>}
            <div className="flex gap-2">
              <button type="submit" className="bk-btn bk-btn-primary flex-1 justify-center" disabled={!dirty || !!half || busy}>{busy ? 'Saving…' : 'Save'}</button>
              <button type="button" className="bk-btn" disabled={busy} onClick={() => { setForm(null); setMsg(null) }}>Cancel</button>
            </div>
          </form>
        ) : <>
          <div className="bkt-pair keep-grid" data-testid="nv-rates-totals">
            {fig('Total sell', sums(sell), 'amt-sell')}
            {fig('Slot cost', sums(slot), 'amt-buy')}
            {fig('Other buy', sums(other), 'amt-buy', 'None')}
            {fig(real.slotSaved || !cost.length ? 'Margin' : 'Margin without slot', cost.length ? `${cost.some((l) => l.currency !== 'USD') ? 'about ' : ''}${cash(Math.round(real.margin), 'USD')}` : '', real.margin < 0 ? 'amt-buy' : 'amt-sell')}
          </div>
          {cost.length > 0 && <p className="bk-muted text-[12px]">{[counts.length ? `For ${counts.map((c) => `${c.boxes} × ${c.boxType}`).join(', ')}` : '', real.perBox !== null ? `margin ${cash(Math.round(real.perBox), 'USD')} a container` : '', cost.some((l) => l.currency !== 'USD') ? 'INR counted at 84 to a USD, as in Costing' : ''].filter(Boolean).join(' · ')}</p>}
          {!real.slotSaved && real.sell > 0 && !slotOff && <p className="text-[12px] font-semibold text-warn">No slot cost yet, so the margin is higher than the real one.</p>}
          {!locked && !cost.length && <button type="button" className="bk-btn bk-btn-primary w-full justify-center" disabled={busy} onClick={() => void start()} data-testid="nv-rates-edit">Enter rates</button>}
        </>}
        {bad && <p className="text-[12px] text-er" role="alert">{bad}</p>}
        {msg && <p className={`text-[12px] ${msg.ok ? 'bk-muted' : 'text-er'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
        {!form && onMore && <button type="button" className="bk-link text-[13px] font-semibold" onClick={onMore}>All costing lines</button>}
      </div>
    </BkCard>
  )
}
