import { RecordHistory } from '../components/admin/RecordHistory'
import { RatesTab } from '../components/finance/RatesTab'
import { BookingInvoicingTab } from '../components/finance/BookingInvoicingTab'
import { RksBookingPage } from '../components/rks-booking/RksBookingPage'
import { DirectionBadge } from '../components/ui/DirectionBadge'
import { RecordComments } from '../components/work/RecordComments'
import { CostingSheet } from '../components/ff/CostingSheet'
import { BookingUnlock } from '../components/ff/BookingUnlock'
import { SendButton } from '../components/ui/SendButton'
import { useEffect, useState } from 'react'
import { Navigate, useParams, useSearchParams, Link } from 'react-router-dom'
import { ErrorBoundary } from '../components/ui/ErrorBoundary'
import { useFfKind } from '../lib/company'
import { FfOverviewTab } from '../components/ff/FfOverviewTab'
import { LifecycleTab, lifecyclePct } from '../components/ff/LifecycleTab'
import { ShipLine } from '../components/ff/ShipLine'
import { MarkNextDone } from '../components/ff/MarkNextDone'
import { Pill } from '../components/ui/Pill'
import { Button } from '../components/ui/Button'
import { bookingStatus, containersLabel } from '../lib/rksBookingStatus'
import { deriveVesselStatus } from '../lib/lifecycleVessel'
import { useLifecycleProgress } from '../lib/lifecycleProgress'
import { NextActionBar } from '../components/ff/NextActionBar'
import { FromQuoteChip } from '../components/ff/FromQuoteChip'
import { MasterPicker } from '../components/masters/MasterPicker'
import { RksDocumentsTab, useDocCount } from '../components/ff/RksDocumentsTab'
import { FfContainersEditor } from '../components/ff/FfContainersEditor'
import { PreviousUse, RksCustoms, RksExceptions, RksFlagBar, RksHazardous } from '../components/ff/RksBookingExtras'
import { type RateLine } from '../components/ff/RateLines'
import { LaneMemory } from '../components/ff/LaneMemory'
import { AgentRatesSection } from '../components/ff/AgentRatesSection'
import { RksCargoSection, RksCroSection, RksEditBar, RksEditProvider, RksShipmentSections } from '../components/ff/RksBookingTabs'
import { ArrowLeft } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Badge } from '../components/ui/Badge'
import { ProgressBar } from '../components/ui/ProgressBar'
import { Tabs } from '../components/ui/Tabs'
import { FieldPill } from '../components/ui/Field'
import { EditableDatePill, EditableDateOnlyPill } from '../components/ui/EditableDatePill'
import { EditableTextPill } from '../components/ui/EditableTextPill'
import { WeightCell } from '../components/ui/WeightCell'
import { StageStepper } from '../components/ui/StageStepper'
import { ContainerActivitiesTab } from '../components/booking/ContainerActivitiesTab'
import { FfContainerActivities } from '../components/ff/FfContainerActivities'
import { FfDocumentsTab } from '../components/booking/FfDocumentsTab'
import { FfDetail } from '../components/ff/FfDetail'
import { SalesOwnerPicker } from '../components/booking/SalesOwnerPicker'
import { InvoiceRecords } from '../components/booking/InvoiceRecords'
import { ReleaseStrip } from '../components/invoicing/InvoicingPanel'
import { useAccess } from '../lib/access'
import { AtRiskBadge, useAtRisk } from '../components/list/InlineCells'
import { OnSoaChip } from '../components/ff/OnSoaChip'
import { StatementChip } from './soa/Statements'
import { WorkPanel } from '../components/work/WorkUi'
import { VendorBillsPanel } from '../components/ff/VendorBillsPanel'
import { LegsPanel } from '../components/ff/LegsPanel'
import { DiscountRequest } from '../components/ff/DiscountRequest'
import { useDataStore } from '../store/useDataStore'
import { ReadFailed } from '../components/ui/ReadFailed'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import {
  FF_STAGES,
  FF_WORKFLOW_STATUSES,
  FF_WORKFLOW_TONE,
  ffCyclePct,
  type FfWorkflowStatus,
} from '../lib/ff'
import { HAZMAT_FIELD_LABELS } from '../lib/types'
import { mockAgents } from '../mocks/masters'
import type { BookingWorkflowStatus, FfShipment, HazmatDetails, HazmatStatus } from '../lib/types'
import { useUrlParam } from '../lib/useUrlState'
import { BackLink } from '../components/ui/BackLink'
import { useSimpleBookings } from '../lib/simpleView'
import { useKlMdView } from '../lib/klMd'
import { BookingGlance } from '../components/md/BookingGlance'

// RKS: Agent details is merged into Shipment details, and Rates (sell only) is its own tab.
const RKS_TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'shipment', label: 'Shipment details' },
  { key: 'container', label: 'Container info' },
  { key: 'rates', label: 'Rates' },
  { key: 'invoicing', label: 'Invoicing' },
  { key: 'documents', label: 'Documents' },
  { key: 'comments', label: 'Comments' },
  { key: 'history', label: 'History' },
]

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'container', label: 'Container info' },
  { key: 'product', label: 'Product info' },
  { key: 'shipment', label: 'Shipment details (O+D)' },
  { key: 'agents', label: 'Agent details' },
  { key: 'yard', label: 'Container yard' },
  { key: 'activities', label: 'Container activities' },
  { key: 'invoicing', label: 'Invoicing' },
  { key: 'documents', label: 'Documents' },
]

/** RKS bookings use the redesigned page (track T3); Kinetic keeps the page below unchanged. */
export function FfDetailPage() {
  const kind = useFfKind()
  const { id } = useParams<{ id: string }>()
  // Simple view (22 Dec): there is no booking page. A link to one (search, Reports, a notification) opens the bookings list on that booking.
  // MD view (F161, 25 Dec): it opens "Booking at a glance", for reading (RKS, and Kinetic with the switch md_view); the simple view alone keeps the list.
  const simple = useSimpleBookings(), md = useKlMdView(), [sp] = useSearchParams()
  // 30 Dec (Siddharth): "Open full booking" and links to a tab (make the invoice, enter the CFS) open the page where that is done, as on a Kinetic NVOCC booking
  if (md && !sp.has('full') && !sp.has('tab')) return <BookingGlance />
  if (simple && !md) return <Navigate to={`/freight?booking=${encodeURIComponent(id ?? '')}`} replace />
  return kind === 'rks' ? <RksBookingPage /> : <FfDetailPageClassic />
}

function FfDetailPageClassic() {
  const { id } = useParams<{ id: string }>()
  const kind = useFfKind()
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name) ?? 'RKS Global Logistics'
  const [prefill, setPrefill] = useState<{ lines: { name: string; chargeCodeId: string | null; amount: number; currency: string; qty?: number; unit?: string }[]; nonce: number } | undefined>()
  const me0 = useCurrentUser()
  // Opens on Overview; a link may ask for a tab (?tab=invoicing).
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it
  const [tab, setTab] = useUrlParam('tab', 'overview', (asked) => TABS.concat(RKS_TABS).some((t) => t.key === asked))
  // Ameya (Dec 12): staff must not see sell rates, so nothing prefills a staff invoice from the rates.
  const { ffShipments, activities, setFfWorkflowStatus, fetchFfShipments, ffFailed } = useDataStore()

  // bug 52: do not flash "not found" while the list is still loading
  const [ffLoaded, setFfLoaded] = useState(false)
  useEffect(() => {
    void Promise.resolve(fetchFfShipments()).finally(() => setFfLoaded(true))
  }, [fetchFfShipments])

  const shipment = ffShipments.find((f) => f.id === id || f.dbId === id)
  const me = useCurrentUser()
  const asRole = useAuthStore((s) => s.viewAsRole)
  const access = useAccess()
  const atRisk = useAtRisk()
  const canEditRates = access.can('rb.rates.use')
  const hasTab = (tab: string) => (tab === 'documents' ? access.can('rb.documents.view') : tab === 'lifecycle' ? access.can('rb.lifecycle.view') : true)
  const canEditBooking = access.can('rb.shipment.use')
  const canSeeInvoices = ['admin', 'finance', 'management'].includes(String(asRole ?? me?.role)) || (String(asRole ?? me?.role) === 'staff' && access.can('acc.invoices.view'))
  const docCount = useDocCount(shipment?.dbId, shipment)
  if (!shipment && !ffLoaded) return <div className="py-16 text-center text-sm text-muted">Loading…</div>
  if (!shipment && ffFailed) return <ReadFailed what={kind === 'rks' ? 'The booking' : 'The job'} again={() => fetchFfShipments()} />
  if (!shipment) {
    return (
      <div className="py-16 text-center text-sm text-muted">
        {kind === 'rks' ? 'Booking' : 'FF shipment'} not found.{' '}
        <Link to="/freight" className="text-link hover:underline">
          Back to {kind === 'rks' ? 'Bookings' : 'Freight FWD'}
        </Link>
      </div>
    )
  }

  const shipmentActivities = activities.filter((a) => a.bookingId === shipment.id)
  const latestActivity = [...shipmentActivities].sort(
    (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
  )[0]
  /* A forwarding shipment carries its own status words. "Back to Town" is a
     container coming back to the yard and means nothing on an air or road
     shipment, so the NVOCC list is no longer borrowed here. A legacy row
     holding one of the old values still displays it rather than vanishing. */
  const stored = shipment.workflowStatus ?? 'Booked'
  const workflowStatus = (FF_WORKFLOW_STATUSES as readonly string[]).includes(stored)
    ? (stored as FfWorkflowStatus)
    : 'Booked'
  const cancelled = workflowStatus === 'Cancelled'
  // Air and Road have no container, so the container tabs are hidden (REQ-150).
  const isLandMode = shipment.mode === 'Air' || shipment.mode === 'Road'
  const activeTabRaw = tab === 'lifecycle' && kind === 'rks' ? 'overview' : tab === 'product' && kind === 'rks' ? 'shipment' : tab
  const activeTab = isLandMode && ['container', 'yard', 'activities'].includes(tab) ? 'product' : activeTabRaw
  const stageIndex = FF_STAGES.indexOf(shipment.stage)
  // RKS: progress is ticked steps over active steps (the Lifecycle tab); the old stage-based figure moves with workflow buttons and is not used.
  const pct = kind === 'rks' ? lifecyclePct(shipment.lcDone, shipment.lcTotal) : ffCyclePct(shipment.stage, cancelled)

  const page = (
    <div className="space-y-5">
      {/* Header */}
      <div className="rounded-card border border-line bg-surface p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            {kind === 'rks' ? (
              <nav className="mb-2 text-xs text-mut" aria-label="Breadcrumb"><BackLink to="/freight" className="hover:text-ink hover:underline">Bookings</BackLink> <span aria-hidden="true">/</span> <span className="text-ink">{shipment.ref}</span></nav>
            ) : (
              <BackLink to="/freight" className="mb-2 inline-flex items-center gap-1 text-xs text-muted hover:text-heading">
                <ArrowLeft size={13} /> Freight FWD shipments
              </BackLink>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <h1 className={kind === 'rks' ? 'font-sans text-[22px] font-bold tracking-[-0.01em] text-ink' : 'font-mono text-xl font-bold'}>{shipment.ref}</h1>
              {kind === 'rks' && <DirectionBadge type={shipment.bookingType} />}
              {kind === 'rks' && shipment.dbId && <AtRiskBadge reasons={atRisk.get(shipment.dbId)} />}
              {kind === 'rks' && <Pill tone={bookingStatus(shipment).tone}>{bookingStatus(shipment).label}</Pill>}
              {kind === 'rks' && <RksFlagBar shipment={shipment} withReuse />}
              {kind === 'rks' && <OnSoaChip shipmentId={shipment.dbId ?? null} />}
              {kind === 'rks' && <StatementChip shipmentId={shipment.dbId ?? undefined} />}
              {kind === 'rks' && <FromQuoteChip shipmentId={shipment.dbId ?? null} />}
              <div className={kind === 'rks' ? 'hidden' : 'flex items-center gap-2'}>
                <Badge tone={FF_WORKFLOW_TONE[workflowStatus]} label={workflowStatus} />
                <label className="flex items-center gap-1.5 text-[11px] text-muted">
                  Shipment status
                  <select
                    value={workflowStatus}
                    onChange={(e) =>
                      setFfWorkflowStatus(shipment.id, e.target.value as BookingWorkflowStatus, 'Ops')
                    }
                    className="rounded-btn border border-line bg-surface px-2.5 py-1 text-xs font-medium text-heading focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    {FF_WORKFLOW_STATUSES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
            <p className="mt-1 text-sm text-body">
              {kind === 'rks'
                ? [`${shipment.portOfLoading || shipment.origin || '—'} to ${shipment.destination || '—'}`, containersLabel(shipment) || shipment.mode].join(' · ')
                : `${shipment.customerName} · ${shipment.origin} → ${shipment.destination} · ${shipment.mode}`}
            </p>
          </div>
          {kind === 'rks' && (
            <div className="flex flex-wrap items-center gap-2">
              {hasTab('documents') && <Button size="sm" variant="secondary" onClick={() => setTab('documents')}>Documents {docCount.done}/{docCount.total}</Button>}
              <MarkNextDone shipment={shipment} />
              <RksEditBar shipment={shipment} />
            </div>
          )}
        </div>
        {kind === 'rks' && <div className="mt-3"><PreviousUse shipment={shipment} /></div>}
        {kind === 'rks' && access.loaded && !canEditBooking && (
          <div className="mt-3 rounded-btn border border-line bg-surface-2 px-3 py-2 text-[12px] text-muted" data-testid="view-only">View only: an Admin has given you View but not Edit on Bookings. Changes you try are refused.</div>
        )}
        {kind === 'rks' && (shipment.masterRepick?.length ?? 0) > 0 && (
          <div className="mt-3 rounded-btn border border-wa/50 bg-wa/10 px-3 py-2 text-[12px] text-heading" data-testid="master-repick">
            An Admin declined a new master entry this booking used. Pick again: <span className="font-semibold">{shipment.masterRepick!.join(', ')}</span>.
          </div>
        )}

        {kind === 'rks' ? (
          <div className="mt-4 border-t border-line pt-3">
            <HeaderShip shipment={shipment} />
          </div>
        ) : (
          <div className="mt-4 flex items-center gap-3">
            <div className="flex-1">
              <ProgressBar pct={pct} color="#10B981" height={7} />
            </div>
            <span className="font-mono text-xs font-semibold text-heading">{pct}%</span>
            <span className="text-[11px] text-muted">cycle — computed from FF stage</span>
          </div>
        )}

        {kind === 'rks' ? null : (
          <>
        <p className="mt-1.5 text-[11px] text-muted">
          Latest update:{' '}
          {latestActivity ? (
            <>
              <span className="text-body">{latestActivity.action}</span>
              {' · '}
              {new Date(latestActivity.at).toLocaleString()}
            </>
          ) : (
            '—'
          )}
        </p>

        <div className="mt-4 border-t border-line pt-4">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
            FF lifecycle roadmap
          </p>
          <StageStepper stages={FF_STAGES} currentIndex={stageIndex} />
        </div>
          </>
        )}
      </div>

      {kind === 'rks' && <div className="flex flex-wrap items-center gap-2"><BookingUnlock shipmentDbId={shipment.dbId} closed={!!shipment.lcClosed} />{shipment.dbId && <SendButton kind="Booking" refNo={shipment.ref} company={companyName} customer={shipment.customerName} recordTable="ff_shipments" recordId={shipment.dbId} />}</div>}

      {kind === 'rks' && <NextActionBar shipment={shipment} cancelled={cancelled} onOpenLifecycle={hasTab('lifecycle') ? () => setTab('overview') : undefined} />}

      {shipment.dbId && <LegsPanel shipmentDbId={shipment.dbId} mode={shipment.mode} laneNeedsReview={shipment.laneNeedsReview} />}
      <SalesOwnerPicker table="ff_shipments" id={shipment.dbId} />
      <Tabs tabs={(kind === 'rks' ? RKS_TABS.map((t) => (t.key === 'documents' ? { ...t, label: `Documents ${docCount.done}/${docCount.total}` } : t)) : TABS).filter((t) => !(isLandMode && ['container', 'yard', 'activities'].includes(t.key))).filter((t) => !(kind === 'rks' && t.key === 'invoicing' && !canSeeInvoices)).filter((t) => !(t.key === 'history' && (kind === 'rks' ? !access.can('rb.history.view') : String(me0?.role) !== 'admin'))).filter((t) => !(t.key === 'rates' && kind === 'rks' && !access.can('rb.rates.view') && !access.can('rb.rates.agent.view') && !access.can('rb.costing.view'))).filter((t) => !(kind === 'rks' && (t.key === 'documents' || t.key === 'lifecycle') && !hasTab(t.key)))} active={activeTab} onChange={setTab} />

      <ErrorBoundary where={`Shipment tab: ${activeTab}`} resetKey={`${shipment.id}:${activeTab}`}>
      {/* W1: Rates and Invoicing hold money, so an Admin enters the two-step code first */}
      <>
      {activeTab !== 'invoicing' && <Card className="p-5">
        {activeTab === 'overview' && <div className="space-y-6"><FfOverviewTab shipment={shipment} canSeeInvoices={canSeeInvoices} onOpenInvoicing={() => setTab('invoicing')} />{kind === 'rks' && hasTab('lifecycle') && <LifecycleTab shipment={shipment} />}</div>}
        {activeTab === 'container' && (kind === 'rks' ? <div className="space-y-6"><RksCroSection /><FfContainersEditor shipment={shipment} /></div> : <FfContainerInfoTab shipment={shipment} />)}
        {activeTab === 'product' && (kind === 'rks' ? <div className="space-y-6"><RksCargoSection /><RksHazardous shipment={shipment} /></div> : <FfProductInfoTab shipment={shipment} />)}
        {activeTab === 'shipment' && (kind === 'rks' ? <div className="space-y-6"><RksShipmentSections /><RksCargoSection /><RksHazardous shipment={shipment} /><RksCustoms shipment={shipment} /><RksExceptions shipment={shipment} /></div> : <FfShipmentDetailsTab shipment={shipment} />)}
        {activeTab === 'agents' && kind !== 'rks' && <FfAgentDetailsTab shipment={shipment} />}
        {activeTab === 'rates' && kind === 'rks' && (access.can('rb.rates.view') || String(me0?.role) === 'admin') && (
          <RatesTab
            shipmentDbId={shipment.dbId}
            canEdit={canEditRates}
            agentId={shipment.agentRef ?? null}
            agentName={shipment.agentName ?? null}
            direction={shipment.bookingType ?? null}
            onPrefill={canSeeInvoices ? (lines: RateLine[]) => { setPrefill({ lines: lines.map((l) => ({ name: l.itemName, chargeCodeId: l.itemId, amount: l.sellRate, currency: l.currency, qty: l.quantity, unit: l.unit })), nonce: Date.now() }); setTab('invoicing') } : undefined}
          />
        )}
        {activeTab === 'rates' && kind === 'rks' && String(me0?.role) === 'admin' && shipment.dbId && <LaneMemory shipmentDbId={shipment.dbId} />}
        {activeTab === 'rates' && kind === 'rks' && !access.can('rb.rates.view') && access.can('rb.rates.agent.view') && <div className="mb-4"><AgentRatesSection shipmentDbId={shipment.dbId} agentId={shipment.agentRef ?? null} agentName={shipment.agentName ?? null} direction={shipment.bookingType ?? null} /></div>}
        {activeTab === 'rates' && kind === 'rks' && access.can('rb.costing.view') && <div className="mt-6"><p className="mb-2 text-sm font-semibold text-ink">Costing review and vendor bills</p><CostingSheet shipmentDbId={shipment.dbId} lastStepDone={!!shipment.lcClosed} /></div>}
        {activeTab === 'comments' && kind === 'rks' && shipment.dbId && <RecordComments table="ff_shipments" recordId={shipment.dbId} />}
        {activeTab === 'history' && kind === 'rks' && shipment.dbId && <RecordHistory table="ff_shipments" recordId={shipment.dbId} />}
        {activeTab === 'yard' && kind !== 'rks' && <FfContainerYardTab shipment={shipment} />}
        {activeTab === 'activities' && (kind === 'rks' ? <FfContainerActivities shipment={shipment} /> : <ContainerActivitiesTab recordId={shipment.id} />)}
        {activeTab === 'documents' && (kind === 'rks' ? <div className="space-y-4">{shipment.dbId && canSeeInvoices && <ReleaseStrip ff={{ id: shipment.dbId }} />}<RksDocumentsTab shipment={shipment} onChanged={docCount.reload} /></div> : <FfDocumentsTab shipment={shipment} />)}
      </Card>}
      {kind === 'rks' && activeTab === 'overview' && shipment.dbId && <WorkPanel shipmentId={shipment.dbId} />}

      {/* FF's own multi-vendor workflow (Carrier/Docs/Export/Arrival/Financial Close) — kept as-is inside Invoicing */}
      {activeTab === 'invoicing' && (
        <div className="space-y-5">
          {shipment.dbId && (canSeeInvoices || kind === 'rks') && <BookingInvoicingTab onHold={!!shipment.onHold} ff={{ id: shipment.dbId, ref: shipment.ref }} prefill={prefill} partyId={shipment.bookingPartyId ?? null} lane={{ mode: shipment.mode, origin: shipment.origin, destination: shipment.destination }} />}
          {/* RKS: the tab is the mockup and nothing else (no milestones, no charge sheet, no extra panels). Kinetic keeps its own. */}
          {kind !== 'rks' && (
            <>
              <InvoiceRecords booking={{ dbId: shipment.dbId, bookingPartyName: shipment.customerName }} ff hideAdd />
              {shipment.dbId && <DiscountRequest shipmentDbId={shipment.dbId} />}
              <VendorBillsPanel shipmentDbId={shipment.dbId} />
              <FfDetail shipment={shipment} />
            </>
          )}
        </div>
      )}
      </>
      </ErrorBoundary>
    </div>
  )
  return kind === 'rks' ? <RksEditProvider shipment={shipment}>{page}</RksEditProvider> : page
}

/* ── Tab: Container info ──────────────────────────────────────── */

function FfContainerInfoTab({ shipment: f }: { shipment: FfShipment }) {
  const { updateFfField } = useDataStore()
  const rks = useFfKind() === 'rks'
  const setField = (field: 'containerType' | 'numberOfContainers' | 'sizeOfContainer' | 'sealNo' | 'customSealNo') =>
    (v: string) => updateFfField(f.id, field, v, 'Ops')

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {rks ? (
        <div className="rounded-btn border border-line bg-surface-2/60 px-3 py-2">
          <p className="mb-1 font-mono text-[10px] uppercase tracking-wide text-muted">Container type</p>
          <MasterPicker master="container_type" value={f.containerType ?? ''} onPick={(p) => setField('containerType')(p.name)} onClear={() => setField('containerType')('')} placeholder="Search container type..." />
        </div>
      ) : (
        <EditableTextPill label="Container type" value={f.containerType ?? ''} onChange={setField('containerType')} />
      )}
      <EditableTextPill label="Number of containers" value={f.numberOfContainers ?? ''} onChange={setField('numberOfContainers')} />
      <EditableTextPill label="Size of container" value={f.sizeOfContainer ?? ''} onChange={setField('sizeOfContainer')} />
      <EditableTextPill label="Seal No." value={f.sealNo ?? ''} onChange={setField('sealNo')} />
      <EditableTextPill label="Custom Seal No." value={f.customSealNo ?? ''} onChange={setField('customSealNo')} />
    </div>
  )
}

/* ── Tab: Product info ───────────────────────────────────────── */

function FfProductInfoTab({ shipment: f, hazmatOnly }: { shipment: FfShipment; hazmatOnly?: boolean }) {
  const { updateFfField, requestFfFieldChange, setFfHazmatStatus, updateFfHazmatDetail, approvals } = useDataStore()
  const currentUser = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const isAdmin = (viewAsRole ?? currentUser?.role) === 'admin'
  const actor = currentUser?.name ?? 'Ops'
  const hazStatus: HazmatStatus = f.hazmatStatus ?? 'Non-Haz'
  const details = f.hazmatDetails ?? {}

  const pendingFor = (field: string) =>
    approvals.find((a) => a.entityId === f.id && a.status === 'Pending' && a.fieldChange?.field === field)
  const hintFor = (field: string) => {
    const p = pendingFor(field)
    return p ? `Pending Admin approval → ${p.fieldChange!.value}` : undefined
  }

  // Same split as NVOCC's Product info: Admin edits apply immediately,
  // anyone else's edit raises an Admin-approval request instead.
  const editField = (
    field: 'commodity' | 'hsCode' | 'packages' | 'packageType' | 'grossWeightKg' | 'freightTerms',
    label: string,
  ) =>
    (v: string) =>
      isAdmin
        ? updateFfField(f.id, field, v, actor)
        : requestFfFieldChange(f.id, field, label, v, actor)

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {!hazmatOnly && (
          <>
        <EditableTextPill
          label="Commodity"
          value={f.commodity ?? ''}
          disabled={!!pendingFor('commodity')}
          hint={hintFor('commodity')}
          onChange={editField('commodity', 'Commodity')}
        />
        <EditableTextPill
          label="HS code"
          value={f.hsCode ?? ''}
          disabled={!!pendingFor('hsCode')}
          hint={hintFor('hsCode')}
          onChange={editField('hsCode', 'HS code')}
        />
        <EditableTextPill
          label="Packages"
          value={f.packages ?? ''}
          disabled={!!pendingFor('packages')}
          hint={hintFor('packages')}
          onChange={editField('packages', 'Packages')}
        />
        {/* Unlike NVOCC (where package type is set once in the booking
            wizard and shown read-only here), the FF wizard never captures
            it — so it stays separately editable rather than a dead field. */}
        <EditableTextPill
          label="Package type"
          value={f.packageType ?? ''}
          disabled={!!pendingFor('packageType')}
          hint={hintFor('packageType')}
          onChange={editField('packageType', 'Package type')}
        />
        <label className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
          <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Cargo weight</p>
          <WeightCell
            value={f.grossWeightKg ?? ''}
            onChange={editField('grossWeightKg', 'Cargo weight')}
            disabled={!!pendingFor('grossWeightKg')}
            bare
          />
          {hintFor('grossWeightKg') && <p className="mt-1 text-[11px] text-accent-orange">{hintFor('grossWeightKg')}</p>}
        </label>
        <label className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
          <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Freight terms</p>
          <select
            value={f.freightTerms || 'Prepaid'}
            disabled={!!pendingFor('freightTerms')}
            onChange={(e) => editField('freightTerms', 'Freight terms')(e.target.value)}
            className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          >
            <option value="Prepaid">Prepaid</option>
            <option value="Collect">Collected</option>
          </select>
          {hintFor('freightTerms') && <p className="mt-1 text-[11px] text-accent-orange">{hintFor('freightTerms')}</p>}
        </label>
          </>
        )}
        <label className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
          <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Haz / Non-Haz</p>
          <select
            value={hazStatus}
            onChange={(e) => setFfHazmatStatus(f.id, e.target.value as HazmatStatus, actor)}
            className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none"
          >
            <option value="Non-Haz" className="bg-surface text-heading">Non-Haz</option>
            <option value="Haz" className="bg-surface text-heading">Haz</option>
          </select>
        </label>
      </div>

      {hazStatus === 'Haz' && (
        <div>
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">
            IMDG / hazardous cargo details
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {(Object.keys(HAZMAT_FIELD_LABELS) as (keyof HazmatDetails)[]).map((field) => (
              <EditableTextPill
                key={field}
                label={HAZMAT_FIELD_LABELS[field]}
                value={details[field] ?? ''}
                onChange={(v) => updateFfHazmatDetail(f.id, field, v, actor)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/* ── Tab: Shipment details (O+D) ─────────────────────────────── */

function FfShipmentDetailsTab({ shipment: f }: { shipment: FfShipment }) {
  const { updateFfField } = useDataStore()
  const setField = (field: keyof FfShipment) => (v: string) => updateFfField(f.id, field, v, 'Ops')

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <FieldPill label="Place of Loading" value={f.origin} />
        <FieldPill label="Place of Discharge" value={f.destination} />
        {f.linkedNvoccRef && <FieldPill label="Linked NVOCC master" value={f.linkedNvoccRef} />}
        <EditableTextPill label="Vessel" value={f.vesselName ?? ''} onChange={setField('vesselName')} />
        <EditableTextPill label="Voyage" value={f.voyageNo ?? ''} onChange={setField('voyageNo')} />
        <EditableDatePill label="ETD" value={f.etd ?? ''} onChange={setField('etd')} />
        <EditableDatePill label="ETA" value={f.eta ?? ''} onChange={setField('eta')} />
        <EditableTextPill label="Terminal" value={f.terminal ?? ''} onChange={setField('terminal')} />
        <EditableTextPill label="MBL No." value={f.mblNo ?? ''} onChange={setField('mblNo')} />
        <EditableDatePill label="Gate open (planned)" value={f.plannedGateOpen ?? ''} onChange={setField('plannedGateOpen')} />
        <EditableDatePill label="Gate close (planned)" value={f.plannedGateClose ?? ''} onChange={setField('plannedGateClose')} />
        <EditableDatePill label="SI cut-off (planned)" value={f.plannedSiCutoff ?? ''} onChange={setField('plannedSiCutoff')} />
        <EditableDatePill label="Dock Cutoff" value={f.plannedVgmCutoff ?? ''} onChange={setField('plannedVgmCutoff')} />
        <EditableDatePill label="CY cut-off (planned)" value={f.plannedCyCutoff ?? ''} onChange={setField('plannedCyCutoff')} />
      </div>
      <p className="text-xs text-muted">
        FF's step-by-step progress (gate-in, VGM, cut-off, departure…) is tracked on the Invoicing tab's workflow
        panels rather than a separate milestone list, since it already drives the buy/sell costing there.
      </p>
    </div>
  )
}

/* ── Tab: Agent details ──────────────────────────────────────── */

function FfAgentDetailsTab({ shipment: f }: { shipment: FfShipment }) {
  const { updateFfField } = useDataStore()
  const linkedAgent = mockAgents.find((a) => a.id === f.agentId)
  const setField = (field: 'originAgentName' | 'destinationAgentName' | 'transshipmentAgent' | 'surveyorName') =>
    (v: string) => updateFfField(f.id, field, v, 'Ops')

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {linkedAgent && <FieldPill label="Linked agent (Agency module)" value={`${linkedAgent.name} (${linkedAgent.country})`} />}
      <EditableTextPill label="Origin agent" value={f.originAgentName ?? ''} onChange={setField('originAgentName')} />
      <EditableTextPill label="Destination agent" value={f.destinationAgentName ?? ''} onChange={setField('destinationAgentName')} />
      <EditableTextPill label="Transshipment agent" value={f.transshipmentAgent ?? ''} onChange={setField('transshipmentAgent')} />
      <EditableTextPill label="Surveyor" value={f.surveyorName ?? ''} onChange={setField('surveyorName')} />
    </div>
  )
}

/* ── Tab: Container yard ─────────────────────────────────────── */

function FfContainerYardTab({ shipment: f }: { shipment: FfShipment }) {
  const { updateFfField } = useDataStore()
  const rks = useFfKind() === 'rks'
  return (
    <div className="space-y-3">
      {rks && <p className="text-xs text-muted">The empty container yard (from the container yard master) is set in Shipment details, with the other booking details.</p>}
      <div className="grid grid-cols-2 gap-3">
        {rks ? <FieldPill label="Empty container yard origin" value={f.emptyContainerYardOrigin ?? ''} /> : (
        <EditableTextPill
          label="Empty container yard origin"
          value={f.emptyContainerYardOrigin ?? ''}
          onChange={(v) => updateFfField(f.id, 'emptyContainerYardOrigin', v, 'Ops')}
        />
        )}
        <EditableDateOnlyPill
          label="CRO Valid till"
          value={f.croValidTill ?? ''}
          onChange={(v) => updateFfField(f.id, 'croValidTill', v, 'Ops')}
        />
      </div>
    </div>
  )
}

/** The header ship line (K7): reads the same lifecycle count as the Lifecycle tab and glides when it changes. */
function HeaderShip({ shipment }: { shipment: FfShipment }) {
  const p = useLifecycleProgress(shipment.dbId, shipment.bookingType)
  const { status } = deriveVesselStatus(shipment)
  if (!p.ready) return <div className="h-[84px]" aria-hidden="true" />
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  const eta = shipment.podEta ? shipment.podEta.slice(0, 10) : null
  // late against the expected arrival; a delivered booking is never late
  const lateDays = eta && !shipment.lcClosed ? Math.max(0, Math.round((new Date(today).getTime() - new Date(eta).getTime()) / 86_400_000)) : 0
  return (
    <ShipLine
      done={p.done}
      total={p.total}
      optional={p.optional}
      status={status}
      lateDays={lateDays}
      from={shipment.portOfLoading || shipment.origin}
      to={shipment.destination}
      lastStep={p.lastStep ?? shipment.lcLastStep ?? null}
      lastDate={p.lastDate ?? shipment.lcLastDate ?? null}
      lastBy={p.lastBy ?? shipment.lcLastBy ?? null}
      nextName={p.nextName ?? shipment.lcNext ?? null}
    />
  )
}
