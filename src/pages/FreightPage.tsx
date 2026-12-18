import { useEffect, useMemo, useState } from 'react'
import { DirectionBadge } from '../components/ui/DirectionBadge'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { EmptyState } from '../components/ui/EmptyState'
import { fmtDate } from '../lib/dates'
import { InlineRemark, InlineStatus, AtRiskBadge, useAtRisk } from '../components/list/InlineCells'
import { useAccess } from '../lib/access'
import { DataTable } from '../components/ui/DataTable'
import { FilterChips } from '../components/ui/FilterChips'
import { PageHeader } from '../components/ui/PageHeader'
import { containersLabel } from '../lib/rksBookingStatus'
import { Plus, Trash2, Link2, Boxes, Ship, DollarSign, ClipboardCheck } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { StatKpi } from '../components/ui/StatKpi'
import * as kpi from '../lib/kpi'
import { CsvButton } from '../components/ui/CsvButton'
import { SavedFilters } from '../components/list/SavedFilters'
import { BookingFilterPanel } from '../components/list/BookingFilterPanel'
import { parseSort, sortBookings, SORT_LABEL, type SortMode } from '../lib/bookingOrder'
import { applyFilters, decidedStatus, emptyFilters, filtersFromParams, filtersToParams, hasFilters, polOf, type BookingFilters } from '../lib/bookingFilters'
import { useLastFilter } from '../components/list/useLastFilter'
import { readReportIds } from '../components/reports/ops/openBookings'
import { useSavedColumns } from '../components/list/useSavedColumns'
import { ColumnChooser } from '../components/list/ColumnChooser'
import { Badge } from '../components/ui/Badge'
import { Modal } from '../components/ui/Modal'
import { Field, Select, TextInput } from '../components/ui/Field'
import { useDataStore } from '../store/useDataStore'
import { useCompanyKind, useFfKind, useRksLook } from '../lib/company'
import { OpsBookings } from '../components/ops/OpsBookings'
import { lifecyclePct } from '../components/ff/LifecycleTab'
import { LifecycleListBar } from '../components/ff/LifecycleVesselLine'
import { deriveVesselStatus } from '../lib/lifecycleVessel'
import { DsrPage } from '../components/dsr/DsrPage'
import { RksBookingWizard } from '../components/ff/RksBookingWizard'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { ffGp, INCOTERMS } from '../lib/ff'
import { useIsAdminView } from '../components/ui/AdminOnlyTag'
import { PartySearchField } from '../components/nvocc/PartySearchField'
import { VendorSearchField } from '../components/masters/VendorSearchField'
import { LanePortField, laneKindOf, type LaneKind } from '../components/ff/LanePortField'
import { useOptionList } from '../lib/optionLists'
import type { FfLegDraft, FfMode, FfShipment, FfVendorRole } from '../lib/types'
import { FF_STAGE_TONE as STAGE_TONE } from '../lib/statusTone'
import { DraftBookings, type BookingDraft } from '../components/ff/DraftBookings'
import { profitTone } from '../lib/profitTone'

const CHIPS = [['all', 'All'], ['sea-export', 'Sea export'], ['sea-import', 'Sea import'], ['air', 'Air'], ['road', 'Road'], ['hold', 'On hold'], ['dsr', 'DSR']] as const

/** T2: the RKS company gets the redesigned list (04 Bookings); Kinetic keeps this page. */
export function FreightPage() {
  return useRksLook() ? <OpsBookings /> : <LegacyFreightPage /> // P0 + K19: Kinetic's KLF runs on the RKS list (one code path)
}

function LegacyFreightPage() {
  const kind = useFfKind()
  // 1240: GP, P&L and margin are Admin only
  const seesProfit = useIsAdminView()
  const navigate = useNavigate()
  const [wizardOpen, setWizardOpen] = useState(false)
  const [draft, setDraft] = useState<BookingDraft | null>(null)
  const [draftKey, setDraftKey] = useState(0)
  const [params, setParams] = useSearchParams()
  const [agentPrefill, setAgentPrefill] = useState<string | null>(null)
  // /freight?newAgent=<id> comes from an agent's detail: open New booking with that agent filled in
  useEffect(() => {
    const a = params.get('newAgent')
    const drop = (...ks: string[]) => setParams((p) => { const n = new URLSearchParams(p); ks.forEach((k) => n.delete(k)); return n }, { replace: true })
    if (a && kind === 'rks') { setAgentPrefill(a); setWizardOpen(true); drop('newAgent') }
    // /freight?new=1 comes from Home's "+ New booking" (and from the Kinetic Bookings page)
    else if (params.get('new') === '1') { setWizardOpen(true); drop('new') }
  }, [params, kind, setParams])
  const { ffShipments, fetchFfShipments } = useDataStore()

  useEffect(() => {
    fetchFfShipments()
  }, [fetchFfShipments])

  // Test shipments stay out of the list and every figure unless an Admin ticks the box.
  const [showTest, setShowTest] = useState(false)
  const me = useCurrentUser()
  const asRole = useAuthStore((s) => s.viewAsRole)
  const isAdmin = (asRole ?? me?.role) === 'admin'
  const testCount = ffShipments.filter((f) => !f.parentId && f.isTest).length
  const [stageFilter, setStageFilter] = useState('')
  const access = useAccess()
  const atRisk = useAtRisk()
  const [riskOnly, setRiskOnly] = useState(false)
  const canEditRows = access.can('rb.shipment.use')
  const canHoldRows = access.can('rb.hold.use')
  // Part E: /freight?view=dsr opens on the DSR chip (the party page's Customer sheet button links here)
  const [chip, setChip] = useState<'all' | 'sea-export' | 'sea-import' | 'air' | 'road' | 'hold' | 'dsr'>(() => params.get('view') === 'dsr' ? 'dsr' : 'all')
  const [showFilters, setShowFilters] = useState(false)
  const RKS_COLS = [{ key: 'customer', label: 'Customer' }, { key: 'lane', label: 'Route' }, { key: 'containers', label: 'Containers' }, { key: 'stage', label: 'Status' }, { key: 'etd', label: 'ETD' }, { key: 'remark', label: 'Remark' }]
  const allCols = RKS_COLS.map((c) => c.key)
  const [cols, setCols] = useSavedColumns('rks-bookings-v3', allCols, allCols)
  const show = (k: string) => kind !== 'rks' || cols.includes(k)
  // R4: the Filters panel. The page address is the truth (so a link keeps the filters); the last choice is remembered per person and used only when the address has none.
  const filters = useMemo(() => filtersFromParams(params), [params])
  const setFilters = (f: BookingFilters) => setParams((p) => filtersToParams(p, f), { replace: true })
  // Sort by: the page address keeps it (a link keeps the order) and the last choice is remembered with the filters.
  const sortMode = useMemo<SortMode>(() => parseSort(params.get('sort')), [params])
  const setSortMode = (m: SortMode) => setParams((p) => { const n = new URLSearchParams(p); if (m === 'newest') n.delete('sort'); else n.set('sort', m); return n }, { replace: true })
  const lastApplied = useMemo(() => ({ stage: stageFilter, f: filters, sort: sortMode }), [stageFilter, filters, sortMode])
  useLastFilter<{ stage: string; f?: BookingFilters; sort?: SortMode }>('rks-bookings', lastApplied, (v) => {
    setStageFilter(v.stage ?? '')
    if (v.sort && !new URLSearchParams(window.location.search).get('sort')) setSortMode(parseSort(v.sort))
    if (v.f && !hasFilters(filtersFromParams(new URLSearchParams(window.location.search)))) setFilters({ ...emptyFilters(), ...v.f })
  })
  // I8 bulk: pick rows and export them. Bulk can export only; it never approves, finalises or releases.
  // A number on the RKS Home opens this list as /freight?kpi=<key>: the rows come from the same definition the Home counted with.
  const kpiKey = kind === 'rks' ? params.get('kpi') : null
  const [kpiIds, setKpiIds] = useState<Set<string> | null>(null)
  useEffect(() => {
    if (!kpiKey) { setKpiIds(null); return }
    // a tile on the Reports page: the ids it counted were kept in the session (final decisions D)
    if (kpiKey === 'report') { setKpiIds(new Set(readReportIds()?.ids ?? [])); return }
    let live = true
    void import('../lib/rksHome').then(({ loadHomeData }) => loadHomeData()).then((d) => { if (live) { const rows = kpi.homeKpiRows(kpiKey, d); setKpiIds(rows ? new Set(rows.map((r) => r.id)) : null) } })
    return () => { live = false }
  }, [kpiKey])
  const parents = useMemo(() => ffShipments.filter((f) => !f.parentId && (showTest || !f.isTest) && (!kpiKey || !kpiIds || (!!f.dbId && kpiIds.has(f.dbId)))), [ffShipments, showTest, kpiKey, kpiIds])

  /**
   * GP is two figures, never one.
   *
   * Adding a shipment still carrying quoted buy figures to one whose vendor
   * bills have all arrived gives a number that is true of neither set -- it
   * read "$-50" while the listed GPs added to roughly $2,150 (spec M6). A
   * shipment is estimated until every vendor line is billed, and then it is
   * actual, and the two are shown apart.
   */
  const kpis = useMemo(() => {
    return {
      total: parents.length,
      open: kpi.ffOpen(parents).length,
      inTransit: kpi.ffInTransit(parents).length,
      gp: kpi.gpSplit(parents),
      docs: kpi.ffInDocumentation(parents).length,
      // RKS: counted from the ticked lifecycle, never from the old stage
      notStarted: parents.filter((f) => (f.lcDone ?? 0) === 0 && f.workflowStatus !== 'Cancelled').length,
      inProgress: parents.filter((f) => (f.lcDone ?? 0) > 0 && !f.lcClosed && f.workflowStatus !== 'Cancelled').length,
      openLc: parents.filter((f) => !f.lcClosed && f.workflowStatus !== 'Cancelled').length,
    }
  }, [parents])

  // 1360: Kinetic keeps Forwarding and NVOCC bookings in this one list; ?service=nvocc or ?service=ff narrows it (the old NVOCC page links here)
  const kinetic = useCompanyKind() === 'kinetic'
  const service = kinetic ? (params.get('service') === 'nvocc' ? 'nvocc' : params.get('service') === 'ff' ? 'ff' : '') : ''
  const setService = (v: string) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set('service', v); else n.delete('service'); return n }, { replace: true })
  const serviceOk = (f: FfShipment) => !service || (service === 'nvocc' ? !!f.nvocc : !f.nvocc)
  const chipOk = (f: FfShipment) => serviceOk(f) && (chip === 'all' || (chip === 'hold' ? !!f.onHold
    : chip === 'air' ? f.mode === 'Air' : chip === 'road' ? f.mode === 'Road'
    : String(f.mode).startsWith('Sea') && f.bookingType === (chip === 'sea-export' ? 'Export' : 'Import')))
  const chipRows = useMemo(() => parents.filter((f) => chipOk(f) && (!riskOnly || atRisk.has(f.dbId ?? '')) && (!stageFilter || (f.lcStage ?? 'Not started') === stageFilter)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parents, chip, stageFilter, riskOnly, atRisk, service])
  // the whole filtered list is sorted (there is no paging), so the order holds across every row
  const rksRows = useMemo(() => sortBookings(applyFilters(chipRows, filters), sortMode), [chipRows, filters, sortMode])
  const openCount = parents.filter((f) => !f.lcClosed && f.workflowStatus !== 'Cancelled').length
  const holdCount = parents.filter((f) => f.onHold).length

  const shipmentRows = useMemo(
    () =>
      // RKS: the file holds exactly the rows on screen (chips, stage and Filters applied) and only the columns the person has switched on
      (kind === 'rks' ? rksRows : parents).map((f) => kind === 'rks' ? ({
        Booking: f.ref,
        ...(kinetic ? { Service: f.nvocc ? 'NVOCC' : 'Forwarding' } : {}),
        Type: f.bookingType ?? '',
        ...(show('customer') ? { Customer: f.customerName } : {}),
        ...(show('lane') ? { POL: polOf(f), POD: f.destination ?? '', FPOD: f.fpod ?? '' } : {}),
        ...(show('containers') ? { Containers: containersLabel(f) || '' } : {}),
        ...(show('stage') ? { Status: decidedStatus(f) } : {}),
        ...(show('etd') ? { ETD: f.polEtd ? fmtDate(f.polEtd) : '' } : {}),
      }) : ({
        Ref: f.ref,
        Mode: f.mode,
        Customer: f.customerName,
        Origin: f.origin,
        Destination: f.destination,
        Sell: f.sellAmount, ...(seesProfit ? { GP: ffGp(f).value } : {}),
        Stage: f.stage,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parents, rksRows, kind, cols, seesProfit],
  )

  return (
    <div className="space-y-5">
      {kind === 'rks' && (
        <PageHeader
          title="Bookings"
          subtitle={`${openCount} open · ${holdCount} on hold${hasFilters(filters) || chip !== 'all' || stageFilter ? ` · showing ${rksRows.length} of ${parents.length}` : ''}`}
          actions={<>
            <Button size="sm" variant="secondary" onClick={() => setShowFilters((v) => !v)}>Filters</Button>
            <Button size="sm" onClick={() => setWizardOpen(true)}><Plus size={14} /> New booking</Button>
          </>}
        />
      )}
      {kind === 'rks' && (
        <FilterChips
          options={CHIPS.filter((c) => c[0] !== 'dsr' || kind === 'rks').map((c) => c[1])}
          value={CHIPS.find((c) => c[0] === chip)?.[1] ?? 'All'}
          onChange={(l) => setChip((CHIPS.find((c) => c[1] === l)?.[0] ?? 'all') as typeof chip)}
        />
      )}
      <div className={`flex flex-wrap items-center justify-between gap-3 ${kind === 'rks' ? 'hidden' : ''}`}>
        <div>
          <h1 className="text-2xl font-bold">{kind === 'rks' ? 'Bookings' : 'Freight FWD'}</h1>
          <p className="mt-1 text-sm text-muted">
            {kind === 'rks'
              ? 'We arrange carriage: House and Master documents for every booking, with its lifecycle and containers.'
              : `We arrange carriage — House + Master documents, multi-vendor buy vs one consolidated sell.${seesProfit ? ' GP = client sell − sum of every vendor bill.' : ''}`}
          </p>
        </div>
        <Button onClick={() => setWizardOpen(true)}>
          <Plus size={15} /> {kind === 'rks' ? 'New booking' : 'New FF booking'}
        </Button>
      </div>

      {kpiKey && (
        <p className="flex flex-wrap items-center gap-2 rounded-btn bg-primary/10 px-3 py-2 text-sm text-heading">
          Showing: <b>{kpiKey === 'report' ? (readReportIds()?.label ?? 'Bookings from Reports') : kpi.HOME_KPI_LABEL[kpiKey] ?? kpiKey}</b>{kpiIds ? ` (${kpiIds.size})` : ' …'}
          <button className="ml-auto text-xs font-semibold text-primary hover:underline" onClick={() => setParams({}, { replace: true })}>Show all bookings</button>
        </p>
      )}

      {isAdmin && testCount > 0 && (
        <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
          <input type="checkbox" className="accent-primary" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} />
          Show {testCount} test shipment{testCount === 1 ? '' : 's'}. They are left out of the list and the figures unless you tick this.
        </label>
      )}

      {/* KPI row */}
      <div className={`grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6 ${kind === 'rks' ? 'hidden' : ''}`}>
        <StatKpi label="Total Shipments" value={kpis.total} icon={<Boxes size={17} />} tint="#ECFDF5" color="#10B981" />
        <StatKpi label="Open" value={kind === 'rks' ? kpis.openLc : kpis.open} icon={<ClipboardCheck size={17} />} tint="#EFF6FF" color="#3B82F6" />
        <StatKpi label={kind === 'rks' ? 'Not started' : 'In Transit'} value={kind === 'rks' ? kpis.notStarted : kpis.inTransit} icon={<Ship size={17} />} tint="#F5F3FF" color="#8B5CF6" />
        <StatKpi label={kind === 'rks' ? 'In progress' : 'In Documentation'} value={kind === 'rks' ? kpis.inProgress : kpis.docs} icon={<Link2 size={17} />} tint="#FEFCE8" color="#F59E0B" />
        {kind !== 'rks' && seesProfit && <StatKpi
          label={`Estimated GP (${kpis.gp.estimatedCount})`}
          value={`$${Math.round(kpis.gp.estimated).toLocaleString()}`}
          valueClassName={profitTone(kpis.gp.estimated)}
          icon={<DollarSign size={17} />}
          tint="#FFF7ED"
          color="#F97316"
        />}
        {kind !== 'rks' && seesProfit && <StatKpi
          label={`Actual GP (${kpis.gp.actualCount})`}
          value={`$${Math.round(kpis.gp.actual).toLocaleString()}`}
          valueClassName={profitTone(kpis.gp.actual)}
          icon={<DollarSign size={17} />}
          tint="#ECFDF5"
          color="#10B981"
        />}
      </div>

      {kind !== 'rks' && seesProfit && <p className="text-xs text-muted">
        Estimated GP covers shipments still carrying quoted buy figures; actual GP covers
        those whose vendor bills have all arrived. They are never added together.
      </p>}

      {kind === 'rks' && chip !== 'dsr' && <DraftBookings reloadKey={draftKey} onOpen={(d) => { setDraft(d); setWizardOpen(true) }} />}
      {kind === 'rks' && chip !== 'dsr' && <BookingFilterPanel rows={parents} value={filters} onChange={setFilters} open={showFilters} />}

      {kind === 'rks' && chip === 'dsr' ? <DsrPage /> : (
      <Card className="overflow-hidden">
        <div className={`flex items-center justify-end gap-3 border-b border-line px-4 py-2.5 max-md:flex-wrap max-md:justify-start ${kind === 'rks' && !showFilters ? 'hidden' : ''} ${kind === 'rks' ? 'max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-40 max-md:rounded-t-card max-md:border-t max-md:bg-card max-md:p-4 max-md:shadow-sh' : ''}`}>
          {kind === 'rks' && (
            <select aria-label="Stage" value={stageFilter} onChange={(e) => setStageFilter(e.target.value)} className="mr-auto rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading focus:border-primary focus:outline-none">
              <option value="">All stages</option>
              {Array.from(new Set(parents.map((f) => f.lcStage ?? 'Not started'))).map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          )}
          {kind === 'rks' && atRisk.size > 0 && <label className="flex items-center gap-1.5 text-xs text-body"><input type="checkbox" className="accent-primary" checked={riskOnly} onChange={(e) => setRiskOnly(e.target.checked)} /> Show at-risk only ({atRisk.size})</label>}
          {kind === 'rks' && <ColumnChooser columns={RKS_COLS} visible={cols} onChange={setCols} />}
          {kind === 'rks' && <SavedFilters<{ stage: string }> screen="rks-bookings" current={{ stage: stageFilter }} onApply={(x) => setStageFilter(x.stage ?? '')} />}
          <Link to="/tracker" className="text-xs font-medium text-link hover:underline">Filter, save and page in Tracker →</Link>
          {kind === 'rks' && <Button size="sm" className="md:hidden" onClick={() => setShowFilters(false)}>Apply</Button>}
          <CsvButton filename="freight-shipments" rows={shipmentRows} />
        </div>
        <div className="flex items-center gap-4 border-b border-line px-4 py-2 text-xs">
          {kind === 'rks' && (
            <select aria-label="Sort by" value={sortMode} onChange={(e) => setSortMode(e.target.value as SortMode)} className="rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading focus:border-primary focus:outline-none">
              {(['newest', 'oldest', 'date'] as SortMode[]).map((m) => <option key={m} value={m}>Sort by: {SORT_LABEL[m]}</option>)}
            </select>
          )}
          {kind === 'rks' && kinetic && (
            <select aria-label="Service" value={service} onChange={(e) => setService(e.target.value)} className="rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading focus:border-primary focus:outline-none">
              <option value="">All services</option>
              <option value="ff">Forwarding</option>
              <option value="nvocc">NVOCC</option>
            </select>
          )}
          {kind === 'rks' && <CsvButton filename="freight-shipments" rows={shipmentRows} label="Export" />}
          {/* K3 (Siddharth A3): Quotations and Rate cards are removed for Kinetic. RKS keeps Rate cards for Admin. */}
          {kind === 'rks' && (asRole ?? me?.role) === 'admin' && <Link to="/freight/rate-cards" className="font-medium text-link hover:underline">Rate cards</Link>}
        </div>
        {kind === 'rks' && (
          <ul className="divide-y divide-line md:hidden">
            {rksRows.map((f) => (
              <li key={f.id}>
                <button type="button" onClick={() => navigate(`/freight/${f.id}`)} className="block w-full px-4 py-3 text-left active:bg-surface-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[13px] font-semibold text-link">{f.ref}</span>
                    <span className="flex items-center gap-1.5 text-xs text-body">
                      {f.nvocc && <span className="rounded-badge bg-ink/10 px-1.5 py-0.5 text-[11px] font-semibold text-ink">NVOCC</span>}
                      {f.bookingType && <span className="rounded-badge bg-primary/10 px-1.5 py-0.5 text-[11px] font-semibold text-primary">{f.bookingType}</span>}
                      {f.mode}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-sm text-heading">{f.customerName}</p>
                  <p className="truncate text-xs text-muted">{f.portOfLoading || f.origin} → {f.destination}</p>
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
                    <span className="truncate text-heading">{f.lcStage ?? 'Not started'}</span>
                    <span className="font-mono text-[11px] text-muted">{lifecyclePct(f.lcDone, f.lcTotal)}%</span>
                  </div>
                  <LifecycleListBar stepsDone={f.lcDone ?? 0} totalSteps={f.lcTotal ?? 0} mode={f.mode === 'Air' ? 'air' : 'sea'} status={deriveVesselStatus(f).status} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {kind === 'rks' && (
          <div className="max-md:hidden">
            <DataTable
              stickyFirst
              screen="rks-bookings"
              rows={rksRows}
              rowKey={(f) => f.id}
              onRowClick={(f) => navigate(`/freight/${f.id}`)}
              empty={{ title: 'No bookings here', hint: 'Change the chip, or make a new booking.' }}
              columns={[
                { key: 'ref', header: 'Booking', render: (f) => <span className="font-semibold text-ink">{f.ref}{f.nvocc && <span className="ml-2 rounded-badge bg-ink/10 px-1.5 py-0.5 text-[10px] font-semibold text-ink" title="NVOCC booking on Kinetic boxes">NVOCC</span>}{f.bookingType && <span className="ml-2"><DirectionBadge type={f.bookingType} small /></span>}{atRisk.has(f.dbId ?? '') && <span className="ml-2"><AtRiskBadge reasons={atRisk.get(f.dbId ?? '')} /></span>}</span> },
                ...(show('customer') ? [{ key: 'customer', header: 'Customer', render: (f: FfShipment) => f.customerName }] : []),
                ...(show('lane') ? [{ key: 'lane', header: 'Route', render: (f: FfShipment) => `${f.portOfLoading || f.origin || '—'} → ${f.destination || '—'}${f.fpod && f.fpod !== f.destination ? ` → ${f.fpod}` : ''}` }] : []),
                ...(show('containers') ? [{ key: 'containers', header: 'Containers', render: (f: FfShipment) => containersLabel(f) || '—' }] : []),
                ...(show('stage') ? [{ key: 'stage', header: 'Status', render: (f: FfShipment) => <InlineStatus f={f} canHold={canHoldRows} /> }] : []),
                ...(show('etd') ? [{ key: 'etd', header: 'ETD', align: 'n' as const, render: (f: FfShipment) => (f.polEtd ? fmtDate(f.polEtd) : '—') }] : []),
                ...(show('remark') ? [{ key: 'remark', header: 'Remark', render: (f: FfShipment) => <InlineRemark f={f} canEdit={canEditRows} /> }] : []),
              ]}
            />
          </div>
        )}
        <div className={`overflow-x-auto ${kind === 'rks' ? 'hidden' : ''}`}>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">Ref</th>
                {show('mode') && <th className="px-3 py-3 font-medium">Mode</th>}
                {show('customer') && <th className="px-3 py-3 font-medium">Customer</th>}
                {show('lane') && <th className="px-3 py-3 font-medium">Lane</th>}
                {kind !== 'rks' && <th className="px-3 py-3 font-medium">Sell</th>}
                {kind !== 'rks' && seesProfit && <th className="px-3 py-3 font-medium">GP</th>}
                {show('stage') && <th className="px-3 py-3 font-medium">Stage</th>}
              </tr>
            </thead>
            <tbody>
              {parents.filter((f) => kind !== 'rks' || !stageFilter || (f.lcStage ?? 'Not started') === stageFilter).map((f) => {
                const gp = ffGp(f)
                const children = ffShipments.filter((c) => c.parentId === f.id)
                return (
                  <FfRow
                    key={f.id}
                    shipment={f}
                    gp={gp}
                    childCount={children.length}
                    onClick={() => navigate(`/freight/${f.id}`)}
                    show={show}
                  />
                )
              })}
              {parents.length === 0 && (
                <tr><td colSpan={12}><EmptyState title={kind === 'rks' ? 'No bookings yet' : 'No bookings yet'} hint={kind === 'rks' ? 'Bookings you create appear here with their lifecycle stage.' : (seesProfit ? 'Bookings you create appear here with their lifecycle stage and profit.' : 'Bookings you create appear here with their lifecycle stage.')} action={<Button size="sm" onClick={() => setWizardOpen(true)}><Plus size={14} /> {kind === 'rks' ? 'Create booking' : 'New FF booking'}</Button>} /></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
      )}

      {kind === 'rks' ? (
        <RksBookingWizard
          open={wizardOpen}
          initialAgentId={agentPrefill}
          draft={draft}
          onClose={() => { setWizardOpen(false); setAgentPrefill(null); setDraft(null); setDraftKey((k) => k + 1) }}
          onCreated={(id) => { setWizardOpen(false); setDraft(null); setDraftKey((k) => k + 1); navigate(`/freight/${id}`) }}
        />
      ) : (
        <FfWizard
          open={wizardOpen}
          onClose={() => setWizardOpen(false)}
          onCreated={(id) => { setWizardOpen(false); navigate(`/freight/${id}`) }}
        />
      )}
    </div>
  )
}

function FfRow({
  shipment: f,
  gp,
  childCount,
  onClick,
  show,
}: {
  show: (k: string) => boolean
  shipment: FfShipment
  gp: { value: number; actual: boolean }
  childCount: number
  onClick: () => void
}) {
  const kind = useFfKind()
  // 1240: GP, P&L and margin are Admin only
  const seesProfit = useIsAdminView()
  return (
    <tr
      onClick={onClick}
      className={`cursor-pointer border-b border-line last:border-0 hover:bg-surface-2/60`}
    >
      <td className="px-5 py-3 font-mono text-xs font-medium text-link">
        {f.ref}
        {f.isConsolParent && (
          <span className="ml-1.5 rounded-badge bg-ins px-1.5 py-0.5 text-[10px] font-semibold text-in">
            LCL consol · {childCount} HBL
          </span>
        )}
        {f.linkedNvoccRef && <Link2 size={11} className="ml-1.5 inline text-muted" />}
        {f.creditHold && (
          <span className="ml-1.5 rounded-badge bg-ers px-1.5 py-0.5 text-[10px] font-semibold text-er">
            credit hold
          </span>
        )}
      </td>
      {show('mode') && <td className="px-3 py-3 text-xs text-body">{f.bookingType ? <span className="mr-1.5 rounded-badge bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">{f.bookingType}</span> : null}{f.mode}</td>}
      {show('customer') && <td className="px-3 py-3 text-xs text-body">{f.customerName}</td>}
      {show('lane') && <td className="px-3 py-3 text-xs text-body">{f.portOfLoading || f.origin} → {f.destination} · {f.incoterm}</td>}
      {kind !== 'rks' && <td className={`px-3 py-3 font-mono text-xs ${f.isConsolParent ? 'text-body' : 'amt-sell'}`}>
        {f.isConsolParent ? '—' : `$${f.sellAmount.toLocaleString()}`}
      </td>}
      {kind !== 'rks' && seesProfit && <td className="px-3 py-3 font-mono text-xs">
        {f.isConsolParent ? (
          <span className="text-muted">per child</span>
        ) : (
          <>
            <span className={profitTone(gp.value)}>
              ${gp.value.toLocaleString()}
            </span>
            <span className={`ml-1.5 rounded-badge px-1.5 py-0.5 text-[10px] font-semibold ${gp.actual ? 'bg-oks text-ok' : 'bg-was text-wa'}`}>
              {gp.actual ? 'Actual' : 'Estimated'}
            </span>
          </>
        )}
      </td>}
      {show('stage') && <td className="px-3 py-3">
        {kind === 'rks' ? (
          <div className="min-w-[125px]">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate text-heading">{f.lcStage ?? 'Not started'}</span>
              <span className="font-mono text-[10px] text-muted">{lifecyclePct(f.lcDone, f.lcTotal)}%</span>
            </div>
            <LifecycleListBar
              stepsDone={f.lcDone ?? 0}
              totalSteps={f.lcTotal ?? 0}
              mode={f.mode === 'Air' ? 'air' : 'sea'}
              status={deriveVesselStatus(f).status}
            />
          </div>
        ) : (
          <Badge tone={STAGE_TONE[f.stage]} label={f.stage} />
        )}
      </td>}
    </tr>
  )
}

/* ── New FF booking wizard (flow 1) ──────────────────────────── */

interface DraftVendorLine {
  role: FfVendorRole
  vendorId: string
  vendorName: string
  buyAmount: number
}

function FfWizard({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const createFfShipment = useDataStore((s) => s.createFfShipment)
  const [mode, setMode] = useState<FfMode>('Sea FCL')
  const [isConsol, setIsConsol] = useState(false)

  // Parties -- from the shared Parties master, not a list of eight mock names.
  const [customerId, setCustomerId] = useState<string | null>(null)
  const [customerName, setCustomerName] = useState('')
  const [shipperId, setShipperId] = useState<string | null>(null)
  const [shipper, setShipper] = useState('')
  const [consigneeId, setConsigneeId] = useState<string | null>(null)
  const [consignee, setConsignee] = useState('')
  const [notifyId, setNotifyId] = useState<string | null>(null)
  const [notify, setNotify] = useState('')

  // Lane -- ports, never free text. Production holds "jjjjj to j" because this
  // used to be two open text boxes.
  const [origin, setOrigin] = useState('')
  const [originId, setOriginId] = useState<string | null>(null)
  const [destination, setDestination] = useState('')
  const [destinationId, setDestinationId] = useState<string | null>(null)
  const [legs, setLegs] = useState<FfLegDraft[]>([])
  const vendorRoles = useOptionList('vendor_roles')

  // Cargo
  const [incoterm, setIncoterm] = useState('FOB')
  const [commodity, setCommodity] = useState('')
  const [hsCode, setHsCode] = useState('')
  const [packages, setPackages] = useState('')
  const [grossWeight, setGrossWeight] = useState('')
  const [volume, setVolume] = useState('')
  const [hazardous, setHazardous] = useState(false)
  const [etd, setEtd] = useState('')
  const [eta, setEta] = useState('')

  // Mode-specific
  const [carrierBookingRef, setCarrierBookingRef] = useState('')
  const [awbNo, setAwbNo] = useState('')
  const [airline, setAirline] = useState('')
  const [flightNo, setFlightNo] = useState('')
  const [chargeableWeight, setChargeableWeight] = useState('')
  const [vehicleNo, setVehicleNo] = useState('')
  const [lrNumber, setLrNumber] = useState('')

  const [sell, setSell] = useState(0)
  const [special, setSpecial] = useState('')
  const [daysOfCredit, setDaysOfCredit] = useState(0)
  const [lines, setLines] = useState<DraftVendorLine[]>([
    { role: 'Carrier', vendorId: '', vendorName: '', buyAmount: 0 },
  ])

  const isAir = mode === 'Air'
  const isRoad = mode === 'Road'
  const isSea = !isAir && !isRoad

  const buy = lines.reduce((a, l) => a + l.buyAmount, 0)
  const margin = sell > 0 ? ((sell - buy) / sell) * 100 : 0
  const seesProfit = useIsAdminView()
  const isMulti = mode === 'Multimodal'
  const legsOk = !isMulti || (legs.length > 0 && legs.every((l) => l.originPortId && l.destinationPortId))
  const valid = (!!customerId || isConsol) && !!originId && !!destinationId && legsOk && (isConsol || sell > 0)
  const changeMode = (m: FfMode) => {
    // The lane belongs to a master that depends on the mode, so a lane picked for another mode is cleared.
    if (laneKindOf(m) !== laneKindOf(mode)) { setOrigin(''); setOriginId(null); setDestination(''); setDestinationId(null) }
    if (m !== 'Multimodal') setLegs([])
    setMode(m)
  }
  const newLeg = (): FfLegDraft => ({ mode: 'Sea', origin: '', originPortId: null, destination: '', destinationPortId: null, carrier: '', vesselOrFlight: '', etd: '', eta: '' })
  const patchLeg = (i: number, patch: Partial<FfLegDraft>) => setLegs((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  const reset = () => {
    setCustomerId(null); setCustomerName(''); setShipperId(null); setShipper('')
    setConsigneeId(null); setConsignee(''); setNotifyId(null); setNotify('')
    setOrigin(''); setOriginId(null); setDestination(''); setDestinationId(null); setLegs([]); setSell(0); setIsConsol(false); setSpecial('')
    setCommodity(''); setHsCode(''); setPackages(''); setGrossWeight(''); setVolume('')
    setHazardous(false); setEtd(''); setEta('')
    setCarrierBookingRef(''); setAwbNo(''); setAirline(''); setFlightNo('')
    setChargeableWeight(''); setVehicleNo(''); setLrNumber('')
    setDaysOfCredit(0)
    setLines([{ role: 'Carrier', vendorId: '', vendorName: '', buyAmount: 0 }])
  }

  const submit = () => {
    const id = createFfShipment(
      {
        mode,
        customerId,
        customerName: isConsol ? 'Consolidation (multiple shippers)' : customerName,
        bookingPartyId: customerId,
        shipper, shipperPartyId: shipperId,
        consignee, consigneePartyId: consigneeId,
        notifyParty: notify, notifyPartyId: notifyId,
        origin,
        destination,
        originPortId: originId,
        destinationPortId: destinationId,
        incoterm,
        sellAmount: isConsol ? 0 : sell,
        isConsolParent: isConsol,
        specialHandling: special || null,
        daysOfCredit,
        commodity,
        hsCode,
        packages,
        grossWeightKg: grossWeight,
        volumeM3: volume ? Number(volume) : null,
        hazmatStatus: hazardous ? 'Haz' : 'Non-Haz',
        etd,
        eta,
        // Only the block belonging to this mode is sent; the rest stay null
        // rather than carrying a stale value from a mode the user changed
        // away from mid-form.
        carrierBookingRef: isSea ? carrierBookingRef : null,
        awbNo: isAir ? awbNo : null,
        airline: isAir ? airline : null,
        flightNo: isAir ? flightNo : null,
        chargeableWeightKg: isAir && chargeableWeight ? Number(chargeableWeight) : null,
        vehicleNo: isRoad ? vehicleNo : null,
        lrNumber: isRoad ? lrNumber : null,
      },
      lines
        .filter((l) => l.buyAmount > 0 && l.vendorId)
        .map((l) => ({
          role: l.role,
          vendorId: l.vendorId,
          vendorName: l.vendorName || 'Vendor',
          buyAmount: l.buyAmount,
        })),
      isMulti ? legs : undefined,
    )
    reset()
    onCreated(id)
  }

  return (
    <Modal
      open={open}
      onClose={() => { reset(); onClose() }}
      title="New RKS shipment"
      subtitle="Parties and lane from the shared masters, buy lines per vendor role, one consolidated sell"
      wide
      footer={
        <Button disabled={!valid} className="disabled:opacity-50" onClick={submit}>
          Confirm booking (RKSF ref)
        </Button>
      }
    >
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Mode">
            <Select value={mode} onChange={(e) => changeMode(e.target.value as FfMode)}>
              <option>Sea FCL</option>
              <option>Sea LCL</option>
              <option>Air</option>
              <option>Road</option>
              <option>Multimodal</option>
            </Select>
          </Field>
          <Field label="LCL consolidation (parent/child structure)">
            <Select value={isConsol ? 'yes' : 'no'} onChange={(e) => setIsConsol(e.target.value === 'yes')}>
              <option value="no">No, single unit</option>
              <option value="yes">Yes, parent booking with child HBLs added later</option>
            </Select>
          </Field>
        </div>

        <FormSection title="Parties" hint="All from the shared Parties master, the same firms every booking uses.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {!isConsol && (
              <Field label="Booking party (customer)" required>
                <PartySearchField
                  value={customerName}
                  roles={['Importer', 'Exporter']}
                  commercialRole="Customer"
                  placeholder="Search customer..."
                  onSelect={(p) => { setCustomerId(p.id); setCustomerName(p.name) }}
                />
              </Field>
            )}
            <Field label="Shipper">
              <PartySearchField
                value={shipper}
                roles={['Exporter']}
                commercialRole="Customer"
                placeholder="Search shipper..."
                onSelect={(p) => { setShipperId(p.id); setShipper(p.name) }}
              />
            </Field>
            <Field label="Consignee">
              <PartySearchField
                value={consignee}
                roles={['Importer']}
                commercialRole="Customer"
                placeholder="Search consignee..."
                onSelect={(p) => { setConsigneeId(p.id); setConsignee(p.name) }}
              />
            </Field>
            <Field label="Notify party">
              <PartySearchField
                value={notify}
                roles={['Importer', 'Exporter']}
                commercialRole="Customer"
                placeholder="Search notify party..."
                onSelect={(p) => { setNotifyId(p.id); setNotify(p.name) }}
              />
            </Field>
          </div>
        </FormSection>

        <FormSection title="Lane" hint={isAir ? 'From the airport master.' : isRoad ? 'From the cities and ICDs master.' : 'From the sea port master.'}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Origin" required>
              <LanePortField kind={laneKindOf(mode)} value={origin} onSelect={(p) => { setOrigin(p.name); setOriginId(p.id) }} />
            </Field>
            <Field label="Destination" required>
              <LanePortField kind={laneKindOf(mode)} value={destination} onSelect={(p) => { setDestination(p.name); setDestinationId(p.id) }} />
            </Field>
          </div>
        </FormSection>

        {isMulti && (
          <FormSection title="Legs" hint="One line per leg, in order. Each leg picks its places from the master that fits its mode.">
            <div className="space-y-3">
              {legs.map((l, i) => {
                const k: LaneKind = laneKindOf(l.mode)
                return (
                  <div key={i} className="grid grid-cols-1 gap-2 rounded-btn border border-line p-3 sm:grid-cols-6">
                    <Select value={l.mode} onChange={(e) => patchLeg(i, { mode: e.target.value as FfLegDraft['mode'], origin: '', originPortId: null, destination: '', destinationPortId: null })}>
                      <option>Sea</option><option>Air</option><option>Road</option>
                    </Select>
                    <div className="sm:col-span-2"><LanePortField kind={k} value={l.origin} placeholder="From..." onSelect={(p) => patchLeg(i, { origin: p.name, originPortId: p.id })} /></div>
                    <div className="sm:col-span-2"><LanePortField kind={k} value={l.destination} placeholder="To..." onSelect={(p) => patchLeg(i, { destination: p.name, destinationPortId: p.id })} /></div>
                    <button type="button" onClick={() => setLegs((ls) => ls.filter((_, j) => j !== i))} className="flex h-9 w-9 items-center justify-center rounded-btn text-accent-coral hover:bg-surface-2"><Trash2 size={15} /></button>
                    <TextInput placeholder={l.mode === 'Road' ? 'Transporter' : l.mode === 'Air' ? 'Airline' : 'Carrier'} value={l.carrier} onChange={(e) => patchLeg(i, { carrier: e.target.value })} />
                    <TextInput placeholder={l.mode === 'Road' ? 'Vehicle' : l.mode === 'Air' ? 'Flight' : 'Vessel / voyage'} value={l.vesselOrFlight} onChange={(e) => patchLeg(i, { vesselOrFlight: e.target.value })} />
                    <TextInput type="date" value={l.etd} onChange={(e) => patchLeg(i, { etd: e.target.value })} />
                    <TextInput type="date" value={l.eta} onChange={(e) => patchLeg(i, { eta: e.target.value })} />
                  </div>
                )
              })}
              <Button size="sm" variant="secondary" onClick={() => setLegs((ls) => [...ls, newLeg()])}><Plus size={13} /> Add leg</Button>
              {legs.length === 0 && <p className="text-[11px] text-muted">A multimodal shipment needs at least one leg.</p>}
            </div>
          </FormSection>
        )}

        <FormSection title="Cargo">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Commodity">
              <TextInput value={commodity} onChange={(e) => setCommodity(e.target.value)} placeholder="e.g. General cargo" />
            </Field>
            <Field label="HS code">
              <TextInput value={hsCode} onChange={(e) => setHsCode(e.target.value)} />
            </Field>
            <Field label="Incoterm">
              <Select value={incoterm} onChange={(e) => setIncoterm(e.target.value)}>
                {INCOTERMS.map((i) => <option key={i}>{i}</option>)}
              </Select>
            </Field>
            <Field label="Packages">
              <TextInput value={packages} onChange={(e) => setPackages(e.target.value)} inputMode="numeric" />
            </Field>
            <Field label="Gross weight (kg)">
              <TextInput value={grossWeight} onChange={(e) => setGrossWeight(e.target.value)} inputMode="decimal" />
            </Field>
            <Field label="Volume (cbm)">
              <TextInput value={volume} onChange={(e) => setVolume(e.target.value)} inputMode="decimal" />
            </Field>
            <Field label="ETD">
              <TextInput type="date" value={etd} onChange={(e) => setEtd(e.target.value)} />
            </Field>
            <Field label="ETA">
              <TextInput type="date" value={eta} onChange={(e) => setEta(e.target.value)} />
            </Field>
            <Field label="Hazardous">
              <Select value={hazardous ? 'yes' : 'no'} onChange={(e) => setHazardous(e.target.value === 'yes')}>
                <option value="no">Non-hazardous</option>
                <option value="yes">Hazardous, MSDS required</option>
              </Select>
            </Field>
          </div>
        </FormSection>

        {/* Only the block that belongs to this mode. An air shipment has no
            container and a road shipment has no vessel, so asking for them
            was noise the desk had to ignore. */}
        <FormSection title={isAir ? 'Air' : isRoad ? 'Road' : 'Sea'}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {isSea && (
              <Field label="Carrier booking reference">
                <TextInput value={carrierBookingRef} onChange={(e) => setCarrierBookingRef(e.target.value)} />
              </Field>
            )}
            {isAir && (
              <>
                <Field label="AWB number">
                  <TextInput value={awbNo} onChange={(e) => setAwbNo(e.target.value)} />
                </Field>
                <Field label="Airline">
                  <TextInput value={airline} onChange={(e) => setAirline(e.target.value)} />
                </Field>
                <Field label="Flight number">
                  <TextInput value={flightNo} onChange={(e) => setFlightNo(e.target.value)} />
                </Field>
                <Field label="Chargeable weight (kg)">
                  <TextInput value={chargeableWeight} onChange={(e) => setChargeableWeight(e.target.value)} inputMode="decimal" />
                </Field>
              </>
            )}
            {isRoad && (
              <>
                <Field label="Vehicle number">
                  <TextInput value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value)} />
                </Field>
                <Field label="LR number">
                  <TextInput value={lrNumber} onChange={(e) => setLrNumber(e.target.value)} />
                </Field>
              </>
            )}
            <Field label="Special handling">
              <TextInput value={special} onChange={(e) => setSpecial(e.target.value)} placeholder="None" />
            </Field>
          </div>
        </FormSection>

        <FormSection title="Commercials">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {!isConsol && (
              <Field label="Consolidated client sell (USD)" required>
                <TextInput type="number" value={sell || ''} onChange={(e) => setSell(+e.target.value)} />
              </Field>
            )}
            <Field label="Days of credit">
              <TextInput
                type="number"
                min={0}
                max={60}
                value={daysOfCredit || ''}
                onChange={(e) => setDaysOfCredit(Math.max(0, Math.min(60, +e.target.value || 0)))}
                placeholder="0"
              />
            </Field>
          </div>

          <p className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-muted">
            Buy side, one line per vendor role
          </p>
          <div className="space-y-2">
            {lines.map((l, i) => {
              return (
                <div key={i} className="flex items-center gap-2">
                  <Select
                    value={l.role}
                    onChange={(e) =>
                      setLines((ls) => ls.map((x, j) => (j === i ? { ...x, role: e.target.value as FfVendorRole, vendorId: '', vendorName: '' } : x)))
                    }
                  >
                    {vendorRoles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                  </Select>
                  <div className="min-w-0 flex-1">
                    <VendorSearchField
                      value={l.vendorName}
                      role={l.role}
                      strict
                      onSelect={(v) =>
                        setLines((ls) =>
                          ls.map((x, j) => (j === i ? { ...x, vendorId: v.id, vendorName: v.name } : x)),
                        )
                      }
                    />
                  </div>
                  <TextInput
                    type="number"
                    placeholder="Buy $"
                    value={l.buyAmount || ''}
                    onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, buyAmount: +e.target.value } : x)))}
                  />
                  <button
                    onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-btn text-accent-coral hover:bg-surface-2"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              )
            })}
          </div>
          <Button
            size="sm"
            variant="secondary"
            className="mt-2"
            onClick={() => setLines((ls) => [...ls, { role: 'Trucking', vendorId: '', vendorName: '', buyAmount: 0 }])}
          >
            <Plus size={13} /> Add vendor line
          </Button>

          {!isConsol && sell > 0 && seesProfit && (
            <div className="mt-4 rounded-btn border border-line bg-surface-2/60 p-3 text-sm">
              <span className="text-body">Estimated GP: </span>
              <span className={`font-mono font-semibold ${profitTone(sell - buy)}`}>
                ${(sell - buy).toLocaleString()} ({margin.toFixed(0)}%)
              </span>
            </div>
          )}
        </FormSection>
      </div>
    </Modal>
  )
}

/** A titled group inside the booking form. */
function FormSection({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-card border border-line bg-surface-2/30 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</p>
      {hint && <p className="mb-3 mt-0.5 text-[11px] text-muted">{hint}</p>}
      <div className={hint ? '' : 'mt-3'}>{children}</div>
    </div>
  )
}


