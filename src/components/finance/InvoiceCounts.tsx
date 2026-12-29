import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import type { Booking, FfShipment } from '../../lib/types'
import { StatCard } from '../ui/StatCard'
import { amountIn, todayIst, useIsAdmin } from './shared'
import { loadSteps, loadTicks, type Step, type TickMap } from '../ops/data'
import { HeroRoute } from '../ui/rksCards'
import { InHero } from '../ui/heroSlot'
import { useCompanyKind } from '../../lib/company'
import { useFeature } from '../../lib/features'
import { useNoZoho } from '../../lib/zohoState'
import { KL_UNBILLED_RULE, loadUnbilled, missingWord, UNBILLED_RULE, type Unbilled } from '../../lib/unbilled'

/**
 * Screen 17, the four count cards: unbilled, raised this month, overdue, waiting for Zoho.
 * Admin and Accounts (ticked) see the amount under each count; everyone else sees counts only.
 * Test records are never counted. Amounts are per currency, never added across currencies.
 *
 * #93 Unbilled = live bookings (not test, not cancelled) with no Tax Invoice yet, counted only once the booking has passed
 * the lifecycle step chosen on the card (one step for imports, one for exports; kept in this browser). With no step chosen
 * every booking without a Tax Invoice counts. A Proforma does not bill a booking.
 */
interface Inv { id: string; type: string; doc_kind: string; status: string; invoice_date: string; due_date?: string | null; currency: string; grand_total: number | null; ff_shipment_id: string | null; booking_id?: string | null; zoho_invoice_id: string | null; locked_at?: string | null; is_test: boolean }

const byCur = (rows: { currency: string; v: number }[]) => {
  const o: Record<string, number> = {}
  for (const r of rows) o[r.currency] = (o[r.currency] ?? 0) + r.v
  return Object.entries(o).sort().map(([c, v]) => amountIn(c, v, 0)).join(' · ')
}

const STEP_KEY = 'rks.unbilled.step'
type StepPick = { Import: string; Export: string }
const readPick = (): StepPick => {
  try { const v = JSON.parse(localStorage.getItem(STEP_KEY) ?? '{}') as Partial<StepPick>; return { Import: v.Import ?? '', Export: v.Export ?? '' } } catch { return { Import: '', Export: '' } }
}

/** True when the booking has passed (ticked) the chosen step for its direction, or no step is chosen for that direction. */
export function pastStep(f: Pick<FfShipment, 'bookingType' | 'dbId'>, pick: StepPick, steps: Step[], ticks: TickMap): boolean {
  const dir = f.bookingType === 'Export' ? 'Export' : 'Import'
  const name = pick[dir]
  if (!name) return true
  const ids = steps.filter((s) => s.direction.toLowerCase() === dir.toLowerCase() && s.name === name).map((s) => s.id)
  if (!ids.length) return true
  const done = ticks.get(String(f.dbId))
  return !!done && ids.some((id) => done.has(id))
}

/** Final decisions (14 Dec): clicking a tile filters the Invoicing list. Unbilled opens its own list of bookings (they have no invoice to filter). */
export type CountTile = 'unbilled' | 'raised' | 'overdue' | 'waiting'

/**
 * Sweep item 9 (Kinetic only, nvoccBookings given): NVOCC bookings with no Tax Invoice are counted beside the freight jobs, the step
 * chooser is not offered (NVOCC has no freight lifecycle step), and an empty Waiting for Zoho says nothing was issued.
 */
export function InvoiceCounts({ invoices, ffShipments, nvoccBookings, active = null, onPick, route = false, late = null }: { invoices: unknown[]; /** RKS: the overdue ones by the one rule, unpaid proformas too, with what is left on each (overdueHere) */ late?: Map<string, number> | null; ffShipments: FfShipment[]; nvoccBookings?: Booking[]; active?: CountTile | null; onPick?: (t: CountTile | null) => void; route?: boolean }) {
  const withNvocc = !!nvoccBookings
  const rks = useCompanyKind() === 'rks', one = useFeature('unbilled_one_list')
  const admin = useIsAdmin()
  const access = useAccess()
  const money = admin || access.can('acc.amounts.view') || access.can('acc.ageing.view')
  const rows = invoices as Inv[]
  const [priced, setPriced] = useState<Map<string, { currency: string; v: number }[]>>(new Map())
  const noZoho = useNoZoho()
  const [steps, setSteps] = useState<Step[]>([])
  const [ticks, setTicks] = useState<TickMap>(new Map())
  const [savedPick, setPick] = useState<StepPick>(readPick)
  const pick: StepPick = withNvocc || rks ? { Import: '', Export: '' } : savedPick
  const [choosing, setChoosing] = useState(false)
  // F63 (RKS): the same bookings Home counts, from the database; the "count from a step" choice stays with the other companies
  const [shared, setShared] = useState<Unbilled[] | null | undefined>(undefined)
  useEffect(() => { if (!one) return; let live = true; void loadUnbilled().then((r) => { if (live) setShared(r) }); return () => { live = false } }, [one, invoices])
  const why = useMemo(() => new Map((shared ?? []).map((u) => [u.booking_id, missingWord(u)])), [shared])

  // Sell amounts for the unbilled line. The rate lines are Admin / Accounts only; others get no rows and see the count alone.
  useEffect(() => {
    if (!money) return
    let live = true
    void Promise.resolve(supabase.from('ff_rate_lines').select('ff_shipment_id, currency, quantity, sell_rate').limit(5000)).then(({ data }) => {
      if (!live) return
      const m = new Map<string, { currency: string; v: number }[]>()
      for (const r of (data as { ff_shipment_id: string; currency: string; quantity: number; sell_rate: number }[]) ?? []) {
        const a = m.get(r.ff_shipment_id) ?? []
        a.push({ currency: r.currency, v: Number(r.quantity) * Number(r.sell_rate) })
        m.set(r.ff_shipment_id, a)
      }
      setPriced(m)
    })
    return () => { live = false }
  }, [money])

  useEffect(() => { let live = true; void loadSteps().then((s) => { if (live) setSteps(s) }); return () => { live = false } }, [])

  // Ticks only matter once a step is chosen; read them once per set of bookings (ids joined so the effect stays stable).
  const liveShips = useMemo(() => ffShipments.filter((f) => !f.isTest && !!f.dbId && f.workflowStatus !== 'Cancelled'), [ffShipments])
  const idKey = useMemo(() => liveShips.map((f) => f.dbId).join(','), [liveShips])
  const needTicks = !!(pick.Import || pick.Export)
  useEffect(() => {
    if (!needTicks || !idKey) return
    let live = true
    void loadTicks(idKey.split(',')).then((t) => { if (live) setTicks(t) })
    return () => { live = false }
  }, [idKey, needTicks])

  const choose = (dir: keyof StepPick, name: string) => {
    const next = { ...savedPick, [dir]: name }
    setPick(next)
    try { localStorage.setItem(STEP_KEY, JSON.stringify(next)) } catch { /* private mode */ }
  }

  const c = useMemo(() => {
    const sales = rows.filter((r) => r.type === 'AR' && !r.is_test && !['Cancelled', 'Void'].includes(r.status))
    const taxed = new Set(sales.filter((r) => r.doc_kind === 'Tax Invoice').map((r) => r.ff_shipment_id).filter(Boolean))
    const ym = todayIst().slice(0, 7)
    const issuedThisMonth = sales.filter((r) => r.invoice_date.startsWith(ym) && r.status !== 'Draft')
    // #94: only Tax Invoices count as raised; Proformas of the month are named on the sub-line instead
    const raised = issuedThisMonth.filter((r) => r.doc_kind === 'Tax Invoice')
    const proformas = issuedThisMonth.filter((r) => r.doc_kind === 'Proforma').length
    const today = todayIst()
    const overdue = late ? sales.filter((r) => late.has(r.id)) : sales.filter((r) => r.status === 'Overdue' || (r.status !== 'Paid' && r.status !== 'Draft' && r.due_date && r.due_date < today))
    // kr/066: overdue ones this person's list does not hold (Kinetic NVOCC): said, never "nothing past due"
    const seen = new Set(rows.map((r) => r.id))
    const oldestDue = overdue.map((r) => r.due_date).filter(Boolean).sort()[0] ?? null
    const oldestDays = oldestDue ? Math.round((Date.parse(today) - Date.parse(oldestDue)) / 86400000) : 0
    const waiting = sales.filter((r) => !r.zoho_invoice_id && !!r.locked_at)
    const issued = sales.filter((r) => !!r.locked_at || (r.status !== 'Draft' && r.doc_kind === 'Tax Invoice')).length
    const own = one && shared ? new Set(shared.map((u) => u.booking_id)) : null
    const unbilledShips = liveShips.filter((f) => (own ? own.has(f.dbId as string) : !taxed.has(f.dbId as string) && pastStep(f, pick, steps, ticks)))
    const taxedBookings = new Set(sales.filter((r) => r.doc_kind === 'Tax Invoice').map((r) => r.booking_id).filter(Boolean))
    const unbilledNvocc = (nvoccBookings ?? []).filter((b) => b.module === 'nvocc' && !b.demo && !b.isTest && !b.cancelled && !!b.dbId && (own ? own.has(b.dbId) : !taxedBookings.has(b.dbId)))
    const unbilledAmt = unbilledShips.flatMap((f) => priced.get(f.dbId as string) ?? [])
    const cur = (r: Inv) => ({ currency: r.currency, v: Number(r.grand_total ?? 0) })
    return {
      unbilled: { n: unbilledShips.length + unbilledNvocc.length, amt: byCur(unbilledAmt), ships: unbilledShips, nvocc: unbilledNvocc },
      raised: { n: raised.length, amt: byCur(raised.map(cur)), proformas },
      overdue: { hidden: late ? [...late.keys()].filter((id) => !seen.has(id)).length : 0, n: overdue.length, amt: byCur(late ? overdue.map((r) => ({ currency: 'INR', v: late.get(r.id) ?? 0 })) : overdue.map(cur)), oldestDays },
      waiting: { n: waiting.length, amt: byCur(waiting.map(cur)), issued },
    }
  }, [rows, liveShips, priced, pick, steps, ticks, nvoccBookings, one, shared, late])

  const stepNames = (dir: string) => Array.from(new Set(steps.filter((s) => s.direction.toLowerCase() === dir.toLowerCase()).map((s) => s.name)))
  const pickLine = withNvocc
    ? `${c.unbilled.ships.length} freight · ${c.unbilled.nvocc.length} NVOCC${one ? ' to invoice, closed ones too' : ', no Tax Invoice yet'}`
    : pick.Import || pick.Export
    ? [pick.Import && `imports past “${pick.Import}”`, pick.Export && `exports past “${pick.Export}”`].filter(Boolean).join(', ')
    : 'no Tax Invoice yet'
  const selCls = 'w-full rounded-input border border-border bg-surface px-2 py-1 text-xs text-text'

  // #94 + final decisions: every card has one sub-line (money users see the amount first, everyone sees the plain-words part)
  const sub = (amt: string, words: string) => [money && amt ? amt : '', words].filter(Boolean).join(' · ') || ' '
  const oneLine = (t: ReactNode) => <span className="block truncate" title={typeof t === 'string' ? t : undefined}>{t}</span>
  // a tile is a button: the first click filters the list, a second click on the same tile clears it
  const Pick = ({ k, children }: { k: CountTile; children: ReactNode }) => (
    <div role="button" tabIndex={0} aria-pressed={active === k} title={active === k ? 'Click again to clear this filter' : 'Click to filter the list'}
      onClick={() => onPick?.(active === k ? null : k)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick?.(active === k ? null : k) } }}
      className={`cursor-pointer rounded-card ${active === k ? 'ring-2 ring-accent' : 'hover:ring-1 hover:ring-accent/50'}`}>{children}</div>
  )
  const Card = ({ k, label, n, amt, words, warn }: { k: CountTile; label: string; n: number; amt: string; words: string; warn?: boolean }) => (
    // card review (20 Dec): the one card style; first click filters the list, a second click clears it
    <StatCard label={label} value={n} tone={warn && n > 0 ? 'danger' : undefined} hint={oneLine(sub(amt, words))} active={active === k} onClick={() => onPick?.(active === k ? null : k)} />
  )
  const toggle = (k: CountTile) => onPick?.(active === k ? null : k)
  // RKS (Ameya, 21 Dec): the Invoicing page's one route card, in the hero: a booking is billed, raised, sent to Zoho, and chased when overdue
  const routeCard = route && (
    <InHero>
      <HeroRoute title="From booking to paid" note="Click a stop to filter the list" testId="invoice-counts" stops={[
        { key: 'unbilled', stage: 'Bill', n: c.unbilled.n, label: 'not billed yet', sub: sub(c.unbilled.amt, withNvocc ? pickLine : rks ? 'sailed or later, no tax invoice' : 'no Tax Invoice yet'), warn: c.unbilled.n > 0, active: active === 'unbilled', onClick: () => toggle('unbilled') },
        { key: 'raised', stage: 'Raise', n: c.raised.n, label: 'raised this month', sub: sub(c.raised.amt, c.raised.proformas ? `${c.raised.proformas} proforma${c.raised.proformas === 1 ? '' : 's'} too` : 'Tax Invoices only'), active: active === 'raised', onClick: () => toggle('raised') },
        { key: 'waiting', stage: 'Zoho', n: c.waiting.n, label: 'waiting for Zoho', sub: c.waiting.n ? 'issued, not sent yet' : noZoho ? 'Zoho is not connected' : c.waiting.issued === 0 ? 'nothing issued yet' : 'all sales invoices are in Zoho', ok: c.waiting.n === 0 && !noZoho, active: active === 'waiting', onClick: () => toggle('waiting') },
        { key: 'overdue', stage: 'Collect', n: c.overdue.n, label: 'overdue', sub: sub(c.overdue.amt, c.overdue.n ? `oldest ${c.overdue.oldestDays} day${c.overdue.oldestDays === 1 ? '' : 's'}` : c.overdue.hidden ? `${c.overdue.hidden} on NVOCC not shown to you` : 'nothing past due'), warn: c.overdue.n > 0, ok: c.overdue.n === 0 && !c.overdue.hidden, active: active === 'overdue', onClick: () => toggle('overdue') },
      ]} />
    </InHero>
  )
  return (
    <div className="space-y-3">
    {routeCard}
    {!route && (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="invoice-counts">
      <div className="relative">
        <Pick k="unbilled"><StatCard label="Unbilled bookings" value={c.unbilled.n} hint={
          <span className="flex items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate" title={pickLine}>{money && c.unbilled.amt ? `${c.unbilled.amt} · ` : ''}{pickLine}</span>
            {!withNvocc && <button type="button" className="shrink-0 text-link hover:underline" onClick={(e) => { e.stopPropagation(); setChoosing((v) => !v) }}>{choosing ? 'Close' : 'Step'}</button>}
          </span>} /></Pick>
        {choosing && !withNvocc && (
          <div className="absolute left-0 right-0 top-full z-20 mt-1 space-y-2 rounded-card border border-border bg-surface p-3 shadow-lg">
            <p className="text-xs text-text-muted">Count a booking as unbilled once this step is ticked and it has no Tax Invoice.</p>
            {(['Import', 'Export'] as const).map((d) => (
              <label key={d} className="block text-xs text-text">{d}s
                <select className={selCls} value={pick[d]} onChange={(e) => choose(d, e.target.value)}>
                  <option value="">Any step (every booking)</option>
                  {stepNames(d).map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            ))}
          </div>
        )}
      </div>
      <Card k="raised" label="Tax invoices raised this month" n={c.raised.n} amt={c.raised.amt}
        words={c.raised.proformas ? `${c.raised.proformas} proforma${c.raised.proformas === 1 ? '' : 's'} also raised` : 'Tax Invoices only; proformas are not counted'} />
      <Card k="overdue" label="Overdue" n={c.overdue.n} amt={c.overdue.amt} warn
        words={c.overdue.n ? `oldest ${c.overdue.oldestDays} day${c.overdue.oldestDays === 1 ? '' : 's'} past due` : 'nothing past its due date'} />
      <Card k="waiting" label="Waiting for Zoho" n={c.waiting.n} amt={c.waiting.amt}
        words={c.waiting.n ? 'issued, not sent to Zoho yet' : noZoho ? 'Zoho is not connected' : c.waiting.issued === 0 ? 'nothing issued yet' : 'all sales invoices are in Zoho'} />
    </div>
    )}
    {active === 'unbilled' && (
      <div className="rounded-card border border-border bg-surface px-4 py-3" data-testid="unbilled-list">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-text">Unbilled bookings ({c.unbilled.n})</p>
          {route && !withNvocc && !rks && <button type="button" className="ml-auto text-xs text-link hover:underline" onClick={() => setChoosing((v) => !v)} title="Count a booking as unbilled once a chosen step is ticked">{choosing ? 'Done' : 'Count from a step'}</button>}
          <button type="button" className="text-xs text-link hover:underline" onClick={() => onPick?.(null)}>Close</button>
        </div>
        {one && <p className="mt-1 text-xs text-text-muted" data-testid="unbilled-rule">{rks ? UNBILLED_RULE : KL_UNBILLED_RULE}</p>}
        {route && choosing && !withNvocc && !rks && (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {(['Import', 'Export'] as const).map((d) => (
              <label key={d} className="block text-xs text-text">{d}s
                <select className={selCls} value={pick[d]} onChange={(e) => choose(d, e.target.value)}>
                  <option value="">Any step (every booking)</option>
                  {stepNames(d).map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            ))}
          </div>
        )}
        {c.unbilled.n === 0 ? <p className="mt-2 text-xs text-text-muted">{rks ? 'Every booking that has sailed has its tax invoice.' : one ? 'Every booking that has sailed or arrived is billed.' : 'Every booking has a Tax Invoice.'}</p> : (
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {c.unbilled.ships.map((f) => (
              <li key={f.id} className="text-xs"><Link to={`/freight/${f.id}?tab=invoicing`} className="font-mono text-link hover:underline">{f.ref}</Link>
                {f.customerName ? <span className="text-text-muted"> · {f.customerName}</span> : null}</li>
            ))}
            {c.unbilled.nvocc.map((b) => (
              <li key={b.id} className="text-xs"><Link to={`/nvocc/${encodeURIComponent(b.bookingRef)}?tab=invoicing`} className="font-mono text-link hover:underline">{b.bookingRef}</Link>
                {b.bookingPartyName ? <span className="text-text-muted"> · {b.bookingPartyName}</span> : null}{why.get(b.dbId ?? '') ? <span className="text-text-muted"> · {why.get(b.dbId ?? '')}</span> : null}</li>
            ))}
          </ul>
        )}
      </div>
    )}
    </div>
  )
}
