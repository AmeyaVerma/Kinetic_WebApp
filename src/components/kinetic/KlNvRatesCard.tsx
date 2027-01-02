import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { KeptSell } from '../quick/QuickParts'
import type { Booking } from '../../lib/types'
import { useKlMoney } from '../../lib/klMoney'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import { loadCostLines, loadPerBox, type KlCostLine } from '../../pages/kinetic/klBookings'
import { loadBookingSlots, matchSlotRate, saveBookingSlots, type KlSlotRate } from '../../pages/kinetic/klSlot'
import { loadRateParts, NO_PARTS, saveRateParts, type RateParts, lockedBy, splitLocked } from '../../lib/rateParts'
import { finalSell } from '../../lib/rebate'
import { LockAsk, RateBoxes, RateFoot, unitOf, type RateBoxKey } from '../rates/RateBoxes'
import { oceanItem } from '../invoicing/useFreightOnInvoice'
import { isSlotLine, realMargin, slotBoxCounts, usdEq, type KlSlotRow } from '../../pages/kinetic/klSlotRules'
import { isOceanLine } from '../../lib/freightSell'
import { ItemPickField } from '../invoicing/ItemSearch'
import { AdminOnlyTag } from '../ui/AdminOnlyTag'
import { Select, TextInput } from '../ui/Field'
import { BkCard, Skel } from '../rks-booking/ui'

/**
 * The Rates card of a Kinetic NVOCC booking: the same boxes as on a freight booking (January change 1, 2 Jan 2027). Ocean freight + incentive is the sell per
 * container on the ocean freight line, the buy is the slot cost (typed once, then locked), payable to line = slot cost + rebate. The other charges of the
 * booking stand under it, as in Costing on the Invoicing tab. Admins only, by the database too.
 */
interface Line { key: string; id: string | null; itemId: string | null; name: string; type: 'sell' | 'buy'; amount: number | null; currency: string; was?: { amount: number; currency: string } }
/** siddharth, 30 Dec: the ocean freight sell is typed per container; the database works out the total (SQL 4054) */
const perBox = (l: Pick<Line, 'type' | 'name'>) => l.type === 'sell' && (!l.name || isOceanLine(l.name))
const round2 = (n: number) => Math.round(n * 100) / 100
interface Slot extends KlSlotRow { locked: boolean; sheet: KlSlotRate | null }
interface Rates { ocean: number | null; incentive: number | null; rebate: number | null; cur: string; anc: number | null }
const CURS = ['USD', 'INR'] as const
const short = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const cash = (n: number, cur: string) => `${n < 0 ? '−' : ''}${cur} ${short(Math.abs(n))}`
/** USD 9,750 + INR 84,500; '' when there is nothing */
const sums = (l: { amount: number; currency: string }[]) => CURS.flatMap((c) => { const x = l.filter((y) => y.currency === c); return x.length ? [cash(x.reduce((a, y) => a + y.amount, 0), c)] : [] }).join(' + ')
const fresh = (type: 'sell' | 'buy', currency = 'USD'): Line => ({ key: Math.random().toString(36).slice(2), id: null, itemId: null, name: '', type, amount: null, currency })
const slotKey = (rows: KlSlotRow[]) => JSON.stringify(rows.filter((r) => r.boxes > 0 && r.rate > 0).map((r) => [r.boxType, r.boxes, r.rate, r.currency]))

export function KlNvRatesCard({ booking, locked, onMore }: { booking: Booking; locked: boolean; onMore?: () => void }) {
  const { seesProfit } = useKlMoney()
  const fetchCharges = useDataStore((s) => s.fetchCharges)
  const id = booking.dbId
  const counts = useMemo(() => slotBoxCounts(booking), [booking]), boxes = counts.reduce((a, c) => a + c.boxes, 0), n = Math.max(1, boxes)
  const [cost, setCost] = useState<KlCostLine[] | null>(null), [slotOff, setSlotOff] = useState(false), [bad, setBad] = useState('')
  const [parts, setParts] = useState<RateParts>(NO_PARTS)
  const [f, setF] = useState<Rates | null>(null), [buys, setBuys] = useState<Slot[]>([]), [lines, setLines] = useState<Line[]>([])
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const box = useRef<HTMLDivElement>(null), base = useRef('')
  const key = (r: Rates, b: KlSlotRow[]) => JSON.stringify([r.ocean, r.incentive, r.rebate, r.cur, r.anc, slotKey(b)])

  const load = useCallback(async () => {
    if (!id) return
    const [c, s, per, p] = await Promise.all([loadCostLines(id), loadBookingSlots(id), loadPerBox(id), loadRateParts({ nv: id })])
    // one block for each container type of the booking; where no slot cost is saved, the slot rate sheet's rate is offered
    const rows: Slot[] = await Promise.all(counts.map(async (t) => {
      const got = s.rows.find((r) => r.boxType === t.boxType && r.rate > 0)
      const m = got || s.missing ? null : await matchSlotRate(id, t.boxType)
      return { boxType: t.boxType, boxes: t.boxes, rate: got?.rate ?? 0, currency: got?.currency ?? 'USD', slotPartner: got?.slotPartner ?? '', rateId: got?.rateId ?? null, locked: !!got, sheet: m }
    }))
    const o = c.lines.find((l) => l.type === 'sell' && isOceanLine(l.name)), each = o ? per[o.id] ?? round2(o.amount / n) : null
    const next: Rates = { ocean: each ? round2(each - (p.incentive ?? 0)) || null : null, incentive: p.incentive, rebate: p.rebate, cur: o?.currency ?? 'USD', anc: p.ancillary }
    base.current = key(next, rows)
    setParts(p); setCost(c.lines); setSlotOff(s.missing); setBad(c.error ?? s.error ?? ''); setF(next); setBuys(rows); setAsking(false)
    setLines(c.lines.filter((l) => l !== o && !(l.type === 'buy' && isSlotLine(l.name))).map((l): Line => {
      const amount = perBox(l) ? per[l.id] ?? round2(l.amount / n) : l.amount
      return { key: l.id, id: l.id, itemId: null, name: l.name, type: l.type, amount, currency: l.currency, was: { amount, currency: l.currency } }
    }))
  }, [id, counts, n])
  useEffect(() => { if (seesProfit) void load() }, [load, seesProfit])

  if (!seesProfit || !id) return null
  if (!cost || !f) return <BkCard title="Rates card" tag={<AdminOnlyTag />}><Skel h={80} /></BkCard>
  // the saved final sell, and the Tax Invoice that locks it (SQL 4099)
  const was = JSON.parse(base.current || '[null,null,null,"USD"]') as [number | null, number | null, number | null, string], savedSell = finalSell(was[0], was[1]), sellLock = lockedBy(parts.locks, was[3], savedSell)
  const mayEdit = !locked, real = realMargin(cost, usdEq, boxes), ocean = cost.find((l) => l.type === 'sell' && isOceanLine(l.name))
  const sell = cost.filter((l) => l.type === 'sell'), slot = cost.filter((l) => l.type === 'buy' && isSlotLine(l.name)), other = cost.filter((l) => l.type === 'buy' && !isSlotLine(l.name))
  // the incentive goes back to the customer, so it is never in the margin
  const margin = real.margin - usdEq((parts.incentive ?? 0) * n, ocean?.currency ?? 'USD')

  const touch = () => { setAsking(false); setMsg(null) }
  const setLine = (k: string, p: Partial<Line>) => { touch(); setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...p } : l))) }
  const setBuy = (i: number, p: Partial<Slot>) => { touch(); setBuys((bs) => bs.map((r, j) => (j === i ? { ...r, ...p } : r))) }
  const type = (i: number, k: RateBoxKey, v: number | null) => { if (k === 'buy') setBuy(i, { rate: v ?? 0, rateId: null }); else { touch(); setF(k === 'incentive' && sellLock && savedSell ? { ...f, ...splitLocked(savedSell, v) } : { ...f, [k === 'ancillary' ? 'anc' : k]: v }) } }

  const changed = lines.filter((l) => l.was && l.amount !== null && (l.was.amount !== l.amount || l.was.currency !== l.currency)), added = lines.filter((l) => !l.id && l.itemId && l.amount)
  const half = lines.find((l) => (l.id ? l.amount === null : !!l.itemId !== !!l.amount))
  const newBuys = buys.filter((r) => !r.locked && r.rate > 0)
  const dirty = changed.length > 0 || added.length > 0 || key(f, buys) !== base.current
  const why = half ? (half.id ? `Type an amount for ${half.name}. To take the charge off, use Costing on the Invoicing tab.` : half.itemId ? `Type an amount for ${half.name}.` : 'Choose the charge from the items list.') : ''

  const save = async () => {
    if (busy || !dirty || half) return
    if (newBuys.length && !asking) { setMsg(null); setAsking(true); return }
    setBusy(true); setMsg(null)
    const errs: string[] = [], was = JSON.parse(base.current) as [number | null, number | null, number | null, string, number | null, string]
    const each = finalSell(f.ocean, f.incentive)
    if (newBuys.length) { const e = await saveBookingSlots(id, buys.filter((r) => r.rate > 0)); if (e) errs.push(`Buy: ${e}`) }
    if (each !== finalSell(was[0], was[1]) || f.cur !== was[3]) {
      if (ocean) {
        const { data, error } = await supabase.from('booking_charges').update({ per_box: each ?? 0, currency: f.cur }).eq('id', ocean.id).select('id')
        if (error || !data?.length) errs.push(`Ocean freight: ${error?.message ?? 'it is no longer on this booking'}`)
      } else if (each) {
        const it = await oceanItem(true)
        const { error } = it ? await supabase.from('booking_charges').insert({ booking_id: id, charge_code_id: it.id, item_id: it.id, charge_name: it.name, type: 'sell', amount: round2(each * n), per_box: each, currency: f.cur, vendor_id: null }) : { error: { message: 'the items list has no Ocean Freight' } }
        if (error) errs.push(`Ocean freight: ${error.message}`)
      }
    }
    if (parts.on && !errs.length && (f.incentive !== was[1] || f.rebate !== was[2] || f.anc !== was[4])) { const e = await saveRateParts({ nv: id }, { incentive: f.incentive, rebate: f.rebate, ancillary: f.anc, ancillaryCur: parts.ancillaryCur }); if (e) errs.push(e) }
    for (const l of changed) {
      const { data, error } = await supabase.from('booking_charges').update({ ...(perBox(l) ? { per_box: l.amount } : { amount: l.amount }), currency: l.currency }).eq('id', l.id!).select('id')
      if (error || !data?.length) errs.push(`${l.name}: ${error?.message ?? 'it is no longer on this booking'}`)
    }
    if (added.length) {
      const { error } = await supabase.from('booking_charges').insert(added.map((l) => ({ booking_id: id, charge_code_id: l.itemId, item_id: l.itemId, charge_name: l.name, type: l.type, amount: perBox(l) ? round2((l.amount ?? 0) * n) : l.amount, per_box: perBox(l) ? l.amount : null, currency: l.currency, vendor_id: null })))
      if (error) errs.push(`New charges: ${error.message}`)
    }
    await load(); void fetchCharges()
    setBusy(false)
    setMsg(errs.length ? { ok: false, text: `Not everything was saved. ${errs.join('. ')}` } : { ok: true, text: 'Rates saved.' })
  }
  const again = async () => setParts(await loadRateParts({ nv: id }))

  const amountBox = (label: string, value: number | null, tone: string, on: (n: number | null) => void, first = false) =>
    <TextInput type="number" inputMode="decimal" min={0} step="any" autoFocus={first} aria-label={label} className={`w-full text-right ${tone}`} value={value ?? ''} onChange={(e) => on(e.target.value === '' ? null : Math.max(0, +e.target.value))} />
  const curBox = (label: string, value: string, on: (c: string) => void) => <Select aria-label={label} value={value} onChange={(e) => on(e.target.value)}>{CURS.map((c) => <option key={c}>{c}</option>)}</Select>
  const grid = 'keep-grid grid grid-cols-[minmax(0,1fr)_7rem_5.25rem] items-center gap-x-2 py-1 text-[13px]'
  const group = (side: 'sell' | 'buy', title: string) => {
    const tone = side === 'sell' ? 'amt-sell' : 'amt-buy', l = lines.filter((x) => x.type === side)
    return (
      <section aria-label={title}>
        <div className="flex items-center justify-between gap-2"><p className="text-[13px] font-semibold">{title} {l.length > 0 && <span className="bk-muted font-normal">total for the booking</span>}</p>
          {mayEdit && <button type="button" className="bk-link min-h-[32px] text-[13px] font-semibold" onClick={() => setLines((ls) => [...ls, fresh(side, l.at(-1)?.currency)])}>+ Add charge</button>}</div>
        {l.map((x) => !mayEdit ? <p key={x.key} className="flex justify-between gap-2 py-1 text-[13px]"><span>{x.name}</span><b className={tone}>{cash(x.amount ?? 0, x.currency)}</b></p> : <div key={x.key} className={grid}>
          {x.id ? <span className="min-w-0 break-words">{x.name}</span> : <div className="min-w-0"><ItemPickField value={x.name} placeholder="Search the items list" side={side === 'sell' ? 'Sales' : 'Purchase'} onPick={(it) => setLine(x.key, { itemId: it.id, name: it.name })} /></div>}
          {amountBox(`${title}: ${x.name || 'new charge'}, amount`, x.amount, tone, (amount) => setLine(x.key, { amount }))}
          {curBox(`${title}: ${x.name || 'new charge'}, currency`, x.currency, (currency) => setLine(x.key, { currency }))}
          {perBox(x) && !!x.name && !!x.amount && <p className="bk-muted col-span-full text-right text-[12px]" data-testid="nv-sell-total">{`per container × ${n} = ${cash(round2(x.amount * n), x.currency)}`}</p>}
        </div>)}
      </section>
    )
  }
  const figure = (label: string, text: string, tone: string, none = 'Not set') => <div className="min-w-0"><dt className="bk-muted text-[12px]">{label}</dt><dd className={`text-[14px] font-semibold ${text ? tone : ''}`}>{text || <span className="bk-muted font-normal">{none}</span>}</dd></div>
  const line = { borderColor: 'var(--bk-row)' }, units = [...new Set(buys.map((r) => `${f.cur} per ${unitOf(r.boxType)}`))].join(', ')

  return (
    <BkCard title={<>Rates card <span className="bk-muted ml-1 text-[12px] font-normal">{units}</span></>} tag={<AdminOnlyTag />}>
      <div ref={box} data-testid="nv-rates">
        <form className="space-y-4" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void save() }}>
          <KeptSell id={id} nv key={`${buys.length}`} />
          {!buys.length && <p className="bk-muted text-[13px]">No containers on this booking yet. Rates open here for each container type once they are added.</p>}
          {buys.map((r, i) => (
            <section key={r.boxType} aria-label={`Rates for ${r.boxType}`} className={i ? 'border-t pt-3' : ''} style={i ? line : undefined}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-[13px] font-semibold">{r.boxes} × {r.boxType}{buys.length > 1 && <span className="bk-muted ml-2 text-[12px] font-normal">ocean freight, incentive and rebate are the same for every type</span>}</p>
                {i === 0 && mayEdit && !sellLock && !buys.some((x) => x.locked) && <span className="w-24">{curBox('Currency of the rates', f.cur, (cur) => { touch(); setF({ ...f, cur }); setBuys((bs) => bs.map((x) => (x.locked ? x : { ...x, currency: cur }))) })}</span>}
              </div>
              <RateBoxes type={r.boxType} qty={r.boxes} currency={f.cur} f={{ ocean: f.ocean, incentive: f.incentive, rebate: f.rebate, buy: r.rate || null }} mixed={r.rate > 0 && r.currency !== f.cur} buyLocked={r.locked} sellLock={sellLock} mayEdit={mayEdit && !busy} incentivePaid={!!parts.paid}
                ancillary={i === 0 && parts.on ? { value: f.anc, cur: parts.ancillaryCur } : undefined} onType={(k, v) => type(i, k, v)} />
              {mayEdit && !r.rate && r.sheet && <p className="bk-muted mt-2 text-[12px]">Slot rate sheet: {cash(r.sheet.rate, r.sheet.currency)}{r.sheet.slotPartner && `, ${r.sheet.slotPartner}`} <button type="button" className="bk-link font-semibold" onClick={() => setBuy(i, { rate: r.sheet!.rate, currency: r.sheet!.currency, slotPartner: r.sheet!.slotPartner, rateId: r.sheet!.id })}>Use it</button></p>}
              {r.rate > 0 && r.currency !== f.cur && <p className="bk-amber mt-2 text-[12px]">The buy is in {r.currency}, the sell in {f.cur}. Profit per container cannot be shown; see the margin below.</p>}
            </section>
          ))}
          {slotOff && <p className="bk-muted text-[12px]">Slot cost is not switched on yet.</p>}
          <RateFoot id={{ nv: id }} parts={parts} mayEdit={!dirty && (mayEdit || parts.closed)} incentive={parts.incentive && ocean ? [{ cur: ocean.currency, n: parts.incentive * n }] : []} onChanged={() => void again()}
            onRaise={() => box.current?.querySelector<HTMLInputElement>('input[data-rate=rebate]')?.focus()} />
          <div className="space-y-2 border-t pt-3" style={line}>{group('sell', 'Other sell')}{group('buy', 'Other buy')}</div>
          {why && <p className="text-[12px] font-semibold text-warn" role="status">{why}</p>}
          {asking && newBuys.length > 0 ? <LockAsk buys={newBuys.map((r) => ({ type: r.boxType, cur: r.currency, buy: r.rate }))} busy={busy} onYes={() => void save()} onNo={() => setAsking(false)} />
            : dirty && mayEdit && <div className="flex gap-2">
              <button type="submit" className="bk-btn bk-btn-primary min-w-[7rem] justify-center" disabled={!!half || busy} data-testid="nv-rates-save">{busy ? 'Saving…' : 'Save'}</button>
              <button type="button" className="bk-btn" disabled={busy} onClick={() => { setMsg(null); void load() }}>Cancel</button>
            </div>}
          {msg && <p className={`text-[12px] ${msg.ok ? 'bk-muted' : 'text-er'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
          {bad && <p className="text-[12px] text-er" role="alert">{bad}</p>}
          {cost.length > 0 && <div className="border-t pt-3" style={line} data-testid="nv-rates-totals">
            <p className="bk-muted mb-1.5 text-[12px]">Total for {counts.map((c) => `${c.boxes} × ${c.boxType}`).join(', ') || 'the booking'}</p>
            <dl className="rc"><div className="rc-grid">
              {figure('Total sell', sums(sell), 'amt-sell')}
              {figure('Slot cost', sums(slot), 'amt-buy')}
              {figure('Other buy', sums(other), 'amt-buy', 'None')}
              {figure(real.slotSaved ? 'Margin' : 'Margin without slot', `${cost.some((l) => l.currency !== 'USD') ? 'about ' : ''}${cash(Math.round(margin), 'USD')}`, margin < 0 ? 'amt-buy' : 'amt-sell')}
            </div></dl>
            {(cost.some((l) => l.currency !== 'USD') || !!parts.incentive) && <p className="bk-muted mt-2 text-[12px]">{[parts.incentive ? 'Margin leaves the incentive out' : '', cost.some((l) => l.currency !== 'USD') ? 'INR counted at 84 to a USD, as in Costing' : ''].filter(Boolean).join(' · ')}</p>}
            {!real.slotSaved && real.sell > 0 && !slotOff && <p className="mt-1 text-[12px] font-semibold text-warn">No slot cost yet, so the margin is higher than the real one.</p>}
          </div>}
        </form>
        {onMore && <button type="button" className="bk-link mt-3 text-[13px] font-semibold" onClick={onMore}>All costing lines</button>}
      </div>
    </BkCard>
  )
}
