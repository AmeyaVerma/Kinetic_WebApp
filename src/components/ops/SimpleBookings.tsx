import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRight, FileSpreadsheet, Search } from 'lucide-react'
import { Card, OpsPage, Skel } from './ui'
import { DataTable, type Column } from '../ui/DataTable'
import { Modal } from '../ui/Modal'
import { AgentRatesSection } from '../ff/AgentRatesSection'
import { arrivingNextDays, arrivingThisWeek, chipOf, isLive, lineBookingPending, loadAtRisk, loadBookings, loadDocsIncomplete, notUpdated7, sailingThisWeek, type OpsBooking } from './data'
import { fmtDay, isoDay, plural } from './format'
import { loadRequestDates, sortNewestFirst } from '../../lib/bookingOrder'
import { NO_FILTERS, SIMPLE_SORTS, bookingDate, countFilters, countsForTeu, filterBookings, findsBooking, monthName, sortBookings, type SimpleFilters, type SimpleSort } from '../../lib/simpleBookings'
import { entrySet, useBackState } from '../../lib/backState'
import { loadBlPending } from '../../lib/blPending'
import { loadReleaseHold } from '../../lib/releaseHold'
import { loadExportBlRelease } from '../../lib/exportBlRelease'
import { readReportIds } from '../reports/ops/openBookings'
import { loadFreightDue } from '../finance/FreightNotRaised'
import { SimpleArrivalSheet } from './SimpleArrivalSheet'
import { useAccess } from '../../lib/access'
import { useKlMdView } from '../../lib/klMd'
import { hasGap, mixOfShip, ratesGap } from '../../lib/mdHome'
import { GapPills } from '../md/GapPills'
import { loadAgentRateRows, type AgentRateRow } from '../../lib/agentRates'
import { RATE_COLUMNS, rateText, rateTotals, type RateKey } from '../../lib/mdRates'
import { AMT } from '../../lib/amountTone'
import { profitTone } from '../../lib/profitTone'
import { useCompanyReport } from './useCompanyReport'
import { FiltersButton, SimpleBookingFilters } from './SimpleBookingFilters'

/**
 * Bookings for a person on the simple view (Siddharth, 22 Dec, for the MD): "his bookings should only have a list of bookings, rows - Booking
 * date, Customer, shipper, line, agent, POL ETD, POD ETA and at last a button for Rates ( he should be able to add/see the existing Buy Sell And
 * incentive), he doesnt need to see anthing else in the bookings". The booking number sits under the date so a row can be told apart.
 * One search box finds a booking by any of its numbers or names. A row does not open anything; Rates is the only button. Nothing
 * else stands over the list: he took the cards off ("no need to show. recent bookings in bookings"). Sort and the filters (SimpleBookingFilters,
 * Siddharth, 22 Dec) work together with the search, and Back returns to the list as it was left.
 *
 * Links from Home and Reports (?view=, ?stage=, ?kpi=report) still open exactly the bookings they counted, and a link to one booking
 * (?booking=, from search, a report or a notification) opens the list on it. Both show a line with a way back to every booking.
 */
type Row = OpsBooking & { bookedOn: string }

const VIEW_LABEL: Record<string, string> = {
  open: 'Open bookings', arriving: 'Arriving, next 15 days', arriving30: 'Arriving, next 30 days', sailing: 'Sailing, next 15 days', line: 'Line booking no. missing', hold: 'On hold', closed: 'Closed', stale: 'Not updated in 7 days',
  risk: 'At risk', docs: 'Documents pending', bl: 'BL pending', release: 'Release BL not received', exprelease: 'Export BL: awaiting customer release',
  freightdue: 'Freight invoices not sent', rates: 'Sell/buy not put in yet',
}
/** The ids a link's list holds, by the same rules the full Bookings list uses. Null = could not be read, so the whole list shows. */
async function idsFor(view: string, rows: OpsBooking[]): Promise<Set<string> | null> {
  const pick = (f: (b: OpsBooking) => boolean) => new Set(rows.filter(f).map((b) => b.id))
  const from = async (p: Promise<{ rows: { ff_id: string }[]; error: string | null }>) => { const r = await p; return r.error ? null : new Set(r.rows.map((x) => x.ff_id)) }
  switch (view) {
    case 'open': return pick(isLive)
    case 'arriving': return pick((b) => arrivingThisWeek(b))
    case 'arriving30': return pick((b) => arrivingNextDays(b, undefined, 30))
    case 'sailing': return pick((b) => sailingThisWeek(b))
    case 'line': return pick(lineBookingPending)
    case 'hold': return pick((b) => b.onHold && !b.closed)
    case 'closed': return pick((b) => b.closed)
    case 'stale': return pick((b) => notUpdated7(b))
    case 'risk': { const m = await loadAtRisk(); return pick((b) => isLive(b) && m.has(b.id)) }
    case 'docs': { const live = rows.filter(isLive); return loadDocsIncomplete(live) }
    case 'bl': return from(loadBlPending())
    case 'release': return from(loadReleaseHold())
    case 'exprelease': return from(loadExportBlRelease())
    case 'freightdue': { const d = await loadFreightDue(); return d && new Set(d.rows.map((r) => r.id)) }
    default: return null
  }
}

export function SimpleBookings() {
  const [params, setParams] = useSearchParams()
  const access = useAccess()
  const [rows, setRows] = useState<Row[] | undefined>(undefined)
  const [err, setErr] = useState('')
  const [q, setQ] = useBackState('simple-bookings.q', '')
  const [filters, setFilters] = useBackState<SimpleFilters>('simple-bookings.filters', NO_FILTERS)
  const [sort, setSort] = useBackState<SimpleSort>('simple-bookings.sort', 'eta')
  const [missingOnly, setMissingOnly] = useBackState('simple-bookings.missing', false) // the MD view's "Rates missing" (Siddharth, 31 Dec)
  const [showFilters, setShowFilters] = useBackState('simple-bookings.showFilters', false) // a phone only; a computer always shows them
  const [tableKey, setTableKey] = useState(0)
  const [rates, setRates] = useState<Row | null>(null)
  const [dirty, setDirty] = useState(false)
  // the MD view at RKS (F125, F160, F161, 25 Dec): a Containers column, what is still missing beside Rates, and the booking number opens
  // "Booking at a glance". Kinetic's too, by its switch md_view.
  const md = useKlMdView()
  const [again, setAgain] = useState(0)
  const report = useCompanyReport(md, again)
  const ships = useMemo(() => new Map((report?.ships ?? []).map((s) => [s.id, s])), [report])
  const gapOf = (id: string) => { const s = ships.get(id); if (!s || s.stage === 'closed') return null; const g = ratesGap(s); return hasGap(g) ? g : null }
  const boxes = (b: Row) => { const s = ships.get(b.id); return s ? mixOfShip(s) : b.containers ? String(b.containers) : '—' }
  // 30 Dec (Siddharth): the list shows the totals of each booking's rates, and a tap on a booking opens it
  const nav = useNavigate(), idKey = report ? report.ships.map((x) => x.id).join(',') : ''
  const [rateRows, setRateRows] = useState<Map<string, AgentRateRow[]>>(new Map())
  useEffect(() => {
    if (!md || !idKey) return
    let on = true
    const all = idKey.split(','), parts = Array.from({ length: Math.ceil(all.length / 80) }, (_, i) => all.slice(i * 80, i * 80 + 80)) // an address holds so many ids
    void Promise.all(parts.map(loadAgentRateRows)).then((r) => { if (!on) return; const m = new Map<string, AgentRateRow[]>(); for (const x of r.flat()) m.set(x.ff_shipment_id, [...(m.get(x.ff_shipment_id) ?? []), x]); setRateRows(m) }, () => undefined)
    return () => { on = false }
  }, [md, idKey, again])
  const totals = useMemo(() => new Map([...rateRows].flatMap(([id, r]) => { const s = ships.get(id); return s ? [[id, rateTotals(s, r)] as const] : [] })), [rateRows, ships])
  const figure = (b: Row, k: RateKey) => { const l = totals.get(b.id)?.t[k]; return l?.length ? <span className={`block whitespace-nowrap font-semibold tabular-nums ${k === 'profit' ? profitTone(l.reduce((a, x) => a + x.n, 0)) : AMT[k]}`}>{rateText(l)}</span> : <span className="text-text-muted">—</span> }
  const figureOf = (b: Row, k: RateKey) => totals.get(b.id)?.t[k][0]?.n ?? null
  const refOf = (b: Row) => (md ? <Link to={`/freight/${b.id}`} className="font-semibold text-link hover:underline">{b.ref}</Link> : b.ref)

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [b, dates] = await Promise.all([loadBookings(), loadRequestDates()])
        if (!live) return
        const withDate = b.map((x) => ({ ...x, bookedOn: bookingDate(dates.get(x.id), x.created), requestDate: dates.get(x.id) ?? null, createdAt: x.created }))
        setRows(sortNewestFirst(withDate))
      } catch (e) { if (live) setErr(e instanceof Error ? e.message : String(e)) }
    })()
    return () => { live = false }
  }, [])

  // where the person came from: one booking, or a list a number on Home or Reports counted
  const one = params.get('booking')
  const stage = params.get('stage')
  const customer = params.get('customer') // from TEUs per customer on MNR: the bookings it counted for that customer, of one month or overall
  const month = params.get('month') ?? ''
  const view = params.get('kpi') === 'report' ? 'report' : params.get('view') ?? ''
  const [ids, setIds] = useState<Set<string> | null>(null)
  useEffect(() => {
    setIds(null)
    if (!rows || one) return
    if (view === 'report') { setIds(new Set(readReportIds()?.ids ?? [])); return }
    if (!VIEW_LABEL[view]) return
    if (view === 'rates') { if (md && report) setIds(new Set(report.open.filter((s) => !s.hold && hasGap(ratesGap(s))).map((s) => s.id))); return }
    let live = true
    void idsFor(view, rows).then((s) => { if (live) setIds(s) }, () => undefined)
    return () => { live = false }
  }, [rows, view, one, md, report])
  // what is missing comes from the Company report: until it is read the list waits, so the whole list never stands there as if all were missing
  const ratesView = md && view === 'rates' && !one, missOn = md && missingOnly, waitRates = (ratesView || missOn) && !!rows && report === undefined, noRates = (ratesView || missOn) && report === null
  const scoped = useMemo(() => {
    let out = rows ?? []
    if (one) { const hit = out.filter((b) => b.id === one || b.ref === one); return hit }
    if (ids) out = out.filter((b) => ids.has(b.id))
    if (stage) out = out.filter((b) => isLive(b) && chipOf(b).kind === stage)
    if (customer !== null) out = out.filter((b) => b.customerKey === customer && countsForTeu({ cancelled: b.cancelled, month: isoDay(b.bookedOn)?.slice(0, 7) ?? '' }, month))
    return out
  }, [rows, one, ids, stage, customer, month])
  const found = useMemo(() => scoped.filter((b) => findsBooking(b, q)), [scoped, q])
  // the red labels beside Rates (buy or sell); a booking that misses only its freight terms has its rates
  const lacking = new Set(found.filter((b) => { const g = gapOf(b.id); return !!g && (g.buy || g.sell) }).map((b) => b.id)), byMissing = missOn && !!report
  const pool = byMissing ? found.filter((b) => lacking.has(b.id)) : found
  const list = sortBookings(filterBookings(pool, filters), sort)
  const nFilters = countFilters(filters) + (missOn ? 1 : 0)
  const clearFilters = () => { setFilters(NO_FILTERS); setMissingOnly(false) }
  const pickFilters = (f: SimpleFilters) => { setFilters(f); if (one) setParams({}, { replace: true }) }
  // a heading pressed on a computer sorts over this, so a pick here lets go of the heading first
  const pickSort = (v: SimpleSort) => { entrySet('sort.simple-bookings', null); setTableKey((k) => k + 1); setSort(v) }
  const scopeText = !rows ? '' : one ? (scoped.length ? `Showing booking ${scoped[0].ref}` : 'That booking is not on this list')
    : ids ? `Showing: ${view === 'report' ? readReportIds()?.label ?? 'From Reports' : VIEW_LABEL[view]}` : stage ? 'Showing the bookings at one stage'
      : customer !== null ? `Showing: bookings of ${scoped[0]?.customer || 'this customer'}${month ? `, ${monthName(month)}` : ''}` : ''
  const showAll = () => { setParams({}, { replace: true }); setQ(''); clearFilters() }

  const open = (b: Row) => { setDirty(false); setRates(b) }
  const close = useCallback(() => {
    if (dirty && !window.confirm('Close without saving the rates you changed?')) return
    setRates(null); setDirty(false); if (md) setAgain((n) => n + 1)
  }, [dirty, md])

  const place = (day: string | null, port: string) => <><span className="block whitespace-nowrap tabular-nums">{fmtDay(day)}</span><span className="ops-cap block">{port || '—'}</span></>
  const text = (v: string) => <span className="block" title={v || undefined}>{v || '—'}</span>
  const columns: Column<Row>[] = [
    { key: 'booked', header: 'Booking date', exportAs: ['Booking date', 'Booking no.'], sortValue: (b) => isoDay(b.bookedOn), render: (b) => <>
      <span className="block whitespace-nowrap tabular-nums">{fmtDay(b.bookedOn)}</span>
      <span className="ops-cap mono block font-normal">{refOf(b)}{b.cancelled ? ' · Cancelled' : ''}</span></> },
    { key: 'customer', header: 'Customer', sortValue: (b) => b.customer, render: (b) => text(b.customer) },
    ...(md ? [{ key: 'line', header: 'Line, agent', exportAs: ['Line', 'Agent'], sortValue: (b: Row) => b.line, render: (b: Row) => <>{text(b.line)}<span className="ops-cap block">{b.agent || 'No agent'}</span></> }] : [
    { key: 'shipper', header: 'Shipper', sortValue: (b: Row) => b.shipper, render: (b: Row) => text(b.shipper) },
    { key: 'line', header: 'Line', sortValue: (b: Row) => b.line, render: (b: Row) => text(b.line) },
    { key: 'agent', header: 'Agent', sortValue: (b: Row) => b.agent, render: (b: Row) => text(b.agent) }]),
    ...(md ? [{ key: 'boxes', header: 'Containers', sortValue: (b: Row) => b.containers, render: (b: Row) => <span className="block whitespace-nowrap">{boxes(b)}</span> }] : []),
    { key: 'etd', header: 'POL ETD', exportAs: ['POL ETD', 'POL'], sortValue: (b) => isoDay(b.etd), render: (b) => place(b.etd, b.pol) },
    { key: 'eta', header: 'POD ETA', exportAs: ['POD ETA', 'POD'], sortValue: (b) => isoDay(b.eta), render: (b) => place(b.eta, b.pod) },
    ...(md ? RATE_COLUMNS.map((c): Column<Row> => ({ key: c.key, header: c.label, sortValue: (b) => figureOf(b, c.key), render: (b) => figure(b, c.key) })) : []),
    { key: 'rates', header: md ? 'Edit' : 'Rates', exportAs: ['Missing'], width: md ? '11rem' : '6rem', render: (b) => { const gap = gapOf(b.id); return <span className="flex flex-wrap items-center gap-1"><button type="button" className="ops-btn" aria-label={`Rates for ${b.ref}`} onClick={(e) => { e.stopPropagation(); open(b) }}>Rates</button>{gap && <GapPills gap={gap} />}</span> } },
  ]

  // a phone (Siddharth, 22 Dec: "you can make the mobile version a little more organised"): one short card per booking
  const stop = (what: string, day: string | null, port: string, end = false) => (
    <div className={`min-w-0 flex-1 basis-0 ${end ? 'text-right' : ''}`}>
      <p className="truncate text-[12px] leading-4 text-text-muted">{port || '—'}</p>
      <p className="whitespace-nowrap text-[13.5px] font-semibold leading-5 tabular-nums text-text"><span className="mr-1 text-[11px] font-medium text-text-muted">{what}</span>{fmtDay(day)}</p>
    </div>
  )
  const phoneCard = (b: Row) => (
    <>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12px] leading-4 text-text-muted"><span className="mono font-semibold text-text">{refOf(b)}</span><span className="ml-2 tabular-nums">{fmtDay(b.bookedOn)}</span>{b.cancelled && <span className="ml-2 font-semibold text-danger">Cancelled</span>}</p>
          <p className="mt-1 truncate text-[15px] font-semibold leading-5 text-text">{b.customer || '—'}</p>
          <p className="truncate text-[12.5px] leading-[18px] text-text-muted">Shipper: <span className="text-text">{b.shipper || '—'}</span></p>
        </div>
        <button type="button" className="ops-btn shrink-0" aria-label={`Rates for ${b.ref}`} onClick={(e) => { e.stopPropagation(); open(b) }}>Rates</button>
      </div>
      <div className="mt-2 flex items-center gap-2 border-t border-border pt-2">
        {stop('ETD', b.etd, b.pol)}<ArrowRight size={14} className="shrink-0 text-text-muted" aria-hidden="true" />{stop('ETA', b.eta, b.pod, true)}
      </div>
      <p className="mt-1.5 truncate text-[12px] leading-4 text-text-muted">{md && `${boxes(b)} · `}{b.line || 'No line'} · {b.agent || 'No agent'}</p>
      {md && totals.has(b.id) && <div className="keep-grid mt-1.5 grid grid-cols-3 gap-x-3 gap-y-1 border-t border-border pt-1.5 text-[12.5px]">{RATE_COLUMNS.map((c) => <div key={c.key} className="min-w-0"><span className="block text-[11px] text-text-muted">{c.label}</span>{figure(b, c.key)}</div>)}</div>}
      {gapOf(b.id) && <p className="mt-1.5 flex flex-wrap items-center gap-1 text-[12px] text-text-muted">Missing: <GapPills gap={gapOf(b.id)!} /></p>}
    </>
  )

  // the arrival sheet stands in the address (?view=sheet), so Back returns to the list as it was left
  if (view === 'sheet' && access.can('dsr.sheets.view')) return <SimpleArrivalSheet rows={rows} err={err} onBack={() => setParams({})} />
  return (
    <OpsPage title="Bookings" actions={access.can('dsr.sheets.view') ? <button type="button" className="ops-btn" onClick={() => setParams({ view: 'sheet' })}><FileSpreadsheet size={15} aria-hidden="true" />Arrival sheet</button> : undefined} sub={ratesView ? (waitRates || !rows ? <Skel w={160} h={12} /> : noRates ? undefined : `${plural(scoped.length, 'booking')} to enter`) : rows ? `${plural(rows.length, 'booking')}, ${SIMPLE_SORTS.find(([k]) => k === sort)![1].replace(/^[NO](?=[a-z])/, (c) => c.toLowerCase())}` : <Skel w={160} h={12} />}>
      {err && <p className="ops-err">{err}</p>}
      {noRates && <p className="ops-err">Which bookings miss a buy, sell or terms could not be read just now, so all bookings show. Reload to try again.</p>}
      <div className="flex gap-2">
        <label className="relative block min-w-0 flex-1">
          <Search size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-text-muted" aria-hidden="true" />
          <input type="search" aria-label="Search bookings" value={q} onChange={(e) => { setQ(e.target.value); if (one) setParams({}, { replace: true }) }}
            placeholder="Booking, BL, customer, shipper, line or port"
            className="h-12 w-full rounded-card border border-border bg-surface pl-11 pr-4 text-[15px] text-text shadow-card placeholder:text-text-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent" />
        </label>
        <FiltersButton open={showFilters} n={nFilters} onClick={() => setShowFilters((v) => !v)} />
      </div>
      <SimpleBookingFilters rows={pool} value={filters} onChange={pickFilters} onClear={clearFilters}
        missing={md ? { on: missOn, n: report ? filterBookings(found, filters).filter((b) => lacking.has(b.id)).length : null, set: (v) => { setMissingOnly(v); if (one) setParams({}, { replace: true }) } } : undefined}
        sort={sort} onSort={pickSort} open={showFilters} />
      {nFilters > 0 && rows && (
        <p className="flex items-center gap-3 px-1 text-[13px] text-text-muted" data-testid="simple-filtered">{plural(list.length, 'booking')} with {plural(nFilters, 'filter')}
          <button type="button" className="ops-link ml-auto md:hidden" onClick={clearFilters}>Clear filters</button></p>
      )}
      {scopeText && (
        <p className="ops-note flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="simple-scope">{scopeText}{!one && ` (${scoped.length})`}
          <button type="button" className="ops-link ml-auto" onClick={showAll}>Show all bookings</button></p>
      )}
      <Card className="max-md:!overflow-visible max-md:!rounded-none max-md:!border-0 max-md:!bg-transparent max-md:!shadow-none max-md:before:hidden max-md:after:hidden max-md:![backdrop-filter:none]">
        <DataTable<Row> key={tableKey} screen="simple-bookings" pageSize={50} phoneCards phoneCard={phoneCard} loading={(!rows && !err) || waitRates} rows={waitRates ? [] : list} rowKey={(b) => b.id} columns={columns} onRowClick={md ? (b) => nav(`/freight/${b.id}`) : undefined}
          empty={err && !rows ? { title: 'The bookings could not be read just now.', hint: 'Reload to try again.' } : { title: q.trim() || nFilters ? 'No booking matches' : 'No bookings here', hint: nFilters ? 'Clear a filter to see more.' : q.trim() ? 'Check the number, or try part of a name.' : undefined }} />
      </Card>

      <Modal open={!!rates} onClose={close} wide title={rates ? `Rates · ${rates.ref}` : 'Rates'}
        subtitle={rates ? [rates.customer, `${rates.pol || '—'} to ${rates.pod || '—'}`, rates.sizeType].filter(Boolean).join(' · ') : undefined}>
        {rates && <AgentRatesSection simple shipmentDbId={rates.id} onDirty={setDirty} />}
      </Modal>
    </OpsPage>
  )
}
