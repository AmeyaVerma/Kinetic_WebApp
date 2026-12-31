import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRight, Search } from 'lucide-react'
import { TryAgain } from '../ui/ReadFailed'
import { supabase } from '../../lib/supabaseClient'
import { KL_SHOW, isKlShow, loadKlList, type KlShow } from '../../lib/klLists'
import { useBackState } from '../../lib/backState'
import { loadBookingStatuses, loadCostLinesOf, type KlCostLine } from '../../pages/kinetic/klBookings'
import { isSlotLine, realMargin, slotBoxCounts, usdEq } from '../../pages/kinetic/klSlotRules'
import { useKlMoney } from '../../lib/klMoney'
import { rateText } from '../../lib/mdRates'
import { profitTone } from '../../lib/profitTone'
import { nvIsDone, nvSearchHit } from '../../pages/kinetic/klNvList'
import { boxLinesOf, boxLinesText } from '../nvocc/nvoccRules'
import { useDataStore } from '../../store/useDataStore'
import type { Booking } from '../../lib/types'
import { Card, OpsPage } from '../ops/ui'
import { Pill } from '../ops/UrgentList'
import { fmtDay, plural } from '../ops/format'
import { DataTable, type Column } from '../ui/DataTable'
import { byEta } from '../../lib/etaOrder'
import { KlNvChip } from './KlNvChip'
import { RatesMissingButton } from '../ops/SimpleBookingFilters'

/**
 * NVOCC bookings on the MD view (C5, S14): one plain list with what is needed at a glance and Rates at the end, like the freight one (SimpleBookings). The booking number opens
 * "Booking at a glance". What is still missing stands beside Rates; that answer comes from a function that refuses everybody but Admins. Nothing is made or changed here.
 */
type Row = { b: Booking; id: string; status: string; boxes: string }
const day = (v: string | null | undefined) => (v ?? '').slice(0, 10)

export function SimpleNvBookings() {
  const [params, setParams] = useSearchParams(), nav = useNavigate()
  const { bookings, fetchBookings, bookingsFailed } = useDataStore()
  const [loaded, setLoaded] = useState(false), [st, setSt] = useState<Map<string, string>>(new Map())
  const [q, setQ] = useBackState('simple-nv.q', ''), [sort, setSort] = useBackState<'newest' | 'etd' | 'eta'>('simple-nv.sort', 'eta')
  const [gaps, setGaps] = useState<Map<string, string[]> | null | undefined>(undefined) // undefined: being read; null: could not be read
  const [missingOnly, setMissingOnly] = useBackState('simple-nv.missing', false) // "Rates missing" (Siddharth, 31 Dec)
  const [ids, setIds] = useState<Set<string> | null | undefined>(null)
  useEffect(() => { void fetchBookings().finally(() => setLoaded(true)) }, [fetchBookings])
  const all = useMemo(() => bookings.filter((b) => b.module === 'nvocc' && !b.demo && !b.isTest && b.dbId), [bookings]), key = all.map((b) => b.dbId).join(',')
  useEffect(() => { if (!key) return; let on = true; void loadBookingStatuses(key.split(',')).then((r) => { if (on) setSt(new Map([...r.map].map(([k, v]) => [k, v.status]))) }, () => undefined); return () => { on = false } }, [key])
  useEffect(() => {
    let on = true
    void Promise.resolve(supabase.rpc('rks_rates_missing')).then(({ data, error }) => { if (on) setGaps(error ? null : new Map(((data as { booking_id: string; missing: string[]; kind?: string }[] | null) ?? []).filter((x) => x.kind === 'nvocc').map((x) => [x.booking_id, x.missing]))) }, () => { if (on) setGaps(null) })
    return () => { on = false }
  }, [])
  // 30 Dec (Siddharth): the list shows each booking's rates, the same sums as the Rates card
  const { seesProfit } = useKlMoney(), [cost, setCost] = useState<Map<string, KlCostLine[]>>(new Map())
  useEffect(() => { if (!key || !seesProfit) return; let on = true; void loadCostLinesOf(key.split(',')).then((m) => { if (on) setCost(m) }, () => undefined); return () => { on = false } }, [key, seesProfit])
  const word = params.get('show'), show: KlShow | null = isKlShow(word) ? word : null, scope = word === 'open' || word === 'hold' ? word : null
  useEffect(() => {
    if (!show) { setIds(null); return }
    let on = true
    setIds(undefined)
    void loadKlList('nvocc', show).then((s) => { if (on) setIds(s) }, () => { if (on) setIds(null) })
    return () => { on = false }
  }, [show])
  const matched = useMemo(() => {
    const out = all.map((b): Row => ({ b, id: b.dbId as string, status: b.cancelled ? 'Cancelled' : st.get(b.dbId as string) ?? '', boxes: boxLinesText(boxLinesOf(b)) }))
      .filter((r) => (!show || (!!ids && ids.has(r.id))) && (!scope || (scope === 'hold' ? r.status === 'Hold' : !nvIsDone(r.status))))
      .filter((r) => nvSearchHit([r.b.bookingRef, r.b.hblNo, r.b.mblNo, r.b.bookingPartyName, r.b.shipper, r.b.consignee, r.b.vesselName, r.b.shippingLine, r.b.pol, r.b.pod, r.b.customerReference, ...(r.b.containerNos ?? [])], q))
    const no = (a: Row, b: Row) => b.b.bookingRef.localeCompare(a.b.bookingRef, undefined, { numeric: true })
    if (sort === 'eta') return byEta(out.sort(no), (r) => r.b.eta)
    return out.sort(sort === 'newest' ? no : (a, b) => (day(a.b[sort]) || '9999').localeCompare(day(b.b[sort]) || '9999') || no(a, b))
  }, [all, st, show, ids, scope, q, sort])
  const lacks = (r: Row) => !!gaps?.get(r.id)?.some((x) => !/collect|terms/i.test(x)), rows = missingOnly && gaps ? matched.filter(lacks) : matched
  const rates = useCallback((r: Row) => <Link className="ops-btn no-underline" onClick={(e) => e.stopPropagation()} aria-label={`Rates for ${r.b.bookingRef}`} to={`/nvocc/${r.id}?full=1&tab=rates`}>Rates</Link>, [])
  const gap = (r: Row) => { const m = gaps?.get(r.id); return m?.length ? <span className="flex flex-wrap gap-1">{m.map((x) => <Pill key={x} tone={/collect/i.test(x) ? 'warn' : 'danger'}>{x}</Pill>)}</span> : null }
  const refOf = (r: Row) => <Link to={`/nvocc/${r.id}`} className="mono inline-flex min-h-6 items-center font-semibold text-link hover:underline">{r.b.bookingRef}</Link>
  const place = (d: string | null | undefined, port: string | null | undefined) => <><span className="block whitespace-nowrap tabular-nums">{fmtDay(d ?? null) || '—'}</span><span className="ops-cap block">{port || '—'}</span></>
  const sumOf = (l: KlCostLine[]) => ['USD', 'INR'].flatMap((cur) => { const x = l.filter((y) => y.currency === cur); return x.length ? [{ cur, n: x.reduce((a, y) => a + y.amount, 0) }] : [] })
  const figures = (r: Row) => {
    const l = cost.get(r.id) ?? [], buy = l.filter((x) => x.type === 'buy'), m = realMargin(l, usdEq, slotBoxCounts(r.b).reduce((a, c) => a + c.boxes, 0))
    return { sell: sumOf(l.filter((x) => x.type === 'sell')), slot: sumOf(buy.filter((x) => isSlotLine(x.name))), other: sumOf(buy.filter((x) => !isSlotLine(x.name))), margin: m.sell > 0 && m.slotSaved ? [{ cur: 'USD', n: Math.round(m.margin) }] : [] }
  }
  type Fig = keyof ReturnType<typeof figures>
  const FIGS: { key: Fig; label: string }[] = seesProfit ? [{ key: 'sell', label: 'Sell' }, { key: 'slot', label: 'Slot cost' }, { key: 'other', label: 'Other buy' }, { key: 'margin', label: 'Margin' }] : []
  const figure = (r: Row, k: Fig) => { const l = figures(r)[k]; return l.length ? <span className={`block whitespace-nowrap font-semibold tabular-nums ${k === 'margin' ? profitTone(l[0].n) : k === 'sell' ? 'amt-sell' : 'amt-buy'}`}>{rateText(l)}</span> : <span className="text-text-muted">—</span> }
  const columns: Column<Row>[] = [
    { key: 'ref', header: 'Booking', exportAs: ['Booking no.', 'Booking date'], sortValue: (r) => r.b.bookingRef, render: (r) => <>{refOf(r)}<span className="ops-cap block tabular-nums">{fmtDay(r.b.bookingDate || r.b.createdAt || null)}</span></> },
    { key: 'customer', header: 'Customer', sortValue: (r) => r.b.bookingPartyName ?? '', render: (r) => <span className="block">{r.b.bookingPartyName || '—'}</span> },
    { key: 'line', header: 'Line', sortValue: (r) => r.b.shippingLine ?? '', render: (r) => <span className="block">{r.b.shippingLine || '—'}</span> },
    { key: 'boxes', header: 'Containers', render: (r) => <span className="block whitespace-nowrap">{r.boxes || '—'}</span> },
    { key: 'etd', header: 'POL ETD', exportAs: ['POL ETD', 'POL'], sortValue: (r) => day(r.b.etd), render: (r) => place(r.b.etd, r.b.pol) },
    { key: 'eta', header: 'POD ETA', exportAs: ['POD ETA', 'POD'], sortValue: (r) => day(r.b.eta), render: (r) => place(r.b.eta, r.b.finalPlaceOfDischarge || r.b.pod) },
    { key: 'status', header: 'Status', render: (r) => (r.status ? <KlNvChip status={r.status} /> : null) },
    ...FIGS.map((f): Column<Row> => ({ key: f.key, header: f.label, sortValue: (r) => figures(r)[f.key][0]?.n ?? null, render: (r) => figure(r, f.key) })),
    { key: 'rates', header: 'Edit', exportAs: ['Missing'], width: '11rem', render: (r) => <span className="flex flex-wrap items-center gap-1">{rates(r)}{gap(r)}</span> },
  ]
  const phoneCard = (r: Row) => (
    <>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2">{refOf(r)}{r.status && <KlNvChip status={r.status} />}</p>
          <p className="mt-0.5 truncate text-[15px] font-semibold leading-5 text-text">{r.b.bookingPartyName || 'No customer'}</p>
        </div>
        {rates(r)}
      </div>
      <p className="mt-1.5 flex items-center gap-1.5 border-t border-border pt-1.5 text-[13px] text-text-muted"><span className="min-w-0 truncate">{r.b.pol || 'No POL'}</span><ArrowRight size={13} className="shrink-0" aria-hidden="true" /><span className="min-w-0 truncate">{r.b.pod || 'No POD'}</span><span className="ml-auto shrink-0">{r.boxes}</span></p>
      <p className="text-[13px] tabular-nums text-text-muted">ETD {fmtDay(r.b.etd ?? null) || '—'} · ETA {fmtDay(r.b.eta ?? null) || '—'}</p>
      {cost.has(r.id) && FIGS.length > 0 && <div className="keep-grid mt-1.5 grid grid-cols-4 gap-x-3 border-t border-border pt-1.5 text-[12.5px]">{FIGS.map((f) => <div key={f.key} className="min-w-0"><span className="block text-[11px] text-text-muted">{f.label}</span>{figure(r, f.key)}</div>)}</div>}
      {gap(r) && <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[12px] text-text-muted">Missing: {gap(r)}</div>}
    </>
  )
  const title = show ? KL_SHOW[show].title : scope === 'open' ? 'Open bookings' : scope === 'hold' ? 'On hold' : ''
  return (
    <OpsPage title="NVOCC bookings" actions={<Link className="ops-btn no-underline" to="/nvocc?full=1">Full list</Link>}>
      <div className="flex flex-wrap gap-2">
        <label className="relative block min-w-0 flex-1">
          <Search size={17} className="pointer-events-none absolute left-4 top-1/2 z-10 -translate-y-1/2 text-text-muted" aria-hidden="true" />
          <input type="search" aria-label="Search NVOCC bookings" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Booking, BL, customer, consignee, vessel or port"
            className="h-12 w-full rounded-card border border-border bg-surface pl-11 pr-4 text-[15px] text-text shadow-card placeholder:text-text-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent" />
        </label>
<<<<<<< HEAD
        <select aria-label="Sort" className="ops-input !h-12 shrink-0" value={sort} onChange={(e) => setSort(e.target.value as 'newest' | 'etd' | 'eta')}><option value="eta">POD ETA, soonest</option><option value="etd">ETD, soonest</option><option value="newest">Newest first</option></select>
        <RatesMissingButton on={missingOnly} n={gaps ? matched.filter(lacks).length : null} set={setMissingOnly} className="!h-12 max-md:w-full" />
=======
        <select aria-label="Sort" className="ops-input !h-12 shrink-0" value={sort} onChange={(e) => setSort(e.target.value as 'newest' | 'etd' | 'eta')}><option value="newest">Newest first</option><option value="etd">ETD, soonest</option><option value="eta">ETA, soonest</option></select>
        <RatesMissingButton on={missingOnly} n={gaps ? matched.filter(lacks).length : null} set={setMissingOnly} className="!h-12 max-md:w-full max-md:justify-center" />
>>>>>>> kr/138-md-menu
      </div>
      {missingOnly && gaps === null && <p className="ops-err">Which bookings miss a rate could not be read just now, so all bookings show. Reload to try again.</p>}
      {title && <p className="ops-note flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="simple-scope">{ids === null && show ? 'This list could not be read just now.' : `Showing: ${title} (${rows.length})`}<button type="button" className="ops-link ml-auto min-h-6" onClick={() => setParams({}, { replace: true })}>Show all bookings</button></p>}
      {!title && loaded && !(!all.length && bookingsFailed) && <p className="ops-cap px-1">{plural(rows.length, 'booking')}</p>}
      <Card className="max-md:!overflow-visible max-md:!rounded-none max-md:!border-0 max-md:!bg-transparent max-md:!shadow-none max-md:before:hidden max-md:after:hidden max-md:![backdrop-filter:none]">
        <DataTable<Row> screen="simple-nv-bookings" pageSize={50} phoneCards phoneCard={phoneCard} loading={!loaded || (!!show && ids === undefined) || (missingOnly && gaps === undefined)} rows={rows} rowKey={(r) => r.id} columns={columns} onRowClick={(r) => nav(`/nvocc/${r.id}`)}
          empty={!all.length && bookingsFailed ? { title: 'The bookings could not be read just now.', hint: 'This page tries again by itself.', action: <TryAgain again={fetchBookings} /> } : { title: missingOnly && gaps ? 'No rates missing' : q.trim() ? 'No booking matches' : 'No bookings here', hint: q.trim() ? 'Check the number, or try part of a name.' : undefined }} />
      </Card>
    </OpsPage>
  )
}
