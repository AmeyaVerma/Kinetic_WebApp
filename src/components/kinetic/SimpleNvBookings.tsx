import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import { Card, OpsPage, Skel } from '../ops/ui'
import { DataTable, type Column } from '../ui/DataTable'
import { Modal } from '../ui/Modal'
import { fmtDay, isoDay, plural } from '../ops/format'
import { FiltersButton, SimpleBookingFilters } from '../ops/SimpleBookingFilters'
import { NO_FILTERS, countFilters, filterBookings, sortBookings, type SimpleFilters, type SimpleSort } from '../../lib/simpleBookings'
import { portShown } from '../../lib/portDisplay'
import { useBackState } from '../../lib/backState'
import { useDataStore } from '../../store/useDataStore'
import type { Booking } from '../../lib/types'
import { loadBookingStatuses } from '../../pages/kinetic/klBookings'
import { nvInHomeView, nvSailing } from '../../pages/kinetic/klHome'
import { KlRatesTab } from './KlRatesTab'
import { useAgentNames } from './KlPartiesCard'

/**
 * NVOCC bookings on the simple view (Siddharth, 24 Dec: Capt. Khurana's Kinetic like his RKS): the same list as his freight bookings (ops/SimpleBookings).
 * Booking date, customer, shipper, vessel, agent, POL ETD, POD ETA and a Rates button; nothing else opens. NVOCC rates are the booking's sell and cost sheet.
 */
interface Row { id: string; b: Booking; ref: string; status: string; bookedOn: string; type: 'Import' | 'Export'; partyId: string; partyName: string; customer: string; customerKey: string; shipper: string; pol: string; pod: string; vessel: string; agent: string; etd: string | null; eta: string | null; cancelled: boolean; find: string }
const tight = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '')
const VIEW: Record<string, string> = { open: 'Open bookings', arriving: 'Arriving, next 15 days', sailing: 'Sailing, next 15 days', toclose: 'Empties back, to be closed', noeta: 'No ETA', nombl: 'No MBL no.' }

export function SimpleNvBookings() {
  const [params, setParams] = useSearchParams()
  const bookings = useDataStore((s) => s.bookings), fetchBookings = useDataStore((s) => s.fetchBookings)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => { void fetchBookings().finally(() => setLoaded(true)) }, [fetchBookings])
  const names = useAgentNames()
  const own = useMemo(() => bookings.filter((b) => b.module === 'nvocc' && !b.demo && !b.isTest && b.dbId), [bookings])
  const ids = own.map((b) => b.dbId).join(',')
  const [st, setSt] = useState<Map<string, string> | undefined>(undefined)
  useEffect(() => { if (!loaded) return; let live = true; void loadBookingStatuses(ids ? ids.split(',') : []).then((r) => { if (live) setSt(new Map([...r.map].map(([k, v]) => [k, v.status]))) }, () => { if (live) setSt(new Map()) }); return () => { live = false } }, [ids, loaded])
  const rows: Row[] | undefined = useMemo(() => (!loaded || !st ? undefined : own.map((b): Row => {
    const customer = b.bookingPartyName ?? '', agent = [b.originAgentId, b.podAgentId].map((a) => (a ? names?.get(a) ?? '' : '')).filter(Boolean).join(', '), vessel = [b.vesselName, b.voyageNo].filter(Boolean).join(' ')
    const pol = portShown(b.pol), pod = portShown(b.pod)
    return { id: b.dbId!, b, ref: b.bookingRef, status: st.get(b.dbId!) ?? 'Booked', bookedOn: b.bookingDate || b.createdAt || '', type: b.direction === 'Import' ? 'Import' : 'Export', partyId: '', partyName: customer, customer, customerKey: tight(customer), shipper: b.shipper ?? '', pol, pod, vessel, agent,
      etd: b.etd || null, eta: b.eta || null, cancelled: !!b.cancelled, find: tight([b.bookingRef, b.hblNo, b.mblNo, customer, b.shipper, b.consignee, vessel, agent, pol, pod, ...(b.containerNos ?? [])].join(' ')) }
  }).sort((a, b) => (isoDay(b.bookedOn) ?? '').localeCompare(isoDay(a.bookedOn) ?? '') || b.ref.localeCompare(a.ref))), [own, st, loaded, names])

  const [q, setQ] = useBackState('simple-nv.q', '')
  const [filters, setFilters] = useBackState<SimpleFilters>('simple-nv.filters', NO_FILTERS)
  const [sort, setSort] = useBackState<SimpleSort>('simple-nv.sort', 'newest')
  const [showFilters, setShowFilters] = useBackState('simple-nv.showFilters', false)
  const [rates, setRates] = useState<Row | null>(null)
  const view = params.get('show') ?? '', today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
  const scoped = useMemo(() => {
    const open = (r: Row) => !r.cancelled && !['Closed', 'Cancelled'].includes(r.status), moving = (r: Row) => open(r) && r.status !== 'Empty returned'
    const pick: Record<string, (r: Row) => boolean> = { open, arriving: (r) => nvInHomeView('arriving', r, today), sailing: (r) => nvSailing(r, today), toclose: (r) => open(r) && !moving(r), noeta: (r) => moving(r) && !r.eta, nombl: (r) => moving(r) && !r.b.mblNo }
    return pick[view] ? (rows ?? []).filter(pick[view]) : rows ?? []
  }, [rows, view, today])
  const found = useMemo(() => { const w = q.split(/\s+/).map(tight).filter(Boolean); return scoped.filter((r) => w.every((x) => r.find.includes(x)) || (!!w.length && r.find.includes(w.join('')))) }, [scoped, q])
  const list = useMemo(() => sortBookings(filterBookings(found, filters), sort), [found, filters, sort])
  const place = (d: string | null, port: string) => <><span className="block whitespace-nowrap tabular-nums">{fmtDay(d)}</span><span className="ops-cap block">{port || '—'}</span></>
  const text = (v: string) => <span className="block" title={v || undefined}>{v || '—'}</span>
  const button = (r: Row) => <button type="button" className="ops-btn" aria-label={`Rates for ${r.ref}`} onClick={() => setRates(r)}>Rates</button>
  const columns: Column<Row>[] = [
    { key: 'booked', header: 'Booking date', sortValue: (r) => isoDay(r.bookedOn), render: (r) => <><span className="block whitespace-nowrap tabular-nums">{fmtDay(r.bookedOn)}</span><span className="ops-cap mono block font-normal">{r.ref}{r.cancelled ? ' · Cancelled' : r.status === 'Closed' ? ' · Closed' : ''}</span></> },
    { key: 'customer', header: 'Customer', sortValue: (r) => r.customer, render: (r) => text(r.customer) }, { key: 'shipper', header: 'Shipper', sortValue: (r) => r.shipper, render: (r) => text(r.shipper) },
    { key: 'vessel', header: 'Vessel', sortValue: (r) => r.vessel, render: (r) => text(r.vessel) }, { key: 'agent', header: 'Agent', sortValue: (r) => r.agent, render: (r) => text(r.agent) },
    { key: 'etd', header: 'POL ETD', sortValue: (r) => isoDay(r.etd), render: (r) => place(r.etd, r.pol) }, { key: 'eta', header: 'POD ETA', sortValue: (r) => isoDay(r.eta), render: (r) => place(r.eta, r.pod) },
    { key: 'rates', header: 'Rates', width: '6rem', render: button },
  ]
  return (
    <OpsPage title="NVOCC bookings" sub={rows ? `${plural(list.length, 'booking')}, ${sort === 'newest' ? 'newest first' : sort === 'oldest' ? 'oldest first' : 'by POD ETA'}` : undefined}>
      <div className="flex items-center gap-2">
        <label className="relative min-w-0 flex-1"><Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" aria-hidden="true" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Booking, BL, customer, shipper, vessel or port" aria-label="Search bookings" className="ops-input w-full !py-3 !pl-10 text-[14px]" /></label>
        <FiltersButton n={countFilters(filters)} open={showFilters} onClick={() => setShowFilters(!showFilters)} />
      </div>
      <SimpleBookingFilters rows={found} value={filters} onChange={setFilters} sort={sort} onSort={setSort} open={showFilters} />
      {VIEW[view] && <p className="ops-note flex flex-wrap items-center gap-2">Showing: {VIEW[view]}<button type="button" className="ops-link ml-auto" onClick={() => setParams({}, { replace: true })}>Show all bookings</button></p>}
      {!rows ? <Card><div className="space-y-3 p-5"><Skel h={28} /><Skel h={28} /><Skel h={28} /></div></Card> : <>
        <Card className="max-md:hidden"><DataTable<Row> screen="simple-nv-bookings" rows={list} rowKey={(r) => r.id} columns={columns} pageSize={50} empty={{ art: 'ship', title: 'No booking matches', hint: 'Clear the search or the filters to see more.' }} /></Card>
        <ul className="space-y-2.5 md:hidden">{list.map((r) => (
          <li key={r.id} className="rounded-card border border-border bg-surface px-4 py-3 shadow-card">
            <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="truncate text-[14.5px] font-semibold text-text">{r.customer || '—'}</p><p className="mono text-[12px] text-text-muted">{r.ref} · {fmtDay(r.bookedOn)}</p></div>{button(r)}</div>
            <div className="mt-2 flex justify-between gap-3 text-[13px]"><span className="min-w-0"><span className="block truncate text-[12px] text-text-muted">{r.pol || '—'}</span><b className="font-semibold">ETD {fmtDay(r.etd)}</b></span><span className="min-w-0 text-right"><span className="block truncate text-[12px] text-text-muted">{r.pod || '—'}</span><b className="font-semibold">ETA {fmtDay(r.eta)}</b></span></div>
          </li>))}</ul>
      </>}
      <Modal open={!!rates} onClose={() => setRates(null)} title={rates ? `Rates, ${rates.ref}` : ''} wide>{rates && <><p className="mb-3 text-[13px] text-text-muted">{[rates.customer, `${rates.pol || 'POL'} to ${rates.pod || 'POD'}`, rates.vessel].filter(Boolean).join(' · ')}</p><KlRatesTab booking={rates.b} /></>}</Modal>
    </OpsPage>
  )
}
