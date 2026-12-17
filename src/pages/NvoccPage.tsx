import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import { SavedFilters } from '../components/list/SavedFilters'
import { PageHeader } from '../components/ui/PageHeader'
import { Tabs } from '../components/ui/Tabs'
import { Card } from '../components/ui/Card'
import { Chip, type ChipVariant } from '../components/ui/Chip'
import { CsvButton } from '../components/ui/CsvButton'
import { useIsAdminView } from '../components/ui/AdminOnlyTag'
import { NewBookingWizard } from '../components/nvocc/NewBookingWizard'
import { useDataStore } from '../store/useDataStore'
import { deriveStatus } from '../lib/milestones'
import { fmtDate } from '../lib/dates'
import { supabase } from '../lib/supabaseClient'
import { useKlMoney } from '../lib/klMoney'
import { loadBookingProfit, loadBookingStatuses, nextStepFor, bookingSizeGroup, type KlBookingStatus } from './kinetic/klBookings'
import type { Booking } from '../lib/types'
import { profitTone } from '../lib/profitTone'

/**
 * K02 NVOCC bookings. Status is worked out from the boxes (1004 kl_booking_statuses), never typed; before 1004 is
 * applied it falls back to the milestone ladder. Profit is Admin only (booking charges are Admin-only since 0250).
 */
const CHIP: Record<string, ChipVariant> = {
  Booked: 'booked', 'CRO issued': 'booked', 'Empty out': 'transit', 'Gated in': 'arrived', 'BL approved': 'arrived', Sailed: 'transit',
  'BL released': 'transit', Arrived: 'delivered', Delivered: 'delivered', 'Empty returned': 'booked', Closed: 'booked', Hold: 'hold', Cancelled: 'hold',
}
type Tab = 'all' | 'Export' | 'Import' | 'cutoff' | 'hold' | 'closed'
const PAGE = 50
const DAY = 86_400_000

function cutoffOf(b: Booking): string | null { return b.plannedCyCutoff || b.plannedGateClose || b.plannedSiCutoff || null }
function money(m: Record<string, number> | undefined): string {
  if (!m) return '—'
  const parts = Object.entries(m).filter(([, v]) => v !== 0).map(([c, v]) => `${c === 'INR' ? '₹' : c === 'USD' ? '$' : `${c} `}${Math.round(v).toLocaleString('en-IN')}`)
  return parts.length ? parts.join(' · ') : '—'
}
/** The Profit column on screen: each currency green above 0, red at 0 or below (lib/profitTone). */
function ProfitCell({ m }: { m: Record<string, number> | undefined }) {
  const parts = m ? Object.entries(m).filter(([, v]) => v !== 0) : []
  if (!parts.length) return <>—</>
  return <>{parts.map(([c, v], i) => <span key={c}>{i > 0 && ' · '}<span className={profitTone(v)}>{`${c === 'INR' ? '₹' : c === 'USD' ? '$' : `${c} `}${Math.round(v).toLocaleString('en-IN')}`}</span></span>)}</>
}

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
  // Bug 45: until the first fetch returns, show a loading state instead of "0 bookings / No bookings here"
  const [listLoaded, setListLoaded] = useState(() => bookings.some((b) => b.module === 'nvocc'))
  useEffect(() => { void fetchBookings().finally(() => setListLoaded(true)) }, [fetchBookings])

  const [showTest, setShowTest] = useState(false)
  const all = useMemo(() => bookings.filter((b) => b.module === 'nvocc' && !b.demo), [bookings])
  const testCount = useMemo(() => all.filter((b) => b.isTest).length, [all])
  const shown = useMemo(() => (showTest ? all : all.filter((b) => !b.isTest)), [all, showTest])
  const ids = useMemo(() => shown.map((b) => b.dbId).filter(Boolean) as string[], [shown])
  const idKey = ids.join(',')

  const [st, setSt] = useState<{ map: Map<string, KlBookingStatus>; missing: boolean }>({ map: new Map(), missing: false })
  const [profit, setProfit] = useState<Map<string, Record<string, number>>>(new Map())
  const [carrierNos, setCarrierNos] = useState<Record<string, string>>({})
  useEffect(() => {
    let live = true
    const list = idKey ? idKey.split(',') : []
    void loadBookingStatuses(list).then((r) => { if (live) setSt(r) })
    if (seesProfit) void loadBookingProfit(list).then((r) => { if (live) setProfit(r) })
    void supabase.from('bls').select('booking_id, carrier_booking_no, bl_number').then(({ data }) => {
      if (!live) return
      const m: Record<string, string> = {}
      for (const r of (data ?? []) as { booking_id: string; carrier_booking_no: string | null; bl_number: string | null }[]) m[r.booking_id] = `${m[r.booking_id] ?? ''} ${r.carrier_booking_no ?? ''} ${r.bl_number ?? ''}`
      setCarrierNos(m)
    })
    return () => { live = false }
  }, [idKey, seesProfit])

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
  const [status, setStatus] = useState('')
  const [pol, setPol] = useState('')
  const [pod, setPod] = useState('')
  const [shownN, setShownN] = useState(PAGE)
  const now = useMemo(() => Date.now(), [])
  const isCutoffWeek = useMemo(() => (b: Booking) => {
    const c = cutoffOf(b); if (!c || b.direction !== 'Export') return false
    const t = Date.parse(c); return t >= now - DAY && t <= now + 7 * DAY
  }, [now])
  const isClosed = useMemo(() => (b: Booking) => ['Empty returned', 'Closed', 'Cancelled'].includes(statusOf.get(b.id) ?? ''), [statusOf])
  const inTab = useMemo(() => (b: Booking, t: Tab) => t === 'all' || (t === 'Export' || t === 'Import' ? b.direction === t
    : t === 'cutoff' ? isCutoffWeek(b) : t === 'hold' ? statusOf.get(b.id) === 'Hold' : isClosed(b)), [isCutoffWeek, isClosed, statusOf])
  const counts = useMemo(() => {
    const c: Record<Tab, number> = { all: 0, Export: 0, Import: 0, cutoff: 0, hold: 0, closed: 0 }
    for (const b of shown) for (const t of Object.keys(c) as Tab[]) if (inTab(b, t)) c[t] += 1
    return c
  }, [shown, inTab])
  const pols = useMemo(() => [...new Set(shown.map((b) => b.pol).filter(Boolean))].sort(), [shown])
  const pods = useMemo(() => [...new Set(shown.map((b) => b.pod).filter(Boolean))].sort(), [shown])
  const statuses = useMemo(() => [...new Set(statusOf.values())].sort(), [statusOf])

  const rows = useMemo(() => {
    const q = find.trim().toLowerCase()
    return shown
      .filter((b) => inTab(b, tab) && (!status || statusOf.get(b.id) === status) && (!pol || b.pol === pol) && (!pod || b.pod === pod))
      .filter((b) => !q || [b.bookingRef, b.mblNo, b.hblNo, b.dbId ? carrierNos[b.dbId] : '', b.customerReference, b.bookingPartyName, (b.containerNos ?? []).join(' ')]
        .some((v) => (v ?? '').toLowerCase().includes(q)))
      .sort((a, b) => b.bookingRef.localeCompare(a.bookingRef))
  }, [shown, inTab, tab, status, statusOf, pol, pod, find, carrierNos])

  const boxesLine = (b: Booking) => {
    const qty = b.containerQty || Number(String(b.numberOfContainers ?? '').match(/\d+/)?.[0] ?? 0)
    const size = bookingSizeGroup(b.sizeOfContainer ?? null, b.containerType)
    const s = b.dbId ? st.map.get(b.dbId) : undefined
    const status = statusOf.get(b.id) ?? ''
    const sub = !s ? '' : b.direction === 'Import' ? (s.picked ? `${s.picked} attached` : 'Agent booking')
      : s.returned && s.returned === s.picked ? 'Returned' : s.picked ? (status === 'Gated in' || status === 'BL approved' ? `${s.atPort} of ${qty} gated in` : `${s.picked} of ${qty} out`)
      : `${s.allocated} of ${qty} allocated`
    return { main: qty ? `${qty} × ${size}` : size || '—', sub, qty, s }
  }
  const vesselLine = (b: Booking) => {
    const st2 = statusOf.get(b.id) ?? ''
    const sailed = ['Sailed', 'BL released', 'Arrived', 'Delivered', 'Empty returned', 'Closed'].includes(st2)
    if (b.direction === 'Import') return b.eta ? `${sailed ? 'ETA' : 'ETA'} ${fmtDate(b.eta)}` : ''
    if (sailed && b.etd) return `Sailed ${fmtDate(b.etd)}`
    const c = cutoffOf(b); return c ? `Cut-off ${fmtDate(c)}` : b.etd ? `ETD ${fmtDate(b.etd)}` : ''
  }

  const csv = useMemo(() => rows.map((b) => {
    const bx = boxesLine(b)
    const r: Record<string, string> = {
      Booking: b.bookingRef, Customer: b.bookingPartyName ?? '', Direction: b.direction, POL: b.pol ?? '', POD: b.pod ?? '',
      Vessel: [b.vesselName, b.voyageNo].filter(Boolean).join(' '), 'Cut-off': cutoffOf(b) ? fmtDate(cutoffOf(b)) : '', Boxes: bx.main,
      Status: statusOf.get(b.id) ?? '', 'Next step': nextStepFor(statusOf.get(b.id) ?? '', b.direction, bx.s, bx.qty),
    }
    if (seesProfit) r.Profit = money(b.dbId ? profit.get(b.dbId) : undefined)
    return r
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [rows, statusOf, st, profit, seesProfit])

  const sel = 'h-9 rounded-input border border-border bg-surface px-2 text-fs-body text-text'
  const TABS: { key: Tab; label: string }[] = [
    { key: 'all', label: 'All' }, { key: 'Export', label: 'Export' }, { key: 'Import', label: 'Import' },
    { key: 'cutoff', label: 'Cut-off this week' }, { key: 'hold', label: 'On hold' }, { key: 'closed', label: 'Closed' },
  ]

  return (
    <div className="space-y-4">
      <PageHeader title="NVOCC bookings" subtitle={`${listLoaded ? `${counts.all} bookings` : 'Loading bookings'} · KLNVO series${testCount && !showTest ? ' · test bookings are not counted' : ''}`}
        actions={<div className="flex gap-2"><CsvButton filename="nvocc-bookings" rows={csv} label="Export" />
          <button type="button" onClick={() => setWizardOpen(true)} className="rounded-btn bg-primary px-3 py-1.5 text-fs-body font-medium text-primary-ink shadow-sm hover:bg-primary-hover">New NVOCC booking</button></div>} />
      {st.missing && <p className="rounded-card border border-border bg-surface-head px-3 py-2 text-fs-caption text-text-2">Box-based status is not switched on yet (1004). The status column shows the old milestone status until it is.</p>}
      <Tabs tabs={TABS.map((t) => ({ key: t.key, label: t.label, badge: counts[t.key] }))} active={tab} onChange={(k) => { setTab(k as Tab); setShownN(PAGE) }} />
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[220px] flex-1 sm:max-w-sm">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
          <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Booking, customer, BL or container" aria-label="Search bookings"
            className="h-9 w-full rounded-input border border-border bg-surface pl-8 pr-3 text-fs-body text-text focus:border-accent focus:outline-none" />
        </label>
        <select className={sel} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">Status</option>{statuses.map((s) => <option key={s}>{s}</option>)}</select>
        <select className={sel} value={pol} onChange={(e) => setPol(e.target.value)} aria-label="POL"><option value="">POL</option>{pols.map((s) => <option key={s}>{s}</option>)}</select>
        <select className={sel} value={pod} onChange={(e) => setPod(e.target.value)} aria-label="POD"><option value="">POD</option>{pods.map((s) => <option key={s}>{s}</option>)}</select>
        <SavedFilters<{ find: string; status: string; pol: string; pod: string }> screen="nvocc" current={{ find, status, pol, pod }}
          onApply={(x) => { setFind(x.find ?? ''); setStatus(x.status ?? ''); setPol(x.pol ?? ''); setPod(x.pod ?? '') }} />
        {admin && testCount > 0 && (
          <label className="flex cursor-pointer items-center gap-2 text-fs-caption text-text-muted">
            <input type="checkbox" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} /> Show {testCount} test
          </label>
        )}
      </div>
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-fs-body">
            <thead className="bg-surface-head text-fs-caption uppercase tracking-wide text-text-muted">
              <tr><th className="px-4 py-2.5">Booking</th><th className="px-3 py-2.5">Route</th><th className="px-3 py-2.5">Vessel and cut-off</th><th className="px-3 py-2.5">Boxes</th>
                <th className="px-3 py-2.5">Status</th><th className="px-3 py-2.5">Next step</th>{seesProfit && <th className="px-4 py-2.5 text-right">Profit</th>}</tr>
            </thead>
            <tbody>
              {rows.slice(0, shownN).map((b) => {
                const bx = boxesLine(b); const s = statusOf.get(b.id) ?? ''
                return (
                  <tr key={b.id} onClick={() => navigate(`/nvocc/${b.id}`)} className="cursor-pointer border-t border-border hover:bg-surface-head">
                    <td className="px-4 py-2.5"><div className="font-mono font-medium text-text">{b.bookingRef}{b.isTest && <span className="ml-2 text-fs-caption text-text-muted">test</span>}</div><div className="text-fs-caption text-text-muted">{b.bookingPartyName}</div></td>
                    <td className="px-3 py-2.5"><div className="text-text">{b.pol} → {b.pod}</div><div className="text-fs-caption text-text-muted">{b.direction}</div></td>
                    <td className="px-3 py-2.5"><div className="text-text">{[b.vesselName, b.voyageNo].filter(Boolean).join(' ') || '—'}</div><div className="text-fs-caption text-text-muted">{vesselLine(b)}</div></td>
                    <td className="px-3 py-2.5"><div className="text-text">{bx.main}</div><div className="text-fs-caption text-text-muted">{bx.sub}</div></td>
                    <td className="px-3 py-2.5"><Chip variant={CHIP[s] ?? 'booked'}>{s || '—'}</Chip></td>
                    <td className="px-3 py-2.5 text-text-2">{nextStepFor(s, b.direction, bx.s, bx.qty)}</td>
                    {seesProfit && <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-text"><ProfitCell m={b.dbId ? profit.get(b.dbId) : undefined} /></td>}
                  </tr>
                )
              })}
              {!rows.length && <tr><td colSpan={7} className="px-4 py-8 text-center text-text-muted">{listLoaded ? 'No bookings here.' : 'Loading bookings…'}</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between border-t border-border px-4 py-2.5 text-fs-caption text-text-muted">
          <span>Showing {Math.min(shownN, rows.length)} of {rows.length} · newest booking first{seesProfit ? ' · Profit column is Admin only' : ''}</span>
          {rows.length > shownN && <button type="button" className="text-accent" onClick={() => setShownN((n) => n + PAGE)}>Show more</button>}
        </div>
      </Card>
      <NewBookingWizard open={wizardOpen} onClose={() => setWizardOpen(false)} onCreated={(id) => { setWizardOpen(false); navigate(`/nvocc/${id}`) }} />
    </div>
  )
}
