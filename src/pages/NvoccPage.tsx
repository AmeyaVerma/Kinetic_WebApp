import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import { SavedFilters } from '../components/list/SavedFilters'
import { PageHeader } from '../components/ui/PageHeader'
import { FilterChips } from '../components/ui/FilterChips'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Chip, type ChipVariant } from '../components/ui/Chip'
import { CsvButton } from '../components/ui/CsvButton'
import { useIsAdminView } from '../components/ui/AdminOnlyTag'
import { Skel } from '../components/rks-booking/ui'
import { NewBookingWizard } from '../components/nvocc/NewBookingWizard'
import { NvoccFilterPanel } from '../components/nvocc/NvoccFilterPanel'
import { boxLinesOf, boxLinesText, boxTotal, emptyNvFilters, nvHasFilters, nvMatches, profitView, type NvFilters, type NvRow, type ProfitView } from '../components/nvocc/nvoccRules'
import { useDataStore } from '../store/useDataStore'
import { deriveStatus } from '../lib/milestones'
import { fmtDate } from '../lib/dates'
import { supabase } from '../lib/supabaseClient'
import { useKlMoney } from '../lib/klMoney'
import { loadBookingProfit, loadBookingStatuses, nextStepFor, type KlBookingStatus } from './kinetic/klBookings'
import { NV_HOME_VIEWS, isNvHomeView, nvInHomeView } from './kinetic/klHome'
import type { Booking } from '../lib/types'
import { profitTone } from '../lib/profitTone'
import { bookingTypeLabel } from '../lib/bookingType'

/**
 * K02 NVOCC bookings (audit rows 008 and 009). Status is worked out from the boxes (1004 kl_booking_statuses), never typed;
 * before 1004 is applied it falls back to the milestone ladder. Containers read one source, the booking's box lines (count x ISO
 * type). Profit is Admin only and never adds dollars to rupees: with a saved USD rate it is in rupees at that rate (as RKS's Money
 * card), otherwise each currency on its own line.
 */
const CHIP: Record<string, ChipVariant> = {
  Booked: 'booked', 'CRO issued': 'booked', 'Empty out': 'transit', 'Gated in': 'arrived', 'BL approved': 'arrived', Sailed: 'transit',
  'BL released': 'transit', Arrived: 'delivered', Delivered: 'delivered', 'Empty returned': 'booked', Closed: 'booked', Hold: 'hold', Cancelled: 'hold',
}
type Tab = 'all' | 'Export' | 'Import' | 'cutoff' | 'hold' | 'closed'
const TABS: [Tab, string][] = [['all', 'All'], ['Export', 'Export'], ['Import', 'Import'], ['cutoff', 'Cut-off in the next 7 days'], ['hold', 'On hold'], ['closed', 'Closed']]
const PAGE = 50
const DAY = 86_400_000

/** The first planned cut-off on the booking (CY cut-off, gate close, SI cut-off), from the booking's own cut-off fields. */
function cutoffOf(b: Booking): string | null { return b.plannedCyCutoff || b.plannedGateClose || b.plannedSiCutoff || null }
const sym = (c: string) => (c === 'INR' ? '₹' : c === 'USD' ? '$' : `${c} `)
const amt = (c: string, v: number) => `${v < 0 ? '-' : ''}${sym(c)}${Math.abs(Math.round(v)).toLocaleString('en-IN')}`
function profitText(p: ProfitView): string {
  if (p.kind === 'none') return ''
  if (p.kind === 'inr') return amt('INR', p.inr)
  return p.lines.map(([c, v]) => amt(c, v)).join(' and ')
}
function ProfitCell({ p }: { p: ProfitView }) {
  if (p.kind === 'none') return <span className="text-text-muted">-</span>
  if (p.kind === 'inr') return <span className={profitTone(p.inr)}>{amt('INR', p.inr)}</span>
  return <>{p.lines.map(([c, v]) => <div key={c} className={profitTone(v)}>{amt(c, v)}</div>)}</>
}

interface Saved { find: string; tab: Tab; filters: NvFilters }

export function NvoccPage() {
  const navigate = useNavigate()
  const admin = useIsAdminView()
  const { seesProfit } = useKlMoney()
  const [wizardOpen, setWizardOpen] = useState(false)
  const [nvParams, setNvParams] = useSearchParams()
  // the Bookings page's "New NVOCC booking" arrives as ?new=1
  useEffect(() => {
    if (nvParams.get('new') === '1') { setWizardOpen(true); setNvParams((p) => { const n = new URLSearchParams(p); n.delete('new'); return n }, { replace: true }) }
  }, [nvParams, setNvParams])

  const { bookings, milestones, fetchBookings } = useDataStore()
  // K-F09: until the list and its statuses are in, the page shows a loader, never "0 bookings" or "No bookings here"
  const [listLoaded, setListLoaded] = useState(false)
  useEffect(() => { void fetchBookings().finally(() => setListLoaded(true)) }, [fetchBookings])

  const [showTest, setShowTest] = useState(false)
  const all = useMemo(() => bookings.filter((b) => b.module === 'nvocc' && !b.demo), [bookings])
  const testCount = useMemo(() => all.filter((b) => b.isTest).length, [all])
  const shown = useMemo(() => (admin && showTest ? all : all.filter((b) => !b.isTest)), [all, showTest, admin])
  const ids = useMemo(() => shown.map((b) => b.dbId).filter(Boolean) as string[], [shown])
  const idKey = ids.join(',')

  const [st, setSt] = useState<{ map: Map<string, KlBookingStatus>; missing: boolean; key: string | null }>({ map: new Map(), missing: false, key: null })
  const [profit, setProfit] = useState<Map<string, Record<string, number>>>(new Map())
  const [usd, setUsd] = useState<{ rate: number; date: string } | null>(null)
  const [carrierNos, setCarrierNos] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!listLoaded) return
    let live = true
    const list = idKey ? idKey.split(',') : []
    void loadBookingStatuses(list).then((r) => { if (live) setSt({ ...r, key: idKey }) }).catch(() => { if (live) setSt({ map: new Map(), missing: true, key: idKey }) })
    if (seesProfit) void loadBookingProfit(list).then((r) => { if (live) setProfit(r) })
    void supabase.from('bls').select('booking_id, carrier_booking_no, bl_number').then(({ data }) => {
      if (!live) return
      const m: Record<string, string> = {}
      for (const r of (data ?? []) as { booking_id: string; carrier_booking_no: string | null; bl_number: string | null }[]) m[r.booking_id] = `${m[r.booking_id] ?? ''} ${r.carrier_booking_no ?? ''} ${r.bl_number ?? ''}`
      setCarrierNos(m)
    })
    return () => { live = false }
  }, [idKey, seesProfit, listLoaded])
  // the saved USD rate (Finance > FX rates), used to show profit in rupees
  useEffect(() => {
    if (!seesProfit) return
    let live = true
    void supabase.from('fx_rates').select('rate_inr, rate_date').eq('currency', 'USD').order('rate_date', { ascending: false }).limit(1).maybeSingle()
      .then(({ data }) => { const r = data as { rate_inr: number | null; rate_date: string } | null; if (live && r && Number(r.rate_inr) > 0) setUsd({ rate: Number(r.rate_inr), date: r.rate_date }) })
    return () => { live = false }
  }, [seesProfit])
  // the statuses are in once loadBookingStatuses has answered once; a later change keeps the old ones on screen while it reloads
  const loading = !listLoaded || st.key === null

  const statusOf = useMemo(() => {
    const m = new Map<string, string>()
    for (const b of shown) {
      const s = b.dbId ? st.map.get(b.dbId)?.status : undefined
      m.set(b.id, s ?? deriveStatus(b.direction, milestones.filter((x) => x.bookingId === b.id), b.cancelled))
    }
    return m
  }, [shown, st, milestones])

  const [tab, setTab] = useState<Tab>('all')
  const [find, setFind] = useState('')
  const [filters, setFilters] = useState<NvFilters>(emptyNvFilters)
  const [showFilters, setShowFilters] = useState(false)
  const [shownN, setShownN] = useState(PAGE)
  const now = useMemo(() => Date.now(), [])
  const isCutoffWeek = useMemo(() => (b: Booking) => {
    const c = cutoffOf(b); if (!c || b.direction !== 'Export') return false
    const t = Date.parse(c); return t >= now - DAY && t <= now + 7 * DAY
  }, [now])
  const isClosed = useMemo(() => (b: Booking) => ['Empty returned', 'Closed', 'Cancelled'].includes(statusOf.get(b.id) ?? ''), [statusOf])
  const inTab = useMemo(() => (b: Booking, t: Tab) => t === 'all' || (t === 'Export' || t === 'Import' ? b.direction === t
    : t === 'cutoff' ? isCutoffWeek(b) : t === 'hold' ? statusOf.get(b.id) === 'Hold' : isClosed(b)), [isCutoffWeek, isClosed, statusOf])

  const rowOf = useMemo(() => (b: Booking): NvRow => ({
    direction: bookingTypeLabel(b), customer: b.bookingPartyName ?? '', line: b.shippingLine ?? '', pol: b.pol ?? '', pod: b.pod ?? '', status: statusOf.get(b.id) ?? '', etd: b.etd || null,
  }), [statusOf])
  const filterRows = useMemo(() => shown.map(rowOf), [shown, rowOf])

  // sweep item 4: a Home card sends ?show=open|water|arriving so the list shows the bookings the card counted
  const homeView = isNvHomeView(nvParams.get('show')) ? nvParams.get('show') as keyof typeof NV_HOME_VIEWS : null
  const todayIst = useMemo(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()), [])
  const clearHomeView = () => setNvParams((p) => { const n = new URLSearchParams(p); n.delete('show'); return n }, { replace: true })
  const matching = useMemo(() => {
    const q = find.trim().toLowerCase()
    return shown
      .filter((b) => !homeView || nvInHomeView(homeView, { status: statusOf.get(b.id) ?? '', cancelled: !!b.cancelled, eta: b.eta || null }, todayIst))
      .filter((b) => nvMatches(rowOf(b), filters))
      .filter((b) => !q || [b.bookingRef, b.mblNo, b.hblNo, b.dbId ? carrierNos[b.dbId] : '', b.customerReference, b.bookingPartyName, b.shippingLine, (b.containerNos ?? []).join(' ')]
        .some((v) => (v ?? '').toLowerCase().includes(q)))
  }, [shown, rowOf, filters, find, carrierNos, homeView, statusOf, todayIst])
  // K-F08: every tab shows its count, 0 included (counted after the search and filters)
  const counts = useMemo(() => {
    const c: Record<Tab, number> = { all: 0, Export: 0, Import: 0, cutoff: 0, hold: 0, closed: 0 }
    for (const b of matching) for (const [t] of TABS) if (inTab(b, t)) c[t] += 1
    return c
  }, [matching, inTab])
  const rows = useMemo(() => matching.filter((b) => inTab(b, tab)).sort((a, b) => b.bookingRef.localeCompare(a.bookingRef)), [matching, inTab, tab])

  const boxesOf = (b: Booking) => {
    const lines = boxLinesOf(b)
    const qty = boxTotal(lines)
    const s = b.dbId ? st.map.get(b.dbId) : undefined
    const status = statusOf.get(b.id) ?? ''
    const sub = !s || !qty ? '' : b.direction === 'Import' ? (s.picked ? `${s.picked} attached` : 'Agent booking')
      : s.returned && s.returned === s.picked ? 'Returned' : s.picked ? (status === 'Gated in' || status === 'BL approved' ? `${s.atPort} of ${qty} gated in` : `${s.picked} of ${qty} out`)
      : `${s.allocated} of ${qty} allocated`
    return { main: boxLinesText(lines), sub, qty, s }
  }
  const profitOf = (b: Booking) => profitView(b.dbId ? profit.get(b.dbId) : undefined, usd?.rate ?? null)
  const anyLines = useMemo(() => seesProfit && rows.some((b) => profitView(b.dbId ? profit.get(b.dbId) : undefined, usd?.rate ?? null).kind === 'lines'), [rows, profit, usd, seesProfit])

  const csv = useMemo(() => rows.map((b) => {
    const bx = boxesOf(b)
    const r: Record<string, string> = {
      Booking: b.bookingRef, Customer: b.bookingPartyName ?? '', Type: bookingTypeLabel(b), POL: b.pol ?? '', POD: b.pod ?? '', FPOD: b.finalPlaceOfDischarge ?? '',
      'Shipping line': b.shippingLine ?? '', Vessel: [b.vesselName, b.voyageNo].filter(Boolean).join(' '), ETD: b.etd ? fmtDate(b.etd) : '', ETA: b.eta ? fmtDate(b.eta) : '',
      'Cut-off': cutoffOf(b) ? fmtDate(cutoffOf(b)) : '', Containers: bx.main, Status: statusOf.get(b.id) ?? '', 'Next step': nextStepFor(statusOf.get(b.id) ?? '', b.direction, bx.s, bx.qty),
    }
    if (seesProfit) r.Profit = profitText(profitOf(b))
    return r
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [rows, statusOf, st, profit, seesProfit, usd])

  const cols = seesProfit ? 8 : 7
  const filtered = nvHasFilters(filters) || !!find.trim() || !!homeView

  return (
    <div className="space-y-4">
      <PageHeader
        title="NVOCC bookings"
        subtitle={loading ? 'Loading bookings' : `${counts.all} booking${counts.all === 1 ? '' : 's'}${filtered ? ` match, of ${shown.length}` : ''} · KLNVO series${testCount && !(admin && showTest) ? ' · test bookings not shown' : ''}`}
        actions={<div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => setShowFilters((v) => !v)}>Filters{nvHasFilters(filters) ? ' (on)' : ''}</Button>
          <CsvButton filename="nvocc-bookings" rows={csv} label="Export" />
          <Button size="sm" onClick={() => setWizardOpen(true)}>New NVOCC booking</Button>
        </div>}
      />
      {st.missing && <p className="rounded-card border border-border bg-surface-head px-3 py-2 text-fs-caption text-text-2">Box-based status is not switched on yet (1004). The status column shows the old milestone status until it is.</p>}
      <FilterChips
        options={TABS.map((t) => t[1])}
        value={TABS.find((t) => t[0] === tab)?.[1] ?? 'All'}
        onChange={(l) => { setTab(TABS.find((t) => t[1] === l)?.[0] ?? 'all'); setShownN(PAGE) }}
        counts={loading ? undefined : Object.fromEntries(TABS.map(([k, l]) => [l, counts[k]]))}
      />
      {homeView && (
        <p className="flex flex-wrap items-center gap-2 rounded-card border border-border bg-surface-head px-3 py-2 text-fs-caption text-text-2">
          Showing from Home: <span className="font-semibold text-text">{NV_HOME_VIEWS[homeView]}</span>
          <button type="button" className="font-medium text-accent hover:underline" onClick={clearHomeView}>Show all bookings</button>
        </p>
      )}
      <NvoccFilterPanel rows={filterRows} value={filters} onChange={(f) => { setFilters(f); setShownN(PAGE) }} open={showFilters} />
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[220px] flex-1 sm:max-w-sm">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
          <input value={find} onChange={(e) => { setFind(e.target.value); setShownN(PAGE) }} placeholder="Booking, customer, BL or container" aria-label="Search bookings"
            className="h-9 w-full rounded-input border border-border bg-surface pl-8 pr-3 text-fs-body text-text focus:border-accent focus:outline-none" />
        </label>
        <SavedFilters<Saved> screen="nvocc" current={{ find, tab, filters }}
          onApply={(x) => {
            setFind(x.find ?? '')
            setTab(TABS.some((t) => t[0] === x.tab) ? x.tab : 'all')
            const e = emptyNvFilters()
            setFilters(x.filters ? { keys: { ...e.keys, ...(x.filters.keys ?? {}) }, etdFrom: x.filters.etdFrom ?? '', etdTo: x.filters.etdTo ?? '' } : e)
            setShownN(PAGE)
          }} />
        {admin && (
          <label className="flex cursor-pointer items-center gap-2 text-fs-caption text-text-muted">
            <input type="checkbox" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} /> Show test bookings{testCount ? ` (${testCount})` : ''}
          </label>
        )}
      </div>
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-fs-body">
            <thead className="bg-surface-head text-fs-caption uppercase tracking-wide text-text-muted">
              <tr>
                <th className="px-4 py-2.5">Booking</th><th className="px-3 py-2.5">Route</th><th className="px-3 py-2.5">Vessel</th><th className="px-3 py-2.5">ETD</th>
                <th className="px-3 py-2.5">Containers</th><th className="px-3 py-2.5">Status</th><th className="px-3 py-2.5">Next step</th>
                {seesProfit && <th className="px-4 py-2.5 text-right">Profit</th>}
              </tr>
            </thead>
            <tbody>
              {loading && Array.from({ length: 6 }, (_, i) => (
                <tr key={i} className="border-t border-border" aria-hidden="true">
                  {Array.from({ length: cols }, (_, j) => <td key={j} className="px-3 py-3"><Skel h={12} w={j === 0 ? 120 : 80} /></td>)}
                </tr>
              ))}
              {!loading && rows.slice(0, shownN).map((b) => {
                const bx = boxesOf(b); const s = statusOf.get(b.id) ?? ''
                const cut = b.direction === 'Export' ? cutoffOf(b) : null
                return (
                  <tr key={b.id} onClick={() => navigate(`/nvocc/${b.id}`)} className="cursor-pointer border-t border-border hover:bg-surface-head">
                    <td className="px-4 py-2.5"><div className="font-medium text-text">{b.bookingRef}{b.isTest && <span className="ml-2 text-fs-caption text-text-muted">test</span>}</div><div className="text-fs-caption text-text-muted">{b.bookingPartyName}</div></td>
                    <td className="px-3 py-2.5">
                      <div className="text-text">{b.pol || b.pod ? `${b.pol || 'Not set'} → ${b.pod || 'Not set'}` : 'Not set'}</div>
                      <div className="text-fs-caption text-text-muted">{bookingTypeLabel(b)}{b.finalPlaceOfDischarge && b.finalPlaceOfDischarge !== b.pod ? ` · FPOD ${b.finalPlaceOfDischarge}` : ''}</div>
                    </td>
                    <td className="px-3 py-2.5"><div className="text-text">{[b.vesselName, b.voyageNo].filter(Boolean).join(' ') || '-'}</div><div className="text-fs-caption text-text-muted">{b.shippingLine}</div></td>
                    <td className="whitespace-nowrap px-3 py-2.5"><div className="text-text">{b.etd ? fmtDate(b.etd) : '-'}</div>{cut && <div className="text-fs-caption text-text-muted">Cut-off {fmtDate(cut)}</div>}</td>
                    <td className="px-3 py-2.5"><div className="text-text">{bx.main || '-'}</div><div className="text-fs-caption text-text-muted">{bx.sub}</div></td>
                    <td className="px-3 py-2.5"><Chip variant={CHIP[s] ?? 'booked'}>{s || '-'}</Chip></td>
                    <td className="px-3 py-2.5 text-text-2">{nextStepFor(s, b.direction, bx.s, bx.qty)}</td>
                    {seesProfit && <td className="whitespace-nowrap px-4 py-2.5 text-right text-text tabular-nums"><ProfitCell p={profitOf(b)} /></td>}
                  </tr>
                )
              })}
              {!loading && !rows.length && <tr><td colSpan={cols} className="px-4 py-8 text-center text-text-muted">{filtered || tab !== 'all' ? 'No bookings match.' : 'No NVOCC bookings yet.'}</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5 text-fs-caption text-text-muted">
          <span>
            {loading ? 'Loading' : `Showing ${Math.min(shownN, rows.length)} of ${rows.length} · newest booking first`}
            {seesProfit && !loading && (usd
              ? ` · Profit (Admin only) in ₹ at the saved USD rate ₹${usd.rate.toLocaleString('en-IN')} of ${fmtDate(usd.date)}${anyLines ? '; other currencies on their own line' : ''}`
              : ' · Profit (Admin only): no saved USD rate, so each currency is on its own line')}
          </span>
          {rows.length > shownN && <button type="button" className="text-accent" onClick={() => setShownN((n) => n + PAGE)}>Show more</button>}
        </div>
      </Card>
      <NewBookingWizard open={wizardOpen} onClose={() => setWizardOpen(false)} onCreated={(id) => { setWizardOpen(false); navigate(`/nvocc/${id}`) }} />
    </div>
  )
}
