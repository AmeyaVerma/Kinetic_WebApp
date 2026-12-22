import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import { Card, OpsPage, Skel } from './ui'
import { DataTable, type Column } from '../ui/DataTable'
import { Modal } from '../ui/Modal'
import { AgentRatesSection } from '../ff/AgentRatesSection'
import { arrivingThisWeek, chipOf, isLive, lineBookingPending, loadAtRisk, loadBookings, loadDocsIncomplete, notUpdated7, sailingThisWeek, type OpsBooking } from './data'
import { fmtDay, isoDay, plural } from './format'
import { loadRequestDates, sortNewestFirst } from '../../lib/bookingOrder'
import { bookingDate, findsBooking } from '../../lib/simpleBookings'
import { useBackState } from '../../lib/backState'
import { loadBlPending } from '../../lib/blPending'
import { loadReleaseHold } from '../../lib/releaseHold'
import { loadExportBlRelease } from '../../lib/exportBlRelease'
import { readReportIds } from '../reports/ops/openBookings'

/**
 * Bookings for a person on the simple view (Siddharth, 22 Dec, for the MD): "his bookings should only have a list of bookings, rows - Booking
 * date, Customer, shipper, line, agent, POL ETD, POD ETA and at last a button for Rates ( he should be able to add/see the existing Buy Sell And
 * incentive), he doesnt need to see anthing else in the bookings". The booking number sits under the date so a row can be told apart.
 * One search box finds a booking by any of its numbers or names. A row does not open anything; Rates is the only button.
 *
 * Links from Home and Reports (?view=, ?stage=, ?kpi=report) still open exactly the bookings they counted, and a link to one booking
 * (?booking=, from search, a report or a notification) opens the list on it. Both show a line with a way back to every booking.
 */
type Row = OpsBooking & { bookedOn: string }

const VIEW_LABEL: Record<string, string> = {
  open: 'Open bookings', arriving: 'Arriving this week', sailing: 'Sailing this week', line: 'Line booking no. missing', hold: 'On hold', closed: 'Closed', stale: 'Not updated in 7 days',
  risk: 'At risk', docs: 'Documents pending', bl: 'BL pending', release: 'Release BL not received', exprelease: 'Export BL: awaiting customer release',
}
/** The ids a link's list holds, by the same rules the full Bookings list uses. Null = could not be read, so the whole list shows. */
async function idsFor(view: string, rows: OpsBooking[]): Promise<Set<string> | null> {
  const pick = (f: (b: OpsBooking) => boolean) => new Set(rows.filter(f).map((b) => b.id))
  const from = async (p: Promise<{ rows: { ff_id: string }[]; error: string | null }>) => { const r = await p; return r.error ? null : new Set(r.rows.map((x) => x.ff_id)) }
  switch (view) {
    case 'open': return pick((b) => !b.closed)
    case 'arriving': return pick((b) => arrivingThisWeek(b))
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
    default: return null
  }
}

export function SimpleBookings() {
  const [params, setParams] = useSearchParams()
  const [rows, setRows] = useState<Row[] | undefined>(undefined)
  const [err, setErr] = useState('')
  const [q, setQ] = useBackState('simple-bookings.q', '')
  const [rates, setRates] = useState<Row | null>(null)
  const [dirty, setDirty] = useState(false)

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
  const view = params.get('kpi') === 'report' ? 'report' : params.get('view') ?? ''
  const [ids, setIds] = useState<Set<string> | null>(null)
  useEffect(() => {
    setIds(null)
    if (!rows || one) return
    if (view === 'report') { setIds(new Set(readReportIds()?.ids ?? [])); return }
    if (!VIEW_LABEL[view]) return
    let live = true
    void idsFor(view, rows).then((s) => { if (live) setIds(s) }, () => undefined)
    return () => { live = false }
  }, [rows, view, one])
  const scoped = useMemo(() => {
    let out = rows ?? []
    if (one) { const hit = out.filter((b) => b.id === one || b.ref === one); return hit }
    if (ids) out = out.filter((b) => ids.has(b.id))
    if (stage) out = out.filter((b) => isLive(b) && chipOf(b).kind === stage)
    return out
  }, [rows, one, ids, stage])
  const list = useMemo(() => scoped.filter((b) => findsBooking(b, q)), [scoped, q])
  const scopeText = !rows ? '' : one ? (scoped.length ? `Showing booking ${scoped[0].ref}` : 'That booking is not on this list')
    : ids ? `Showing: ${view === 'report' ? readReportIds()?.label ?? 'From Reports' : VIEW_LABEL[view]}` : stage ? 'Showing the bookings at one stage' : ''
  const showAll = () => { setParams({}, { replace: true }); setQ('') }

  const open = (b: Row) => { setDirty(false); setRates(b) }
  const close = useCallback(() => {
    if (dirty && !window.confirm('Close without saving the rates you changed?')) return
    setRates(null); setDirty(false)
  }, [dirty])

  const place = (day: string | null, port: string) => <><span className="block whitespace-nowrap tabular-nums">{fmtDay(day)}</span><span className="ops-cap block">{port || '—'}</span></>
  const text = (v: string) => <span className="block" title={v || undefined}>{v || '—'}</span>
  const columns: Column<Row>[] = [
    { key: 'booked', header: 'Booking date', sortValue: (b) => isoDay(b.bookedOn), render: (b) => <>
      <span className="block whitespace-nowrap tabular-nums">{fmtDay(b.bookedOn)}</span>
      <span className="ops-cap mono block font-normal">{b.ref}{b.cancelled ? ' · Cancelled' : ''}</span></> },
    { key: 'customer', header: 'Customer', sortValue: (b) => b.customer, render: (b) => text(b.customer) },
    { key: 'shipper', header: 'Shipper', sortValue: (b) => b.shipper, render: (b) => text(b.shipper) },
    { key: 'line', header: 'Line', sortValue: (b) => b.line, render: (b) => text(b.line) },
    { key: 'agent', header: 'Agent', sortValue: (b) => b.agent, render: (b) => text(b.agent) },
    { key: 'etd', header: 'POL ETD', sortValue: (b) => isoDay(b.etd), render: (b) => place(b.etd, b.pol) },
    { key: 'eta', header: 'POD ETA', sortValue: (b) => isoDay(b.eta), render: (b) => place(b.eta, b.pod) },
    { key: 'rates', header: 'Rates', width: '6rem', render: (b) => <button type="button" className="ops-btn" aria-label={`Rates for ${b.ref}`} onClick={() => open(b)}>Rates</button> },
  ]

  return (
    <OpsPage title="Bookings" sub={rows ? `${plural(rows.length, 'booking')}, newest first` : <Skel w={160} h={12} />}>
      {err && <p className="ops-err">{err}</p>}
      <label className="relative block">
        <Search size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-text-muted" aria-hidden="true" />
        <input type="search" aria-label="Search bookings" value={q} onChange={(e) => { setQ(e.target.value); if (one) setParams({}, { replace: true }) }}
          placeholder="Booking no., container, BL, customer, line or port"
          className="h-12 w-full rounded-card border border-border bg-surface pl-11 pr-4 text-[15px] text-text shadow-card placeholder:text-text-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent" />
      </label>
      {scopeText && (
        <p className="ops-note flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="simple-scope">{scopeText}{!one && ` (${scoped.length})`}
          <button type="button" className="ops-link ml-auto" onClick={showAll}>Show all bookings</button></p>
      )}
      <Card>
        <DataTable<Row> screen="simple-bookings" pageSize={50} phoneCards loading={!rows && !err} rows={list} rowKey={(b) => b.id} columns={columns}
          empty={{ title: q.trim() ? 'No booking matches' : 'No bookings here', hint: q.trim() ? 'Check the number, or try part of a name.' : undefined }} />
      </Card>

      <Modal open={!!rates} onClose={close} wide title={rates ? `Rates · ${rates.ref}` : 'Rates'}
        subtitle={rates ? [rates.customer, `${rates.pol || '—'} to ${rates.pod || '—'}`, rates.sizeType].filter(Boolean).join(' · ') : undefined}>
        {rates && <AgentRatesSection simple shipmentDbId={rates.id} onDirty={setDirty} />}
      </Modal>
    </OpsPage>
  )
}
