import { Lock } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Select, TextInput } from '../ui/Field'
import { AMT } from '../../lib/amountTone'
import { profitTone } from '../../lib/profitTone'
import { finalSell, payableToLine } from '../../lib/rebate'
import { markIncentivePaid, overText, paidText, undoIncentivePaid, type BookingId, type RateParts } from '../../lib/rateParts'
import './rates.css'

/**
 * The Rates card of January change 1, one for RKS, Kinetic freight and Kinetic NVOCC. Ocean freight + incentive = final sell; buy is typed once and then locked;
 * payable to line = buy + rebate and freight profit = ocean freight − buy are worked out; ancillary profit is typed only when one was made.
 */
export interface RateFigures { ocean: number | null; incentive: number | null; buy: number | null; rebate: number | null }
export type RateBoxKey = keyof RateFigures | 'ancillary'
export const fig = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const sign = (cur: string) => (cur === 'INR' ? '₹' : 'USD ')
const cash = (n: number, cur: string) => `${n < 0 ? '−' : ''}${sign(cur)}${fig(Math.abs(n))}`
/** A 20' is one TEU; every other size says per container. */
export const unitOf = (type: string) => (/^20/.test(type) ? 'TEU' : 'container')
/** Freight profit of one container: the incentive is never in it. */
export const freightProfit = (f: RateFigures): number | null => (f.ocean && f.buy ? Math.round((f.ocean - f.buy) * 100) / 100 : null)

function Box({ label, hint, children }: { label: string; hint: ReactNode; children: ReactNode }) {
  return <label className="rc-box"><span className="l">{label}</span>{children}<span className="h">{hint}</span></label>
}
function Fixed({ value, tone = '', lock, testid }: { value: number | null; tone?: string; lock?: boolean; testid?: string }) {
  return <span className={`rc-fix ${value === null ? '' : tone}`} data-testid={testid}>{value === null ? '—' : fig(value)}{lock && <Lock size={13} aria-label="Locked" />}</span>
}
/** Sell stands first and largest (siddharth, 2 Jan): it is the first thing to put in. */
function Step({ title, sell, note, children }: { title: string; sell?: boolean; note?: string | null; children: ReactNode }) {
  return (
    <div role="group" aria-label={title} className={`rc-step ${sell ? 'sell' : ''}`}>
      <p className="rc-head"><b>{title}</b>{note && <span className="bk-chip bk-chip-customs" data-testid="sell-first">{note}</span>}</p>
      <div className="rc-three">{children}</div>
    </div>
  )
}

export function RateBoxes({ type, qty, currency, f, buyLocked, buyBy, sellLock, mayEdit, rebateHint, first, ancillary, incentivePaid, mixed, onType }: {
  type: string; qty: number; currency: string; f: RateFigures; /** the buy is saved: nobody changes it */ buyLocked: boolean; buyBy?: string | null; /** the Tax Invoice issued with this final sell: nobody changes it */ sellLock?: string | null; mayEdit: boolean
  rebateHint?: string; /** the first box takes the cursor */ first?: boolean
  /** one amount for the booking, so it stands with the first container type only */ ancillary?: { value: number | null; cur: string }
  incentivePaid?: boolean; /** buy and sell in two currencies: no profit per container */ mixed?: boolean; onType: (k: RateBoxKey, v: number | null) => void
}) {
  const unit = unitOf(type), profit = mixed ? null : freightProfit(f), [minus, setMinus] = useState('')
  const box = (k: RateBoxKey, name: string, value: number | null, tone: string, off = false) => (
    <TextInput type="number" inputMode="decimal" min={0} step="any" autoFocus={first && k === 'ocean'} aria-label={`${name} per ${type}`} data-rate={k} className={tone} disabled={!mayEdit || off} value={value ?? ''} placeholder="—"
      onChange={(e) => { const v = e.target.value; setMinus(Number(v) < 0 ? k : ''); onType(k, v === '' ? null : Math.max(0, +v)) }} />
  )
  const no = (k: RateBoxKey, hint: ReactNode) => (minus === k ? <b className="text-er" role="alert">Not below zero</b> : hint)
  return (
    <div className="bk-colours rc rc-steps" data-testid="rate-boxes">
      <Step title="Sell" sell note={f.ocean || sellLock ? null : 'Put this in first'}>
        {sellLock ? <Box label="Ocean freight" hint="Final sell − incentive"><Fixed value={f.ocean} tone={AMT.sell} lock testid="ocean-locked" /></Box>
          : <Box label="Ocean freight" hint={no('ocean', `Per ${unit}`)}>{box('ocean', 'Ocean freight', f.ocean, AMT.sell)}</Box>}
        <Box label="Incentive" hint={no('incentive', incentivePaid ? 'Marked as paid' : 'Admins only')}>{box('incentive', 'Incentive', f.incentive, AMT.incentive, incentivePaid)}</Box>
        <Box label="Final sell" hint={sellLock ? `Locked by ${sellLock}` : 'Ocean freight + incentive'}><Fixed value={finalSell(f.ocean, f.incentive)} tone={AMT.sell} lock={!!sellLock} testid="final-sell" /></Box>
        {sellLock && <p className="rc-locked" data-testid="sell-locked">Tax Invoice {sellLock} is issued with this final sell, so nobody can change it. It opens again only when that Tax Invoice is credited in full.</p>}
      </Step>
      <Step title="Buy">
        {buyLocked ? <Box label="Buy" hint={`${buyBy ? `Entered by ${buyBy} · l` : 'L'}ocked`}><Fixed value={f.buy} tone={AMT.buy} lock testid="buy-locked" /></Box>
          : <Box label="Buy" hint={no('buy', 'Entered once, then locked')}>{box('buy', 'Buy', f.buy, AMT.buy)}</Box>}
        <Box label="Rebate" hint={no('rebate', rebateHint ?? 'Agent’s credit, on the agent SOA')}>{box('rebate', 'Rebate', f.rebate, AMT.rebate)}</Box>
        <Box label="Payable to line" hint="Buy + rebate · worked out"><Fixed value={payableToLine(f.buy, f.rebate)} tone={AMT.paid} testid="payable" /></Box>
      </Step>
      <Step title="Profit">
        <Box label={`Freight profit per ${unit}`} hint={profit === null ? 'Ocean freight − buy' : `${cash(profit * qty, currency)} on ${qty} ${unit}${qty === 1 ? '' : 's'}`}><Fixed value={profit} tone={profitTone(profit)} testid="freight-profit" /></Box>
        {ancillary && <Box label="Ancillary profit" hint={no('ancillary', `Typed only when one was made, ${ancillary.cur === 'INR' ? '₹, ' : ''}for the whole booking`)}>{box('ancillary', 'Ancillary profit', ancillary.value, '')}</Box>}
      </Step>
    </div>
  )
}

/** Before the first save of a buy the card repeats it; after that nobody can change it. */
export function LockAsk({ buys, busy, onYes, onNo }: { buys: { type: string; cur: string; buy: number }[]; busy: boolean; onYes: () => void; onNo: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }) }, [])
  return (
    <div ref={box} className="bk-colours bk-note bk-note-warn !p-3 text-[13px]" role="alertdialog" aria-label="Save and lock the buy" data-testid="lock-ask">
      <p>Buy will be saved as {buys.map((b, i) => <span key={b.type}>{i > 0 && ' and '}<b>{cash(b.buy, b.cur)} per {unitOf(b.type)}</b>{buys.length > 1 && ` (${b.type})`}</span>)}. It cannot be changed after this, by anyone.</p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <button type="button" className="bk-btn bk-btn-primary" disabled={busy} onClick={onYes}>{busy ? 'Saving…' : 'Save and lock'}</button>
        <button type="button" className="bk-btn" disabled={busy} onClick={onNo}>Go back</button>
      </div>
    </div>
  )
}

/** Under the boxes: the line's bill above buy + rebate, and the incentive with its paid mark. */
export function RateFoot({ id, parts, incentive, mayEdit, onRaise, onChanged }: { id: BookingId; parts: RateParts; /** saved incentive, all containers, by currency */ incentive: { cur: string; n: number }[]; mayEdit: boolean; onRaise: () => void; onChanged: () => void }) {
  const [form, setForm] = useState<{ on: string; how: string } | null>(null), [busy, setBusy] = useState(false), [bad, setBad] = useState('')
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  const run = async (f: () => Promise<string | null>) => { setBusy(true); setBad(''); const e = await f(); setBusy(false); if (e) setBad(e); else { setForm(null); onChanged() } }
  if (!parts.on) return null
  const o = parts.over
  return (
    <>
      {o && <p className="bk-note bk-note-danger !p-3 text-[13px]" role="alert" data-testid="line-over">{overText(o)} {mayEdit && <button type="button" className="inline !min-h-0 !p-0 font-bold underline-offset-2 hover:underline" onClick={onRaise}>Raise the rebate ›</button>}</p>}
      {(incentive.length > 0 || parts.paid) && (
        <div className="border-t pt-3" style={{ borderColor: 'var(--bk-row)' }} data-testid="incentive-row">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <div className="min-w-0 flex-1 basis-[12rem]">
              <p className="text-[13px] font-semibold">Incentive to {parts.customer}: {parts.paid ? cash(Number(parts.paid.amount), parts.paid.currency) : incentive.map((x) => cash(x.n, x.cur)).join(' + ')}</p>
              <p className="bk-muted text-[12px]">{parts.paid ? paidText(parts.paid) : parts.closed ? 'Not paid yet' : 'Can be marked as paid only after the booking is closed'}</p>
            </div>
            {mayEdit && (parts.paid ? <button type="button" className="bk-btn bk-btn-sm" disabled={busy} onClick={() => { if (window.confirm('Take the Incentive paid mark back?')) void run(() => undoIncentivePaid(parts.paid!.id)) }}>Undo</button>
              : !form && <button type="button" className="bk-btn bk-btn-sm" disabled={!parts.closed} onClick={() => setForm({ on: today, how: '' })}>Mark as paid</button>)}
          </div>
          {form && (
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="text-[12px]">Paid on<TextInput type="date" max={today} value={form.on} onChange={(e) => setForm({ ...form, on: e.target.value })} /></label>
              <label className="text-[12px]">As<Select value={form.how} onChange={(e) => setForm({ ...form, how: e.target.value })}><option value="">Choose</option><option>Credit note</option><option>Commission expense</option></Select></label>
              <button type="button" className="bk-btn bk-btn-primary" disabled={busy || !form.on || !form.how} onClick={() => void run(() => markIncentivePaid(id, form.on, form.how))}>{busy ? 'Saving…' : 'Mark as paid'}</button>
              <button type="button" className="bk-btn" disabled={busy} onClick={() => setForm(null)}>Cancel</button>
            </div>
          )}
          {bad && <p className="mt-1 text-[12px] text-er" role="alert">{bad}</p>}
        </div>
      )}
    </>
  )
}
