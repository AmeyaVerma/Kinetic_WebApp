import { nvEditProblem, packagesProblem } from '../lib/bookingChecks'
import { todayIst } from '../components/rks-booking/ui'
import { fmtDateTime } from '../lib/dates'
import { useCallback, useEffect, useMemo, useRef, useState, lazy, Suspense } from 'react'
import { useParams, Link, useSearchParams, useNavigate } from 'react-router-dom'
import { useTabStep } from '../lib/historyStep'
import { ArrowLeft, Check, Container as ContainerIcon } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Badge } from '../components/ui/Badge'
import { ProgressBar } from '../components/ui/ProgressBar'
import { Tabs } from '../components/ui/Tabs'
import { FieldPill, TextInput, Select } from '../components/ui/Field'
import { DocumentsTab } from '../components/booking/DocumentsTab'
import { CutoffFlag } from '../components/booking/CutoffFlag'
import { KlStageLine } from '../components/kinetic/KlStageLine'
import { KlCutoffStrip } from '../components/kinetic/KlCutoffStrip'
import { VgmPanel } from '../components/booking/VgmPanel'
import { RollCargoPanel } from '../components/booking/RollCargoPanel'
import { ManifestPanel } from '../components/booking/ManifestPanel'
import { LettersPanel } from '../components/booking/LettersPanel'
import { DocumentFieldsSection } from '../components/booking/DocumentFieldsSection'
import { BookingEditProvider, useBookingEdit, useFieldBinding } from '../components/booking/BookingEditContext'
import { BookingEditBar } from '../components/booking/BookingEditBar'
import { BookingAuditLog } from '../components/booking/BookingAuditLog'
import { KlBookingHistory } from '../components/kinetic/KlBookingHistory'
import { BookingOverviewTab } from '../components/booking/BookingOverviewTab'
import { DepotPicker } from '../components/booking/DepotPicker'
import { PodAgentPicker } from '../components/booking/PodAgentPicker'
import { HsLines } from '../components/booking/HsLines'
import { useHasIssuedBl } from '../components/booking/useHasIssuedBl'
import { DateBox } from '../components/ui/DateInput'
import { ContainerNoCell } from '../components/booking/ContainerNoCell'
import { HoldControl } from '../components/booking/HoldControl'
import { MasterPicker } from '../components/masters/MasterPicker'
// Lazy: these pull in @react-pdf/renderer, which is ~470 kB gzipped. Loading
// it eagerly would charge every user of every module for a document engine
// most of them never open. Split out, it arrives only when a BL or Document
// Maker tab is actually selected.
const DocumentMakerTab = lazy(() =>
  import('../components/booking/DocumentMakerTab').then((m) => ({ default: m.DocumentMakerTab })),
)
const KlBookingGlance = lazy(() => import('../components/md/KlBookingGlance').then((m) => ({ default: m.KlBookingGlance })))
import { ErrorBoundary } from '../components/ui/ErrorBoundary'
import { KlContainersCroTab } from '../components/kinetic/KlContainersCroTab'
import { KlReleaseGate } from '../components/kinetic/KlReleaseGate'
import { KlHazGate } from '../components/kinetic/KlHazGate'
import { KlSendMenu } from '../components/kinetic/KlSendMenu'
import { useKlBookingStatus } from '../components/kinetic/KlBookingStatus'
import { Bk, BkCard, Skel } from '../components/rks-booking/ui'
import { CommentsView } from '../components/rks-booking/CommentsView'
import { QuickMissing } from '../components/quick/QuickParts'
import { KlBookingHeader } from '../components/kinetic/KlBookingHeader'
import { KlBookingTopWired, KlEditButtons, KlLeftCard } from '../components/kinetic/KlBookingTop'
import { KlPapersCard } from '../components/kinetic/KlPapersCard'
import { useOpenHbl } from '../components/kinetic/useOpenHbl'
import { useNvoccBack } from '../components/kinetic/useNvoccBack'
import { TimelineCard } from '../components/timeline/TimelineCard'
import { KlNvRatesCard } from '../components/kinetic/KlNvRatesCard'
import { useKlGlance, useKlMay } from '../components/kinetic/useKlGlance'
import { isKlForm, type KlGlance, type KlMake, type KlMay } from '../lib/klGlance'
import { useFeature } from '../lib/features'
import { useNvGlance } from '../lib/klMd'
import { reducedMotion } from '../components/ui/motion'
import { KlRolloverCard } from '../components/kinetic/KlRollover'
import { KlContainerInfo } from '../components/kinetic/KlContainerInfo'
import { KlHeaderShip } from '../components/kinetic/KlLifecycle'
import { KlLifecycleTab } from '../components/kinetic/KlLifecycleTab'
import { useAllocatedNos } from '../components/kinetic/klLifecycleSteps'
import { KlAgentsDepotCard } from '../components/kinetic/KlAgentsDepotCard'
import { useCompanyKind } from '../lib/company'
import { useKlBookingFacts } from '../components/kinetic/useKlBookingFacts'
import { KlPartiesCard } from '../components/kinetic/KlPartiesCard'
import { KlRatesTab } from '../components/kinetic/KlRatesTab'
import { KlDocChecklist } from '../components/kinetic/KlDocChecklist'
import { NvCertOnOverview } from '../components/kinetic/NvFreightCert'
import { InvoicingTab } from '../components/booking/InvoicingTab'
import { ContainerActivitiesTab } from '../components/booking/ContainerActivitiesTab'
import { VesselLegsSection } from '../components/booking/VesselLegsSection'
import { useDataStore } from '../store/useDataStore'
import { ReadFailed } from '../components/ui/ReadFailed'
import { letGo } from '../lib/leaveGuard'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { useAccess, bookingListOpen } from '../lib/access'
import { supabase } from '../lib/supabaseClient'
import { CloneBookingButton } from '../components/booking/CloneBookingButton'
import { DocumentCentre } from '../components/booking/DocumentCentre'
import { MsdsSlot } from '../components/booking/MsdsSlot'
import { SalesOwnerPicker } from '../components/booking/SalesOwnerPicker'
import { PasteContainers } from '../components/booking/PasteContainers'
import { pasteIntoDetails, type PastedBox } from '../lib/containerPaste'
import { weightProblem } from '../lib/boxChecks'
import { bookingIssueProblem } from '../lib/issueGate'
import { cyclePct, deriveStatus, milestoneDefs, statusSequence } from '../lib/milestones'
import { StageStepper } from '../components/ui/StageStepper'
import { EditableTextPill } from '../components/ui/EditableTextPill'
import { EditableSelectPill } from '../components/ui/EditableSelectPill'
import { WeightCell } from '../components/ui/WeightCell'
import { MarkMilestoneButton } from '../components/ui/MarkMilestoneButton'
import {
  BOOKING_WORKFLOW_STATUSES,
  WORKFLOW_STATUS_TONE,
  workflowStatusOf,
} from '../lib/bookingStatus'
import { HAZMAT_FIELD_LABELS } from '../lib/types'
import type { BookingWorkflowStatus, HazmatDetails, HazmatStatus } from '../lib/types'
import { useUrlParam } from '../lib/useUrlState'
import { BackLink } from '../components/ui/BackLink'
import { Skeleton } from '../components/ui/Skeleton'

/** Which operational tab each milestone-sequence key is marked from —
    the Ops mapping of "which section marks which field". Import direction
    isn't mapped yet, so its milestones still fall back to being markable
    directly from the Milestones tab until that mapping arrives. Keys here
    are shown read-only (no mark button, just date + who) on the Milestones
    tab, which is progress-only once a key is mapped — never a second place
    to mark it from. */
const MILESTONE_TAB_MAP: Record<string, 'activities' | 'documents' | 'invoicing'> = {
  cro_released: 'activities',
  container_picked_up: 'activities',
  form13_released: 'activities',
  gate_in: 'activities',
  vessel_sailed: 'activities',
  eta_destination: 'activities',
  first_print_received: 'documents',
  docs_checked: 'documents',
  bl_draft_sent: 'documents',
  bl_draft_approved: 'documents',
  sob_sent: 'documents',
  tdr_sent: 'documents',
  original_bl_released: 'documents',
  documents_received: 'documents',
  surrender_released: 'documents',
  invoice_shared: 'invoicing',
  payment_received: 'invoicing',
  tax_invoice_sent: 'invoicing',
}

const MILESTONE_TAB_LABEL: Record<'activities' | 'documents' | 'invoicing', string> = {
  activities: 'Container yard & activities',
  documents: 'Documents',
  invoicing: 'Invoicing',
}

const TABS = [
  // Overview first, and the tab a booking opens on (spec U2). It used to open
  // on Container info, which answers a question nobody asks first.
  { key: 'overview', label: 'Overview' },
  { key: 'agents', label: 'Parties' },
  { key: 'shipment', label: 'Shipment details (O+D)' },
  { key: 'product', label: 'Product info' },
  { key: 'container', label: 'Container info' },
  // K6: eight tabs. Yard and activities share one tab; the document centre sits inside Documents; milestones sit inside Overview.
  { key: 'yard', label: 'Container yard & activities' },
  { key: 'invoicing', label: 'Invoicing' },
  { key: 'documents', label: 'Documents' },
]

/** Kinetic NVOCC booking (Siddharth 18 Dec): the RKS tabs and order. Containers & CRO, Container info and Container yard are one
    Container info tab; Parties and Product info sit on Shipment; Rates is Admin only; the activity log is History. */
const KL_TAB_ALIAS: Record<string, string> = { agents: 'shipment', product: 'shipment', boxes: 'container', containers: 'container', yard: 'container', activities: 'container', rates: 'invoicing', comment: 'comments' }

/** On the MD view a Kinetic NVOCC booking opens as "Booking at a glance"; "Open full booking" and links to a tab open the page below. */
export function BookingDetailPage() {
  const { id = '' } = useParams<{ id: string }>(), [sp] = useSearchParams(), glance = useNvGlance()
  if (glance && !sp.has('full') && !sp.has('tab')) return <Suspense fallback={<Skel h={320} />}><KlBookingGlance of={decodeURIComponent(id)} /></Suspense>
  return <BookingDetailPageFull />
}

function BookingDetailPageFull() {
  const { id } = useParams<{ id: string }>()
  // Kinetic K13 "Raise selected" links here with ?tab=invoicing so Accounts lands on the bills to put on a KLINV
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it
  const [tab, setTab] = useUrlParam('tab', 'overview')
  const kinetic = useCompanyKind() === 'kinetic'
  const [boxCount, setBoxCount] = useState<number | undefined>(undefined)
  const viewAsRole = useAuthStore((st) => st.viewAsRole)
  const currentUser = useCurrentUser()
  const {
    bookings,
    milestones,
    markMilestone,
    activities,
    updateShipmentPorts,
    updateVesselLegs,
    updateMilestoneDate,
    setBookingWorkflowStatus,
    fetchBookings,
    fetchContainerActivities,
    fetchContainerActivityMarks,
    fetchBlStates,
  } = useDataStore()

  useEffect(() => {
    // these three are matched to bookings, so bookings come first
    void fetchBookings().then(() => { void fetchContainerActivities(); void fetchContainerActivityMarks(); void fetchBlStates() })
  }, [fetchBookings, fetchContainerActivities, fetchContainerActivityMarks, fetchBlStates])

  const isAdmin = (viewAsRole ?? currentUser?.role) === 'admin'
  // sweep items 1, 2 and 25: a link may carry the booking number or the database id; until the first read comes back the page says so
  const booking = bookings.find((b) => b.id === id) ?? bookings.find((b) => !!b.dbId && b.dbId === id)
  const bookingsLoaded = useDataStore((s) => s.bookingsLoaded)
  // the status is asked again when a step or a container date was saved here, so the chip never lags behind the ship
  const stepsDone = milestones.reduce((n, m) => n + (booking && m.bookingId === booking.id && m.completedAt ? 1 : 0), 0)
  const kl = useKlBookingStatus(booking?.dbId, kinetic && booking?.module === 'nvocc', stepsDone)
  const klOn = kinetic && !!kl.status
  // bug 19 and 22: a Kinetic NVOCC booking waits for its box-based status instead of showing the old status and roadmap first
  const klWait = kinetic && booking?.module === 'nvocc' && !!booking?.dbId && !kl.loaded
  const klNvocc = kinetic && booking?.module === 'nvocc'
  // box numbers allocated to the booking: the Lifecycle, the box dates and the header ship count these with the typed ones
  const allocated = useAllocatedNos(klNvocc ? booking?.dbId : undefined, boxCount ?? 0)
  if (!booking && !bookingsLoaded) {
    return (
      <div className="space-y-4 py-6" role="status" aria-busy="true" aria-label="Loading booking">
        <Skeleton className="h-[140px]" /><Skeleton className="h-11" /><Skeleton className="h-[260px]" />
      </div>
    )
  }
  if (!booking && useDataStore.getState().bookingsFailed) return <ReadFailed what="The booking" again={() => useDataStore.getState().fetchBookings()} />
  if (!booking) {
    return (
      <div className="py-16 text-center text-sm text-muted">
        Booking not found.{' '}
        <Link to="/nvocc" className="text-link hover:underline">
          Back to NVOCC
        </Link>
      </div>
    )
  }

  const entries = milestones.filter((m) => m.bookingId === booking.id)
  const pct = cyclePct(booking.direction, entries)
  const bookingActivities = activities.filter((a) => a.bookingId === booking.id)
  const workflowStatus = workflowStatusOf(booking)
  const latestActivity = [...bookingActivities].sort(
    (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
  )[0]
  const roadmap = statusSequence(booking.direction)
  const lifecycleStatus = deriveStatus(booking.direction, entries, booking.cancelled)
  const roadmapIndex = roadmap.indexOf(lifecycleStatus)

  // Part 3 (18 Dec): a Kinetic NVOCC booking has its own RKS-style page (header, More menu, tabs); every other booking keeps this one
  if (klNvocc) {
    return (
      <BookingEditProvider booking={booking} validate={(b) => nvEditProblem(booking as unknown as Record<string, unknown>, b as unknown as Record<string, unknown>, todayIst())}>
        <KlNvoccBody booking={booking} klStatus={kl.status} klWait={klWait} isAdmin={isAdmin} allocated={allocated} boxCount={boxCount} setBoxCount={setBoxCount}
          entries={entries} activitiesCount={activities.length} />
      </BookingEditProvider>
    )
  }

  return (
    <BookingEditProvider booking={booking}>
    <div className="space-y-5">
      {/* Header */}
      <div className="rounded-card border border-line bg-surface p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <BackToListLink />
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-mono text-xl font-bold">{booking.bookingRef}</h1>
              {klWait ? <span className="inline-block w-24"><Skel h={22} /></span> : klOn ? <Badge tone={kl.status === 'Hold' || kl.status === 'Cancelled' ? 'danger' : 'info'} label={kl.status ?? ''} /> : klNvocc ? (
                // sweep 27 (L20): a Kinetic NVOCC booking's status follows its lifecycle, so no hand-set status here
                <Badge tone={WORKFLOW_STATUS_TONE[workflowStatus]} label={workflowStatus} />
              ) : (
              <div className="flex items-center gap-2">
                <Badge tone={WORKFLOW_STATUS_TONE[workflowStatus]} label={workflowStatus} />
                <label className="flex items-center gap-1.5 text-[11px] text-muted">
                  Booking status
                  <select
                    value={workflowStatus}
                    onChange={(e) =>
                      setBookingWorkflowStatus(booking.id, e.target.value as BookingWorkflowStatus, 'Ops')
                    }
                    disabled={workflowStatus === 'Hold'}
                    className="rounded-btn border border-line bg-surface px-2.5 py-1 text-xs font-medium text-heading focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-60"
                  >
                    {BOOKING_WORKFLOW_STATUSES.filter((st) => st === workflowStatus || (st !== 'Hold' && st !== 'Cancelled')).map((st) => (
                      <option key={st} value={st}>{st}</option>
                    ))}
                  </select>
                </label>
              </div>
              )}
            </div>
            <p className="mt-1 text-sm text-body">
              {booking.bookingPartyName} · {booking.pol} → {booking.pod} · {booking.vesselName} / {booking.voyageNo}
              {booking.hblNo && (
                <>
                  {' · HBL '}
                  <span className="font-mono">{booking.hblNo}</span>
                </>
              )}
            </p>
          </div>
          {/* K6: no Cancel, Void or Delete. A booking is put on hold with a reason (HoldControl, below the header). */}
          {booking.cancelled && (
            <span className="rounded-badge bg-ers px-2.5 py-1 text-[11px] font-semibold text-er">
              {booking.voided ? 'Voided' : 'Cancelled'}
              {(booking.voidReason || booking.cancelReason) && (
                <span className="ml-1 font-normal">
                  &#183; {booking.voided ? booking.voidReason : booking.cancelReason}
                </span>
              )}
            </span>
          )}
        </div>
        {/* Cycle progress (doc §6 — computed, never manual). Kinetic NVOCC shows its box-based strip instead (bug 22). */}
        {!klNvocc && <div className="mt-4 flex items-center gap-3">
          <div className="flex-1">
            <ProgressBar pct={pct} color="#10B981" height={7} />
          </div>
          <span className="font-mono text-xs font-semibold text-heading">{pct}%</span>
          <span className="text-[11px] text-muted">cycle — computed from milestones</span>
        </div>}
        <CutoffFlag booking={booking} entries={entries} />
        {/* Latest update (Workflow v3 §9) */}
        <p className="mt-1.5 text-[11px] text-muted">
          Latest update:{' '}
          {latestActivity ? (
            <>
              <span className="text-body">{latestActivity.action}</span>
              {' · '}
              {fmtDateTime(latestActivity.at)}
            </>
          ) : (
            '—'
          )}
        </p>

        {/* Kinetic (1004): status worked out from the boxes; otherwise the milestone roadmap */}
        {/* Siddharth 18 Dec: the RKS lifecycle ship replaces the dot strip on a Kinetic NVOCC booking */}
        {klNvocc && <KlHeaderShip booking={booking} allocated={allocated} onHold={kl.status === 'Hold' || workflowStatus === 'Hold'} />}
        {!klNvocc && <div className="mt-4 border-t border-line pt-4">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
            {booking.direction} lifecycle roadmap — computed from milestones
          </p>
          <StageStepper stages={roadmap} currentIndex={roadmapIndex} />
        </div>}
      </div>

      {booking.demo && (
        <div className="rounded-card border border-accent-orange/40 bg-accent-orange/5 px-3 py-2 text-sm">
          <strong>Demo row.</strong> This booking was imported from the historical
          spreadsheet and never saved to the database, so it cannot be edited or
          have documents generated, and it is left out of every KPI.
        </div>
      )}

      <div className="mb-3">
        <BookingEditBar />
      </div>

      {!booking.cancelled && !booking.demo && <HoldControl dbId={booking.dbId} onHold={workflowStatus === 'Hold'} isAdmin={isAdmin} />}

      <div className="flex flex-wrap items-center gap-4">
        <SalesOwnerPicker table="bookings" id={booking.dbId} />
        <CloneBookingButton booking={booking} />
      </div>
      {kinetic && booking.module === 'nvocc' && booking.dbId && booking.hazmatStatus === 'Haz' && <KlHazGate bookingId={booking.dbId} />}
      <>
      <Tabs tabs={TABS} active={tab} onChange={setTab} />

      <Card className="p-5">
       <ErrorBoundary where={`Booking tab: ${tab}`} resetKey={`${booking.id}:${tab}`}>
        {tab === 'overview' && (
          <div className="space-y-6">
            <BookingOverviewTab booking={booking} />
            {/* Bug list 13 Dec #22 (retest): a Kinetic NVOCC booking keeps one lifecycle view, the box-based strip above.
                Its milestones are still marked and shown on the tabs each one names. */}
            {!klOn && !klWait && <MilestonesTab
              booking={booking}
              entries={entries}
              onMark={(key, completedAt) => markMilestone(booking.id, key, 'Ops', completedAt)}
              onEditDate={(key, completedAt) => updateMilestoneDate(booking.id, key, completedAt, currentUser?.name ?? 'Admin')}
            />}
            {/* Activity log: append-only audit, read straight from Postgres. Names, not ids; rapid toggles collapse into one line. */}
            <div>
              <h3 className="text-[15px] font-semibold">Activity log</h3>
              <p className="mb-2 text-xs text-muted">Append-only. One entry per save, with the old and new value and who made it</p>
              <BookingAuditLog dbId={booking.dbId} key={booking.dbId + String(activities.length)} />
            </div>
          </div>
        )}
        {tab === 'boxes' && <KlBoxesTabWired booking={booking} onCount={setBoxCount} />}
        {tab === 'rates' && isAdmin && <KlRatesTab booking={booking} />}
        {tab === 'container' && <ContainerInfoTab booking={booking} />}
        {tab === 'product' && (
          <div className="space-y-5">
            <ProductInfoTab booking={booking} />
            <DocumentFieldsSection booking={booking} section="product" />
          </div>
        )}
        {tab === 'shipment' && (
          <div className="space-y-5">
            <ShipmentDetailsTab
              booking={booking}
              onPortsChange={(fields) => updateShipmentPorts(booking.id, fields, 'Ops')}
              onVesselLegsChange={(legs) => updateVesselLegs(booking.id, legs, 'Ops')}
            />
            <DocumentFieldsSection booking={booking} section="shipment" />
          </div>
        )}
        {tab === 'agents' && (
          <div className="space-y-5">
            {kinetic && booking.module === 'nvocc' ? <KlPartiesCard booking={booking} /> : <AgentDetailsTab booking={booking} />}
            <DocumentFieldsSection
              booking={booking}
              section="agents"
              title="Depot, surveyor and CHA"
            />
          </div>
        )}
        {tab === 'yard' && (
          <div className="space-y-6">
            <ContainerYardTab booking={booking} />
          <ContainerActivitiesTab
            recordId={booking.id}
            containerNos={(booking.containerDetails ?? []).map((c) => c.containerNo.trim()).filter(Boolean)}
            milestones={{
              defs: milestoneDefs(booking.direction).filter((d) => MILESTONE_TAB_MAP[d.key] === 'activities'),
              entries,
              onMark: (key, completedAt) => markMilestone(booking.id, key, 'Ops', completedAt),
              onEditDate: (key, completedAt) =>
                updateMilestoneDate(booking.id, key, completedAt, currentUser?.name ?? 'Admin'),
            }}
          />
          </div>
        )}
        {tab === 'invoicing' && (
          <>
          <InvoicingTab
            booking={booking}
            milestones={{
              defs: milestoneDefs(booking.direction).filter((d) => MILESTONE_TAB_MAP[d.key] === 'invoicing'),
              entries,
              onMark: (key, completedAt) => markMilestone(booking.id, key, 'Ops', completedAt),
              onEditDate: (key, completedAt) =>
                updateMilestoneDate(booking.id, key, completedAt, currentUser?.name ?? 'Admin'),
            }}
          />
          </>
        )}
        {tab === 'documents' && (
          <div className="space-y-6">
            {/* Kinetic NVOCC (1006): the release gate for the Original BL and the DO, K06 */}
            {kinetic && booking.module === 'nvocc' && booking.dbId && <KlReleaseGate bookingId={booking.dbId} bookingRef={booking.id} />}
            {kinetic && booking.module === 'nvocc' && booking.dbId && <KlDocChecklistWired booking={booking} />}
            {/* Documents this booking can produce, from the booking's own
                data. The BL is created here too — there is no separate BL
                section. */}
            <Suspense fallback={<p className="p-4 text-sm text-muted">Loading document engine…</p>}>
              <DocumentMakerTab booking={booking} />
            </Suspense>

            {/* Documents that arrive from outside — VGM, CLP, Shipping Bill,
                Commercial Invoice, COO, MSDS and the rest. These are tracked
                and uploaded, never generated, so they keep their own list
                rather than being folded into the cards above. */}
            <DocumentsTab
              booking={booking}
              showBlPanel={false}
            milestones={{
              defs: milestoneDefs(booking.direction).filter((d) => MILESTONE_TAB_MAP[d.key] === 'documents'),
              entries,
              onMark: (key, completedAt) => markMilestone(booking.id, key, 'Ops', completedAt),
              onEditDate: (key, completedAt) =>
                updateMilestoneDate(booking.id, key, completedAt, currentUser?.name ?? 'Admin'),
              }}
            />
            <div>
              <h3 className="mb-2 text-[15px] font-semibold">File register</h3>
              <DocumentCentre bookingDbId={booking.dbId} />
            </div>
          </div>
        )}
       </ErrorBoundary>
      </Card>
      </>
    </div>
    </BookingEditProvider>
  )
}

/**
 * Part 3 (18 Dec): the Kinetic NVOCC booking page in the RKS pattern. The header (KlBookingHeader) holds the number, status, Edit and the
 * More menu (Print, Copy booking no., Hold or Resume, Copy booking, Copy link) with the small lifecycle ship under it; the tab is kept
 * in the address (?tab=...) like RKS, so a copied link opens the same tab.
 */
function KlNvoccBody({ booking, klStatus, klWait, isAdmin, allocated, boxCount, setBoxCount, entries, activitiesCount }: {
  booking: import('../lib/types').Booking; klStatus: string | null; klWait: boolean; isAdmin: boolean; allocated: string[]
  boxCount: number | undefined; setBoxCount: (n: number) => void; entries: import('../lib/types').MilestoneEntry[]; activitiesCount: number
}) {
  const [params] = useSearchParams()
  const tab = params.get('tab') || 'overview'
  const goTab = useTabStep() // Back leaves the tab first, then the booking (24 Dec)
  const setTab = useCallback((k: string, make?: KlMake, step?: string) => {
    const next = new URLSearchParams(params)
    if (k === 'overview') next.delete('tab'); else next.set('tab', k)
    next.delete('invoice')
    next.delete('do')
    if (step) next.set('step', step); else next.delete('step') // the step whose paper this is about
    if (isKlForm(make)) next.set('do', make) // Issue CRO, Allocate and Attach open their own form
    else if (make) { next.set('new', 'sales'); next.set('bill', make) } // Make freight invoice opens the new invoice itself, of that type
    goTab(next)
  }, [params, goTab])
  const workflowStatus = workflowStatusOf(booking)
  const onHold = klStatus === 'Hold' || workflowStatus === 'Hold'
  // S12 (SQL 3682): the short top with the ship over the eight stages; without the switch the header from before
  const topOn = useFeature('nv_booking_top')
  const { tabs, commentCount, setCommentCount } = useKlTabs(booking, isAdmin, boxCount)
  const keys = useMemo(() => new Set(tabs.map((t) => t.key)), [tabs])
  const glance = useKlGlance(booking.dbId, topOn, [tab, entries.length, allocated.length, booking.etd, booking.eta, booking.freightTerms, booking.containerQty, booking.workflowStatus].join('|'))
  const may = useKlMay(keys)
  const tabRow = useRef<HTMLDivElement>(null), navigate = useNavigate(), { dirtyCount } = useBookingEdit()
  /** the tab row comes to the top of the screen, so the content of the tab that was pressed is in sight; nothing moves when it is there already */
  const openHbl = useOpenHbl(booking)
  const openTab = useCallback((k: string, make?: KlMake, step?: string) => {
    if (k === 'do_desk' || k === 'dnd') { // the DO itself is issued on the DO desk, under Documents; detention is charged on its own page
      navigate(k === 'dnd' ? '/free-days?tab=dnd' : `/documents?tab=do&sub=${encodeURIComponent('Ready to issue')}&open=${encodeURIComponent(booking.bookingRef)}`)
      return
    }
    // asked before the BL is made, because its number is used up; the page's guard then does not ask a second time
    if (k === 'documents' && step?.startsWith('hbl_') && (dirtyCount === 0 || window.confirm(`You have ${dirtyCount} unsaved change${dirtyCount === 1 ? '' : 's'} on this booking. Leave and discard them?`))) { if (dirtyCount) letGo(); void openHbl(step, (at) => setTab('documents', undefined, at)); return }
    setTab(k, make, step)
    if (!topOn) return
    const el = tabRow.current, y = el ? el.getBoundingClientRect().top + window.scrollY : 0
    if (window.scrollY > y - 8 || window.innerWidth < 768) window.scrollTo({ top: Math.max(0, y - 4), behavior: reducedMotion() ? 'auto' : 'smooth' })
  }, [setTab, topOn, dirtyCount, navigate, booking.bookingRef, openHbl])
  const notes = (
    <>
      {booking.demo && <p className="bk-note bk-note-warn mt-2"><strong>Demo row.</strong> This booking was imported from the historical spreadsheet and never saved to the database, so it cannot be edited or have documents generated, and it is left out of every KPI.</p>}
      {/* 21 Dec: SI, VGM and gate cut-offs, missed or within 3 days, read with Kinetic's own step ticks; reread when the tab changes */}
      {booking.dbId && <QuickMissing id={booking.dbId} seen={booking} />}
      <KlCutoffStrip bookingId={booking.dbId} version={`${tab}:${entries.length}:${allocated.length}`} />
    </>
  )
  const tabsPart = <KlNvoccTabs booking={booking} tab={tab} setTab={openTab} allocated={allocated} setBoxCount={setBoxCount} tabs={tabs} commentCount={commentCount} setCommentCount={setCommentCount}
    entries={entries} activitiesCount={activitiesCount} top={topOn ? { glance, may, onHold, rowRef: tabRow } : undefined}
    locked={!!booking.cancelled || klStatus === 'Closed' || klStatus === 'Cancelled'} />
  if (topOn) {
    return (
      <Bk className="space-y-4 pb-10">
        <KlBookingTopWired booking={booking} glance={glance} status={klStatus ?? workflowStatus} statusWaiting={klWait} onHold={onHold} isAdmin={isAdmin} may={may} go={openTab} tab={tab} tabs={keys} notes={notes} />
        {!booking.demo && <KlSendMenu booking={booking} />}
        {booking.dbId && booking.hazmatStatus === 'Haz' && <KlHazGate bookingId={booking.dbId} />}
        {tabsPart}
      </Bk>
    )
  }
  return (
    <Bk className="space-y-4 pb-10">
      <KlBookingHeader
        booking={booking}
        status={klStatus ?? workflowStatus}
        statusWaiting={klWait}
        onHold={onHold}
        isAdmin={isAdmin}
        ship={<KlHeaderShip booking={booking} allocated={allocated} onHold={onHold} />}
        notes={notes}
      />
      {!booking.demo && <KlSendMenu booking={booking} />}
      {booking.dbId && booking.hazmatStatus === 'Haz' && <KlHazGate bookingId={booking.dbId} />}
      {tabsPart}
    </Bk>
  )
}

/** The tabs of a Kinetic NVOCC booking this person has. */
function useKlTabs(booking: import('../lib/types').Booking, isAdmin: boolean, boxCount: number | undefined) {
  // Part 3: "Comments 2" only when there are comments, as on RKS
  const [commentCount, setCommentCount] = useState(0)
  useEffect(() => {
    if (!booking.dbId) return
    let live = true
    void Promise.resolve(supabase.from('record_comments').select('id', { count: 'exact', head: true }).eq('table_name', 'bookings').eq('record_id', booking.dbId))
      .then(({ count }) => { if (live) setCommentCount(count ?? 0) }, () => undefined)
    return () => { live = false }
  }, [booking.dbId])
  // Access plan (Siddharth, 22 Dec): staff without the NVOCC bookings list (Dhananjay, Sudarshan) get a slim booking, as on RKS: the
  // Overview, then only their own tabs (Container info for those who work the containers, Invoicing for Accounts, Documents, Lifecycle).
  const access = useAccess()
  const currentUser = useCurrentUser()
  const tick = useFeature('invoicing_tab_tick')
  const viewAs = useAuthStore((s) => s.viewAsRole)
  // A2 (26 Dec): Dhananjay has the list now; his booking stays the slim one, as at RKS (F81): the full page is for people who make bookings.
  const slim = !isAdmin && access.loaded && (!bookingListOpen('nvocc', String(viewAs ?? currentUser?.role ?? ''), access) || !access.can('kbookings.nvocc_new.use'))
  const all = [
    { key: 'overview', label: 'Overview' },
    { key: 'shipment', label: 'Shipment' },
    { key: 'container', label: 'Container info', badge: boxCount },
    { key: 'documents', label: 'Documents' },
    { key: 'lifecycle', label: 'Lifecycle' },
    { key: 'invoicing', label: 'Invoicing' },
    { key: 'comments', label: commentCount ? `Comments ${commentCount}` : 'Comments' },
    { key: 'history', label: 'History' },
  ]
  // F82 (the switch invoicing_tab_tick): the Invoicing tab follows its own tick for everyone, not only on the slim page. A link with ?tab=invoicing opens the Overview then
  const tabs = all.filter((t) => !(tick && t.key === 'invoicing' && !isAdmin && access.loaded && !access.can('kb.invoicing.view'))).filter((t) => !slim || (t.key === 'container' ? access.can('kb.container.use') : t.key === 'invoicing' ? access.can('kb.invoicing.view') : !['shipment', 'comments', 'history'].includes(t.key)))
  return { tabs, commentCount, setCommentCount }
}

/**
 * Kinetic NVOCC booking tabs in the RKS order (Siddharth 18 Dec): Overview, Shipment, Container info, Documents, Lifecycle,
 * Invoicing (with the costing), Comments, History. Old tab names in links (?tab=boxes, containers, agents, product, yard, rates) open the tab that holds them now.
 */
function KlNvoccTabs({ booking, tab: raw, setTab, allocated, setBoxCount, entries, activitiesCount, locked = false, tabs, setCommentCount, top }: {
  booking: import('../lib/types').Booking; tab: string; setTab: (t: string, make?: KlMake, step?: string) => void; allocated: string[]; locked?: boolean
  setBoxCount: (n: number) => void; entries: import('../lib/types').MilestoneEntry[]; activitiesCount: number
  tabs: { key: string; label: string; badge?: number }[]; commentCount: number; setCommentCount: (n: number) => void
  /** the new top is on: What is left and the papers come first on the Overview, and the stages stand at the top of the page only */
  top?: { glance: KlGlance | null | undefined; may: KlMay; onHold: boolean; rowRef: React.RefObject<HTMLDivElement | null> }
}) {
  const { markMilestone, updateShipmentPorts, updateVesselLegs, updateMilestoneDate } = useDataStore()
  const currentUser = useCurrentUser()
  const { editing } = useBookingEdit()
  const aliased = KL_TAB_ALIAS[raw] ?? raw, [params] = useSearchParams()
  const histOn = useFeature('nv_history')
  const tab = tabs.some((t) => t.key === aliased) ? aliased : 'overview'
  return (
    <>
      <div ref={top?.rowRef} className={top ? 'bkt-tabs' : undefined}>
        <Tabs tabs={tabs} active={tab} onChange={setTab} />
        {/* the top is out of sight while somebody types further down on a phone */}
        {top && editing && <div className="flex items-center justify-end gap-2 border-b py-1.5 md:hidden" style={{ borderColor: 'var(--bk-row)' }}><KlEditButtons /></div>}
      </div>
      <ErrorBoundary where={`Booking tab: ${tab}`} resetKey={`${booking.id}:${tab}`}>
        {tab === 'overview' && (
          <div className="space-y-4">
            {top ? (
              <div className="g12-fit grid">
                <KlLeftCard g={top.glance} may={top.may} go={setTab} onHold={top.onHold} />
                <KlPapersCard g={top.glance} hblNo={booking.hblNo} onOpen={tabs.some((t) => t.key === 'documents') ? () => setTab('documents') : undefined} />
                <KlNvRatesCard key={booking.dbId} booking={booking} locked={locked} onMore={() => setTab('rates')} />
              </div>
            ) : booking.dbId && <KlStageLine bookingId={booking.dbId} version={entries.length} />}
            <NvCertOnOverview booking={booking} />
            <Card className="p-5"><BookingOverviewTab booking={booking} noMilestone={!!top} /></Card>
            <KlAgentsDepotCard booking={booking} onEdit={tabs.some((t) => t.key === 'shipment') ? () => setTab('shipment') : undefined} />
            {booking.dbId && <TimelineCard booking={booking.dbId} />}
          </div>
        )}
        {tab === 'shipment' && (
          // Part 3: each party and detail once. The document fields sit inside the card they belong to (no separate "...for documents" cards).
          <div className="space-y-4">
            <KlPartiesCard booking={booking} />
            <BkCard title="Depot, surveyor and CHA"><DocumentFieldsSection booking={booking} section="agents" bare /></BkCard>
            <BkCard title="Shipment details">
              <ShipmentDetailsTab
                booking={booking}
                onPortsChange={(fields) => updateShipmentPorts(booking.id, fields, 'Ops')}
                onVesselLegsChange={(legs) => updateVesselLegs(booking.id, legs, 'Ops')}
              />
              <p className="bk-label mb-2 mt-6">Printed on the documents</p>
              <DocumentFieldsSection booking={booking} section="shipment" bare />
            </BkCard>
            {/* change 7: every roll-over on the booking, with the Roll over button */}
            <KlRolloverCard booking={booking} />
            <BkCard title="Product info">
              <ProductInfoTab booking={booking} />
              <p className="bk-label mb-2 mt-6">Printed on the documents</p>
              <DocumentFieldsSection booking={booking} section="product" bare />
            </BkCard>
          </div>
        )}
        {tab === 'container' && (
          // sweep 23: a closed or cancelled booking is read only here; its boxes cannot be added, swapped or released
          <KlContainerInfo booking={booking} allocated={allocated} onCount={setBoxCount} locked={locked} />
        )}
        {(tab === 'documents' || tab === 'lifecycle') && <KlLifecycleTab key={tab} view={tab} booking={booking} allocated={allocated} toStep={params.get('step')} go={(to, step) => setTab(to, undefined, step)} />}
        {tab === 'invoicing' && (
          <Card className="p-5">
            <InvoicingTab
              booking={booking} locked={locked} toCosting={raw === 'rates'}
              milestones={{
                defs: milestoneDefs(booking.direction).filter((d) => MILESTONE_TAB_MAP[d.key] === 'invoicing'),
                entries,
                onMark: (key, completedAt) => markMilestone(booking.id, key, 'Ops', completedAt),
                onEditDate: (key, completedAt) => updateMilestoneDate(booking.id, key, completedAt, currentUser?.name ?? 'Admin'),
              }}
            />
          </Card>
        )}
        {tab === 'comments' && (booking.dbId
          ? <CommentsView record={{ table: 'bookings', id: booking.dbId }} onCount={setCommentCount} />
          : <BkCard><p className="bk-muted text-[13px]">Save the booking first.</p></BkCard>)}
        {tab === 'history' && (histOn ? <KlBookingHistory bookingId={booking.dbId} version={activitiesCount} /> :
          <BkCard title="History">
            <p className="bk-caption mb-2">Every save on this booking, with the old and new value and who made it.</p>
            <BookingAuditLog dbId={booking.dbId} key={booking.dbId + String(activitiesCount)} />
          </BkCard>
        )}
      </ErrorBoundary>
    </>
  )
}

/** The port picker in the same pill chrome as the fields around it. */
function PortPill({
  label,
  value,
  disabled,
  onSelect,
}: {
  label: string
  value: string
  disabled?: boolean
  onSelect: (v: string) => void
}) {
  return (
    <div className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
      <p className="font-mono text-[10px] uppercase tracking-wide text-muted">{label}</p>
      <div className="-mx-1 mt-0.5">
        {/* Siddharth, 21 Dec (match RKS): the RKS port picker, with "Add to master" when the port is not there */}
        <MasterPicker master="sea_port" value={value} placeholder={disabled ? '—' : 'Search or add a port'} disabled={disabled}
          onPick={(p) => onSelect(p.name)} onClear={() => onSelect('')} />
      </div>
    </div>
  )
}

/** Kinetic Boxes & CRO tab: reads the shared booking facts and the page's Edit state (K-F20, K-F38) */
function KlBoxesTabWired({ booking, onCount }: { booking: import('../lib/types').Booking; onCount: (n: number) => void }) {
  const { editing } = useBookingEdit()
  const facts = useKlBookingFacts(booking, true)
  return <KlContainersCroTab booking={booking} onCount={onCount} editing={editing} facts={{ surveyorId: facts.surveyorId, emptyYardId: facts.emptyYardId }} onChanged={facts.reload} />
}

/** Kinetic documents needed for this booking, one list per direction (audit row 013) */
function KlDocChecklistWired({ booking }: { booking: import('../lib/types').Booking }) {
  const facts = useKlBookingFacts(booking, true)
  return <KlDocChecklist booking={booking} facts={facts} />
}

/** Back to the list; an unfinished edit is asked about by the page's guard (lib/leaveGuard). */
function BackToListLink() {
  const back = useNvoccBack()
  return (
    <BackLink to={back.to} className="mb-2 inline-flex items-center gap-1 text-xs text-muted hover:text-heading">
      <ArrowLeft size={13} /> {back.label}
    </BackLink>
  )
}

/* ── Tab: Container info ─────────────────────────────────────── */

const EMPTY_CONTAINER_ROW: import('../lib/types').ContainerLineItem = {
  containerNo: '',
  containerType: '',
  emptyLaden: 'Laden',
  noOfPkgs: '',
  pkgUnit: '',
  grossWeight: '',
  netWeight: '',
  cargoWeight: '',
  sealNo: '',
  customSealNo: '',
  pickupDate: null,
  gateIn: null,
  sob: null,
}

const DATE_FIELDS = ['pickupDate', 'gateIn', 'sob'] as const

const cellInputCls =
  'w-full min-w-[92px] rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-heading focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary'

function ContainerInfoTab({ booking }: { booking: import('../lib/types').Booking }) {
  const {
    updateContainerInfoField, requestBookingFieldChange, updateContainerDetails,
    approvals, masters, containers, fetchContainers, fetchContainerTypes,
  } = useDataStore()
  const currentUser = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const actor = currentUser?.name ?? 'Ops'

  useEffect(() => {
    if (containers.length === 0) fetchContainers()
    fetchContainerTypes()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pendingContainerType = approvals.find(
    (a) => a.bookingId === booking.id && a.status === 'Pending' && a.fieldChange?.field === 'containerType',
  )

  // Every field here goes through the booking's Edit session: an Admin's
  // change collects in the draft and reaches the database only on Save, so
  // Cancel really discards it. Non-admins keep the approval-request path.
  const { editing, canEdit, valueOf, setField } = useBookingEdit() // 1020: canEdit = Admin, or on Kinetic an NVOCC booking editor
  const binding = useFieldBinding(booking, (field, label, value) =>
    canEdit
      ? updateContainerInfoField(
          booking.id,
          field as Parameters<typeof updateContainerInfoField>[1],
          value,
          actor,
        )
      : requestBookingFieldChange(booking.id, field, label, value, actor),
  )
  const draftEditing = editing && canEdit

  // "Number of containers" drives how many rows show in the table below —
  // resizing keeps whatever's already filled in and pads/truncates rather
  // than wiping the table every time the count changes.
  const count = Math.max(0, parseInt(binding.value('numberOfContainers') || '0', 10) || 0)
  const details = (draftEditing
    ? (valueOf('containerDetails' as never) as typeof booking.containerDetails)
    : booking.containerDetails) ?? []

  // The container table is one booking column (container_details), so while
  // an Admin is editing it belongs in the draft like any other field.
  const commitDetails = (next: NonNullable<typeof booking.containerDetails>) =>
    draftEditing
      ? setField('containerDetails' as never, next as never)
      : updateContainerDetails(booking.id, next, actor)

  const setCount = (v: string) => {
    const next = Math.max(0, Math.min(999, parseInt(v || '0', 10) || 0))
    binding.commit('numberOfContainers', 'Number of containers', v.trim() === '' ? '' : String(next))
    commitDetails(Array.from({ length: next }, (_, i) => details[i] ?? EMPTY_CONTAINER_ROW))
  }

  // Numbers pasted from a list go into the first empty rows, then new rows.
  const addPasted = (boxes: PastedBox[]) => {
    const next = pasteIntoDetails(details, boxes, EMPTY_CONTAINER_ROW)
    binding.commit('numberOfContainers', 'Number of containers', String(next.length))
    commitDetails(next)
  }

  const setRowField = (index: number, field: keyof import('../lib/types').ContainerLineItem) =>
    (v: string) => {
      const next = [...details]
      while (next.length <= index) next.push({ ...EMPTY_CONTAINER_ROW })
      const isDateField = (DATE_FIELDS as readonly string[]).includes(field)
      next[index] = { ...next[index], [field]: v === '' && isDateField ? null : v }
      commitDetails(next)
    }

  const setFreeDays = (field: 'freeDaysOrigin' | 'freeDaysDest', label: string) => (v: string) => {
    const next = Math.max(0, Math.min(999, parseInt(v || '0', 10) || 0))
    binding.commit(field, label, String(next))
  }

  return (
    <div className="space-y-4">
      <PasteContainers existing={details.map((r) => r.containerNo ?? '').filter(Boolean)} disabled={!binding.canType} onAdd={addPasted} fleet={containers} rows={Math.max(count, details.length)} types={masters.containerTypes} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <EditableSelectPill
          label="Container type"
          value={binding.value('containerType')}
          options={masters.containerTypes}
          disabled={!!pendingContainerType || !binding.canType}
          hint={pendingContainerType ? `Pending Admin approval → ${pendingContainerType.fieldChange!.value}` : undefined}
          onChange={(v) => binding.commit('containerType', 'Container type', v)}
        />
        <EditableTextPill
          label="Number of containers"
          value={binding.value('numberOfContainers')}
          disabled={!binding.canType}
          onChange={setCount}
        />
        <EditableTextPill
          label="Free days (origin)"
          value={binding.value('freeDaysOrigin')}
          disabled={!binding.canType}
          onChange={setFreeDays('freeDaysOrigin', 'Free days (origin)')}
        />
        <EditableTextPill
          label="Free days (destination)"
          value={binding.value('freeDaysDest')}
          disabled={!binding.canType}
          onChange={setFreeDays('freeDaysDest', 'Free days (destination)')}
        />
      </div>

      <div className="rounded-card border border-line bg-surface-2/40 p-5">
        <div className="flex items-center gap-2">
          <ContainerIcon size={16} className="text-primary" />
          <h3 className="text-[13px] font-semibold text-heading">
            Container details {count > 0 && <span className="font-mono text-muted">({count})</span>}
          </h3>
        </div>
        {count === 0 ? (
          <p className="mt-2 text-xs text-muted">
            Set "Number of containers" above to add a row per container.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[1440px] border-separate border-spacing-0">
              <thead>
                <tr>
                  {[
                    'Container No', 'Container Type', 'Empty/Laden', 'No of Pkgs', 'Pkg Unit',
                    'Net Weight', 'Gross Weight', 'VGM Weight', 'Cargo Weight', 'Seal', 'Custom Seal',
                  ].map((h) => (
                    <th
                      key={h}
                      className="border-b border-line px-2 pb-2 text-left font-mono text-[10px] font-semibold uppercase tracking-wide text-muted"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: count }).map((_, i) => {
                  const row = details[i] ?? EMPTY_CONTAINER_ROW
                  return (
                    <tr key={i}>
                      <td className="border-b border-line px-2 py-1.5">
                        <ContainerNoCell
                          value={row.containerNo}
                          placeholder={`Container ${i + 1}`}
                          containers={containers}
                          disabled={!binding.canType}
                          onChange={setRowField(i, 'containerNo')}
                        />
                      </td>
                      <td className="border-b border-line px-2 py-1.5">
                        <select
                          value={row.containerType}
                          onChange={(e) => setRowField(i, 'containerType')(e.target.value)}
                          disabled={!binding.canType}
                          className={cellInputCls}
                        >
                          <option value="">—</option>
                          {masters.containerTypes.map((t) => (
                            <option key={t} value={t}>{t}</option>
                          ))}
                        </select>
                      </td>
                      <td className="border-b border-line px-2 py-1.5">
                        <select
                          value={row.emptyLaden}
                          onChange={(e) => setRowField(i, 'emptyLaden')(e.target.value)}
                          disabled={!binding.canType}
                          className={cellInputCls}
                        >
                          <option value="Laden">Laden</option>
                          <option value="Empty">Empty</option>
                        </select>
                      </td>
                      <td className="border-b border-line px-2 py-1.5">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={row.noOfPkgs}
                          onChange={(e) => setRowField(i, 'noOfPkgs')(e.target.value.replace(/[^0-9,]/g, ''))}
                          disabled={!binding.canType}
                          className={cellInputCls}
                        />
                      </td>
                      <td className="border-b border-line px-2 py-1.5">
                        <input
                          type="text"
                          value={row.pkgUnit}
                          onChange={(e) => setRowField(i, 'pkgUnit')(e.target.value)}
                          disabled={!binding.canType}
                          className={cellInputCls}
                        />
                      </td>
                      <td className="border-b border-line px-2 py-1.5">
                        <WeightCell problem={weightProblem} label={`Net weight in kg, row ${i + 1}`} value={row.netWeight} onChange={setRowField(i, 'netWeight')} disabled={!binding.canType} />
                      </td>
                      <td className="border-b border-line px-2 py-1.5">
                        <WeightCell problem={weightProblem} label={`Gross weight in kg, row ${i + 1}`} value={row.grossWeight} onChange={setRowField(i, 'grossWeight')} disabled={!binding.canType} />
                      </td>
                      <td className="border-b border-line px-2 py-1.5">
                        <WeightCell
                          value={
                            row.grossWeight.trim() === ''
                              ? ''
                              : ((parseFloat(row.grossWeight) || 0) + 2500).toFixed(2)
                          }
                          onChange={() => {}}
                          disabled
                        />
                      </td>
                      <td className="border-b border-line px-2 py-1.5">
                        <WeightCell label={`Cargo weight in kg, row ${i + 1}`} value={row.cargoWeight} onChange={setRowField(i, 'cargoWeight')} disabled={!binding.canType} />
                      </td>
                      <td className="border-b border-line px-2 py-1.5">
                        <input
                          type="text"
                          value={row.sealNo}
                          onChange={(e) => setRowField(i, 'sealNo')(e.target.value)}
                          disabled={!binding.canType}
                          className={cellInputCls}
                        />
                      </td>
                      <td className="border-b border-line px-2 py-1.5">
                        <input
                          type="text"
                          value={row.customSealNo}
                          onChange={(e) => setRowField(i, 'customSealNo')(e.target.value)}
                          disabled={!binding.canType}
                          className={cellInputCls}
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <VgmPanel booking={booking} canEdit={['admin', 'staff', 'ops', 'documentation'].includes(viewAsRole ?? currentUser?.role ?? '')} actor={actor} />
    </div>
  )
}

/* ── Tab: Product info ───────────────────────────────────────── */

function ProductInfoTab({ booking }: { booking: import('../lib/types').Booking }) {
  const {
    setHazmatStatus,
    updateHazmatDetail,
    updateContainerInfoField,
    requestBookingFieldChange,
    approvals,
  } = useDataStore()
  const currentUser = useCurrentUser()
  const actor = currentUser?.name ?? 'Ops'

  // Same Edit session as the rest of the booking: an Admin's change lives in
  // the draft until Save, so Cancel discards it. Non-admins keep the
  // approval-request path they had.
  const { editing, canEdit, valueOf, setField } = useBookingEdit() // 1020: canEdit = Admin, or on Kinetic an NVOCC booking editor
  const blLocked = useHasIssuedBl(booking.dbId)
  const binding = useFieldBinding(booking, (field, label, v) =>
    canEdit
      ? updateContainerInfoField(
          booking.id,
          field as Parameters<typeof updateContainerInfoField>[1],
          v,
          actor,
        )
      : requestBookingFieldChange(booking.id, field, label, v, actor),
  )
  const draftEditing = editing && canEdit

  const hazStatus: HazmatStatus = (binding.value('hazmatStatus') || 'Non-Haz') as HazmatStatus
  const details =
    (draftEditing
      ? (valueOf('hazmatDetails' as never) as HazmatDetails | undefined)
      : booking.hazmatDetails) ?? {}

  const setHaz = (field: keyof HazmatDetails, v: string) =>
    draftEditing
      ? setField('hazmatDetails' as never, { ...details, [field]: v } as never)
      : updateHazmatDetail(booking.id, field, v, actor)


  const pendingFor = (field: string) =>
    approvals.find((a) => a.bookingId === booking.id && a.status === 'Pending' && a.fieldChange?.field === field)

  const editField = (
    field: 'commodity' | 'hsCode' | 'principal' | 'freightTerms' | 'packages' | 'packageType' | 'grossWeightKg',
    label: string,
  ) =>
    (v: string) =>
      binding.commit(field, label, v)

  const hintFor = (field: string) => {
    const p = pendingFor(field)
    return p ? `Pending Admin approval → ${p.fieldChange!.value}` : undefined
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <EditableTextPill
          label="Commodity"
          value={binding.value('commodity')}
          disabled={!!pendingFor('commodity') || !binding.canType}
          hint={hintFor('commodity')}
          onChange={editField('commodity', 'Commodity')}
        />
        <EditableTextPill
          label="HS code"
          value={binding.value('hsCode')}
          disabled={!!pendingFor('hsCode') || !binding.canType}
          hint={hintFor('hsCode')}
          onChange={editField('hsCode', 'HS code')}
        />
        <div className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
          <p className="font-mono text-[10px] uppercase tracking-wide text-muted">No. of packages / Type</p>
          <div className="mt-0.5 flex items-center gap-1.5">
            <input
              type="text"
              inputMode="numeric"
              aria-label="Number of packages"
              defaultValue={binding.value('packages')}
              disabled={!!pendingFor('packages') || !binding.canType}
              key={`${editing}-${binding.value('packages')}`}
              onBlur={(e) => {
                if (e.target.value !== binding.value('packages')) editField('packages', 'Packages')(e.target.value)
              }}
              className="w-12 shrink-0 bg-transparent text-[13px] text-heading focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            />
            <span className="text-muted">/</span>
            {/* Siddharth, 21 Dec (match RKS): type-ahead from the Package types master, "Add to master" when it is not there */}
            <div className="min-w-0 flex-1">
              <MasterPicker master="package_type" value={binding.value('packageType')} placeholder="Type"
                disabled={!!pendingFor('packageType') || !binding.canType}
                onPick={(p) => editField('packageType', 'Package type')(p.name)} onClear={() => editField('packageType', 'Package type')('')} />
            </div>
          </div>
          {binding.canType && packagesProblem(binding.value('packages')) && <p className="mt-1 text-[11px] font-medium text-accent-coral" role="alert">{packagesProblem(binding.value('packages'))}</p>}
          {(hintFor('packages') || hintFor('packageType')) && (
            <p className="mt-1 text-[11px] text-accent-orange">{hintFor('packages') ?? hintFor('packageType')}</p>
          )}
        </div>
        <label className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
          <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Cargo weight</p>
          <WeightCell
            value={binding.value('grossWeightKg') ? Number(binding.value('grossWeightKg')).toFixed(2) : ''}
            onChange={editField('grossWeightKg', 'Cargo weight')}
            disabled={!!pendingFor('grossWeightKg') || !binding.canType}
            bare
          />
          {hintFor('grossWeightKg') && <p className="mt-1 text-[11px] text-accent-orange">{hintFor('grossWeightKg')}</p>}
        </label>
        <label className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
          <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Freight terms</p>
          {/* No default (spec v2): the wizard used to start at Prepaid, so a
              booking could be issued Prepaid without anybody choosing it.
              Labelled in capitals as v2 writes them; stored as it always was. */}
          <select
            value={binding.value('freightTerms')}
            disabled={!!pendingFor('freightTerms') || !binding.canType || blLocked}
            onChange={(e) => editField('freightTerms', 'Freight terms')(e.target.value)}
            className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          >
            <option value="">— not chosen —</option>
            <option value="Prepaid">PREPAID</option>
            <option value="Collect">COLLECT</option>
          </select>
          {!binding.value('freightTerms') && (
            <p className="mt-1 text-[11px] text-amber-600">
              Required before a non-draft BL. Not the same as the Incoterm.
            </p>
          )}
          {/* A suggestion only: CIF and CFR usually mean the shipper pays the
              freight, FOB that the consignee does. Nothing is set until the
              user chooses it. */}
          {!binding.value('freightTerms') && binding.canType && !blLocked && (() => {
            const term = (booking.shipmentTerms ?? '').trim().toUpperCase()
            const suggested = term === 'CIF' || term === 'CFR' ? 'Prepaid' : term === 'FOB' ? 'Collect' : null
            return suggested ? (
              <button
                type="button"
                className="mt-1 text-[11px] text-link hover:underline"
                onClick={() => editField('freightTerms', 'Freight terms')(suggested)}
              >
                {term} usually means {suggested.toUpperCase()} — use {suggested.toUpperCase()}
              </button>
            ) : null
          })()}
          {blLocked && (
            <p className="mt-1 text-[11px] text-amber-600">
              A BL is issued, so this is locked. Request an amendment on the Documents tab.
            </p>
          )}
          {hintFor('freightTerms') && <p className="mt-1 text-[11px] text-accent-orange">{hintFor('freightTerms')}</p>}
        </label>
        <EditableTextPill
          label="Principal"
          value={binding.value('principal')}
          disabled={!!pendingFor('principal') || !binding.canType}
          hint={hintFor('principal')}
          onChange={editField('principal', 'Principal')}
        />
        <label className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
          <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Haz / Non-Haz</p>
          <select
            value={hazStatus}
            disabled={!binding.canType}
            onChange={(e) =>
              draftEditing
                ? binding.commit('hazmatStatus', 'Haz / Non-Haz', e.target.value)
                : setHazmatStatus(booking.id, e.target.value as HazmatStatus, actor)
            }
            className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          >
            <option value="Non-Haz" className="bg-surface text-heading">Non-Haz</option>
            <option value="Haz" className="bg-surface text-heading">Haz</option>
          </select>
        </label>
        <EditableTextPill
          label={HAZMAT_FIELD_LABELS.specialProductText}
          value={details.specialProductText ?? ''}
          disabled={!binding.canType}
          onChange={(v) => setHaz('specialProductText', v)}
        />
      </div>

      <HsLines bookingDbId={booking.dbId} disabled={!binding.canType} />

      <CargoClassAndCosting binding={binding} />

      {hazStatus === 'Haz' && <MsdsSlot bookingDbId={booking.dbId} disabled={!binding.canType} />}

      {hazStatus === 'Haz' && (
        <div>
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">
            IMDG / hazardous cargo details
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {(Object.keys(HAZMAT_FIELD_LABELS) as (keyof HazmatDetails)[])
              .filter((field) => field !== 'specialProductText')
              .map((field) => (
              <EditableTextPill
                key={field}
                label={HAZMAT_FIELD_LABELS[field]}
                value={details[field] ?? ''}
                disabled={!binding.canType}
                onChange={(v) => setHaz(field, v)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/** Cargo class (REQ-073) and the "Costing later" tick (REQ-065). The database
    refuses to issue a BL or CRO while a class's required details are blank, or
    to issue a BL while costing is marked later (not on Kinetic, SQL 3604). */
function CargoClassAndCosting({ binding }: { binding: ReturnType<typeof useFieldBinding> }) {
  const kinetic = useCompanyKind() === 'kinetic'
  const oogNeedsApproval = !kinetic // 1020: no out-of-gauge approval on Kinetic
  const cls = binding.value('cargoClass') || 'General'
  const num = (field: string, label: string, unit: string) => (
    <label className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
      <p className="font-mono text-[10px] uppercase tracking-wide text-muted">{label} ({unit})</p>
      <input
        type="number"
        value={binding.value(field)}
        disabled={!binding.canType}
        onChange={(e) => binding.commit(field, label, e.target.value)}
        className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none disabled:opacity-60"
      />
    </label>
  )
  const tick = (field: string, label: string) => (
    <label className="flex items-center gap-2 text-xs text-body">
      <input
        type="checkbox"
        checked={binding.value(field) === 'true'}
        disabled={!binding.canType}
        onChange={(e) => binding.commit(field, label, e.target.checked ? 'true' : 'false')}
        className="h-4 w-4 accent-acc"
      />
      {label}
    </label>
  )
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <label className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
          <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Cargo class</p>
          <select
            value={cls}
            disabled={!binding.canType}
            onChange={(e) => binding.commit('cargoClass', 'Cargo class', e.target.value)}
            className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none disabled:opacity-60"
          >
            {['General', 'Reefer', 'Oversize'].map((o) => (
              <option key={o} value={o} className="bg-surface text-heading">{o}</option>
            ))}
          </select>
        </label>
        {cls === 'Reefer' && (
          <>
            {num('reeferSetTempC', 'Set temperature', '°C')}
            <label className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
              <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Ventilation</p>
              <input
                value={binding.value('reeferVentilation')}
                disabled={!binding.canType}
                onChange={(e) => binding.commit('reeferVentilation', 'Ventilation', e.target.value)}
                placeholder="e.g. 25 cbm/h or Closed"
                className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none disabled:opacity-60"
              />
            </label>
            {num('reeferHumidityPct', 'Humidity', '%')}
          </>
        )}
        {cls === 'Oversize' && (
          <>
            {num('oversizeLengthCm', 'Length', 'cm')}
            {num('oversizeWidthCm', 'Width', 'cm')}
            {num('oversizeHeightCm', 'Height', 'cm')}
            <label className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary sm:col-span-3">
              <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Special equipment (flat rack, open top, lashing...)</p>
              <input
                value={binding.value('oogEquipment')}
                disabled={!binding.canType}
                onChange={(e) => binding.commit('oogEquipment', 'Special equipment', e.target.value)}
                className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none disabled:opacity-60"
              />
            </label>
          </>
        )}
      </div>
      {cls === 'Reefer' && (
        <div className="flex flex-wrap gap-5">
          {tick('reeferGenset', 'Genset needed')}
          {tick('reeferPretripDone', 'Pre-trip inspection done')}
        </div>
      )}
      {cls === 'Oversize' && (
        <div className="flex flex-wrap gap-5">
          {tick('overHeight', 'Over height')}
          {tick('overWidth', 'Over width')}
        </div>
      )}
      {cls !== 'General' && (
        <p className="text-[11px] text-muted">Documents cannot be issued until these details are filled in.{cls === 'Oversize' && oogNeedsApproval ? ' Out-of-gauge cargo also needs an Admin approval (it appears on the Approvals page).' : ''}</p>
      )}
      <div className="space-y-2 rounded-btn border border-line p-3">
        {tick('afRequired', 'Advance filing required (US, EU, Canada or another lane that needs it)')}
        {binding.value('afRequired') === 'true' && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {(['afCountry', 'afRef'] as const).map((f) => (
              <label key={f} className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
                <p className="font-mono text-[10px] uppercase tracking-wide text-muted">{f === 'afCountry' ? 'Country / scheme' : 'Filing reference'}</p>
                <input value={binding.value(f)} disabled={!binding.canType} onChange={(e) => binding.commit(f, f === 'afCountry' ? 'Advance filing country' : 'Advance filing reference', e.target.value)} className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none disabled:opacity-60" />
              </label>
            ))}
            <label className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
              <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Filing date</p>
              <DateBox value={binding.value('afDate').slice(0, 10)} disabled={!binding.canType} onChange={(e) => binding.commit('afDate', 'Advance filing date', e.target.value)} className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none disabled:opacity-60" />
            </label>
            <p className="col-span-full text-[11px] text-muted">The BL cannot be issued until the reference and date are entered.</p>
          </div>
        )}
      </div>
      <div>{tick('costingLater', kinetic ? 'Costing later' : 'Costing later (blocks BL issue until cleared)')}</div>
    </div>
  )
}

/* ── Tab: Shipment details + milestone tracker (doc §6) ──────── */

function ShipmentDetailsTab({
  booking,
  onPortsChange,
  onVesselLegsChange,
}: {
  booking: import('../lib/types').Booking
  onPortsChange: (fields: {
    portOfReceipt?: string
    pol?: string
    pod?: string
    finalPlaceOfDischarge?: string
    transhipment?: 'Yes' | 'No'
  }) => void
  onVesselLegsChange: (legs: import('../lib/types').VesselLeg[]) => void
}) {
  // Ports and vessel legs are booking columns, so an Admin's change belongs
  // in the Edit draft like every other field -- otherwise Cancel would leave
  // a changed lane behind. Outside an Edit session the handlers passed in by
  // the page still apply (Freight Forwarding shares this component).
  const { editing, valueOf, setField } = useBookingEdit()
  const binding = useFieldBinding(booking, (field, _label, value) =>
    onPortsChange({ [field]: value } as Parameters<typeof onPortsChange>[0]),
  )
  const draftEditing = editing && binding.canType
  const shipUser = useCurrentUser()
  const shipViewAs = useAuthStore((st) => st.viewAsRole)
  const shipRole = ['admin', 'staff', 'ops', 'documentation'].includes(shipViewAs ?? shipUser?.role ?? '')
  const shipActor = shipUser?.name ?? 'Staff'

  const legs =
    (draftEditing
      ? (valueOf('vesselLegs' as never) as import('../lib/types').VesselLeg[] | undefined)
      : booking.vesselLegs) ?? []
  const commitLegs = (next: import('../lib/types').VesselLeg[]) =>
    draftEditing ? setField('vesselLegs' as never, next as never) : onVesselLegsChange(next)

  return (
    <div className="space-y-6">
      <div>
        <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Ports</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {/* Ports come from the Sea Ports master, never free text (spec M7).
              Typing a lane by hand is how production ended up holding
              "jjjjj to j" and "ffffffffff to JAW". */}
          <PortPill
            label="Port of Receipt"
            value={binding.value('portOfReceipt')}
            disabled={!binding.canType}
            onSelect={(v) => binding.commit('portOfReceipt', 'Port of Receipt', v)}
          />
          <PortPill
            label="Port of Loading"
            value={binding.value('pol')}
            disabled={!binding.canType}
            onSelect={(v) => binding.commit('pol', 'Port of Loading', v)}
          />
          <PortPill
            label="Port of Destination"
            value={binding.value('pod')}
            disabled={!binding.canType}
            onSelect={(v) => binding.commit('pod', 'Port of Destination', v)}
          />
          <PortPill
            label="Final Place of Discharge"
            value={binding.value('finalPlaceOfDischarge')}
            disabled={!binding.canType}
            onSelect={(v) => binding.commit('finalPlaceOfDischarge', 'Final Place of Discharge', v)}
          />
          <label className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
            <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Transhipment</p>
            <select
              value={binding.value('transhipment') || 'No'}
              disabled={!binding.canType}
              onChange={(e) => {
                const next = e.target.value as 'Yes' | 'No'
                binding.commit('transhipment', 'Transhipment', next)
                // Dropping back to No collapses to a single vessel leg.
                if (next === 'No' && legs.length > 1) commitLegs(legs.slice(0, 1))
              }}
              className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            >
              <option value="No" className="bg-surface text-heading">No</option>
              <option value="Yes" className="bg-surface text-heading">Yes</option>
            </select>
          </label>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <FieldPill label="MBL No." value={booking.mblNo ?? ''} />
        <FieldPill label="HBL No." value={booking.hblNo ?? ''} />
      </div>

      <VesselLegsSection
        booking={booking}
        legs={legs}
        readOnly={!binding.canType}
        onChange={commitLegs}
      />

      <RollCargoPanel booking={booking} canRoll={shipRole} />
      <ManifestPanel booking={booking} canEdit={shipRole} actor={shipActor} />
      <LettersPanel booking={booking} />
    </div>
  )
}

/* ── Tab: Milestones — moved out of Shipment details, last tab ── */

function MilestonesTab({
  booking,
  entries,
  onMark,
  onEditDate,
}: {
  booking: import('../lib/types').Booking
  entries: import('../lib/types').MilestoneEntry[]
  onMark: (key: string, completedAt: string) => void
  onEditDate: (key: string, completedAt: string) => void
}) {
  const currentUser = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const isAdmin = (viewAsRole ?? currentUser?.role) === 'admin'
  const defs = milestoneDefs(booking.direction)
  return (
    <div>
      <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">
        {booking.direction} milestone sequence — date-stamped, drives status & cycle %
      </p>
      <div className="space-y-1.5">
        {defs.map((d, i) => {
          const entry = entries.find((e) => e.key === d.key && e.completedAt)
          return (
            <div
              key={d.key}
              className={`flex items-center gap-3 rounded-btn border px-4 py-2.5 ${
                entry ? 'border-primary/30 bg-primary/5' : 'border-line bg-surface'
              }`}
            >
              <span className="w-6 font-mono text-[11px] text-muted">{String(i + 1).padStart(2, '0')}</span>
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full ${
                  entry ? 'bg-primary text-white' : 'border border-line text-transparent'
                }`}
              >
                <Check size={12} />
              </span>
              <span className={`flex-1 text-[13px] ${entry ? 'font-medium text-heading' : 'text-body'}`}>
                {d.label}
                {MILESTONE_TAB_MAP[d.key] && (
                  <span className="ml-1.5 font-mono text-[10px] uppercase text-muted">
                    (marked from {MILESTONE_TAB_LABEL[MILESTONE_TAB_MAP[d.key]]})
                  </span>
                )}
              </span>
              {MILESTONE_TAB_MAP[d.key] ? (
                entry && (
                  <span className="font-mono text-[11px] text-muted">
                    {new Date(entry.completedAt!).toLocaleDateString()} · {entry.completedBy}
                  </span>
                )
              ) : entry ? (
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-[11px] text-muted">
                    {new Date(entry.completedAt!).toLocaleDateString()} · {entry.completedBy}
                  </span>
                  {isAdmin && (
                    <MarkMilestoneButton
                      initialDate={entry.completedAt!.slice(0, 10)}
                      onConfirm={(date) => onEditDate(d.key, date)}
                    />
                  )}
                </div>
              ) : (
                <MarkMilestoneButton onConfirm={(date) => onMark(d.key, date)} />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ── Tab: Agent details ──────────────────────────────────────── */

function AgentDetailsTab({ booking }: { booking: import('../lib/types').Booking }) {
  const {
    updateTransshipmentAgent,
    updateContainerInfoField,
    requestBookingFieldChange,
    updateBookingPodAgent,
    parties,
    fetchParties,
  } = useDataStore()
  const currentUser = useCurrentUser()
  const actor = currentUser?.name ?? 'Ops'

  useEffect(() => {
    if (parties.length === 0) fetchParties()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const origin = parties.find((p) => p.id === booking.originAgentId)
  const dest = parties.find((p) => p.id === booking.destinationAgentId)

  /* Shipper, consignee and notify party print on the BL and on every
     operational document, so they follow the same rule as Product and
     Container info: an Admin edits directly, anyone else raises an approval.
     They were previously read-only here, which meant a wrong consignee could
     only be fixed by rebuilding the booking. */
  const { canEdit, approvalPath } = useBookingEdit() // 1020: Kinetic booking editors save directly, no approval
  const blLocked = useHasIssuedBl(booking.dbId)
  const binding = useFieldBinding(booking, (field, label, value) =>
    canEdit
      ? updateContainerInfoField(
          booking.id,
          field as Parameters<typeof updateContainerInfoField>[1],
          value,
          actor,
        )
      : requestBookingFieldChange(booking.id, field, label, value, actor),
  )
  const save = (field: string, label: string, value: string) =>
    binding.commit(field, label, value)

  /* Not filtered by role: every party in the master currently has an empty
     `roles` array, so filtering on 'Agent' produced an empty dropdown and no
     agent could be chosen at all. Listing everything is less tidy but it
     works today; once roles are populated this can narrow again. */
  const agentOptions = [...parties].sort((a, b) => a.displayName.localeCompare(b.displayName))

  return (
    <div className="space-y-3">
      {approvalPath && (
        <p className="text-xs text-muted">
          Changes here need Admin approval — your edit is raised as a request.
        </p>
      )}
      {canEdit && !binding.canType && (
        <p className="text-xs text-muted">
          Read-only. Press “Edit booking” above to make changes.
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <EditableTextPill
          label="Booking party"
          value={binding.value('bookingPartyName')}
          disabled={!binding.canType}
          onChange={(v) => save('bookingPartyName', 'Booking party', v)}
        />
        <EditableTextPill
          label="Shipper"
          value={binding.value('shipper')}
          disabled={!binding.canType}
          onChange={(v) => save('shipper', 'Shipper', v)}
        />
        <EditableTextPill
          label="Consignee"
          value={binding.value('consignee')}
          disabled={!binding.canType}
          onChange={(v) => save('consignee', 'Consignee', v)}
        />
        <EditableTextPill
          label="Notify party"
          value={binding.value('notifyParty')}
          disabled={!binding.canType}
          onChange={(v) => save('notifyParty', 'Notify party', v)}
        />

        <label className="space-y-1">
          <span className="block font-mono text-[10px] uppercase tracking-wide text-muted">
            Origin agent
          </span>
          <Select
            value={binding.value('originAgentId')}
            disabled={!binding.canType}
            onChange={(e) => save('originAgentId', 'Origin agent', e.target.value)}
          >
            <option value="">— not set —</option>
            {agentOptions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.displayName}
                {p.country ? ' (' + p.country + ')' : ''}
              </option>
            ))}
          </Select>
          <span className="block text-[10px] text-muted">
            {origin ? origin.displayName : 'Printed as Delivery Agent on the BL when set as destination'}
          </span>
        </label>

        <div className="space-y-1">
          <span className="block font-mono text-[10px] uppercase tracking-wide text-muted">
            POD agent
          </span>
          <PodAgentPicker
            value={booking.podAgentId}
            disabled={!binding.canType || blLocked}
            onChange={(id) => updateBookingPodAgent(booking.id, id, 'Ops')}
          />
          <span className="block text-[10px] text-muted">
            Prints in the BL&rsquo;s Overseas Agent box. The BL maker cannot type over it — to
            change it, change it here.
          </span>
          {blLocked && (
            <span className="block text-[10px] text-amber-600">
              A BL is issued, so this is locked. Request an amendment on the Documents tab.
            </span>
          )}
        </div>

        <label className="space-y-1">
          <span className="block font-mono text-[10px] uppercase tracking-wide text-muted">
            Destination agent (legacy)
          </span>
          <Select
            value={binding.value('destinationAgentId')}
            disabled={!binding.canType}
            onChange={(e) => save('destinationAgentId', 'Destination agent', e.target.value)}
          >
            <option value="">— not set —</option>
            {agentOptions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.displayName}
                {p.country ? ' (' + p.country + ')' : ''}
              </option>
            ))}
          </Select>
          <span className="block text-[10px] text-muted">
            {dest ? dest.displayName : 'Prints as Delivery Agent on the BL'}
          </span>
        </label>

        <EditableTextPill
          label="Transshipment agent"
          value={binding.value('transshipmentAgent')}
          disabled={!binding.canType}
          onChange={(v) =>
            binding.editing
              ? save('transshipmentAgent', 'Transshipment agent', v)
              : updateTransshipmentAgent(booking.id, v, actor)
          }
        />
      </div>
    </div>
  )
}

/* ── Tab: Container yard — CRO workflow (doc §3) ─────────────── */

function ContainerYardTab({ booking }: { booking: import('../lib/types').Booking }) {
  const { cros, generateCro, updateCroValidity, croPickup, updateEmptyYardField, updateBookingDepot } =
    useDataStore()
  const cro = cros.find((c) => c.bookingId === booking.id)
  const [containerNo, setContainerNo] = useState('')
  const [croValidUntil, setCroValidUntil] = useState('')
  const [croProblem, setCroProblem] = useState<string | null>(null)

  const croStatusValue = cro
    ? `${cro.status}${cro.validUntil ? ` — valid until ${new Date(cro.validUntil).toLocaleDateString()}` : ''}`
    : 'Not generated'

  return (
    <div className="space-y-5">
      {/* Two depots, not one (spec v2). The booking used to carry a single
          depot plus two free-text yard notes; v2 separates where the empty is
          COLLECTED from where it is RETURNED, because the CRO is issued from
          the first and MNR tracks the return against the second. Both read
          the same Depots master -- it has no type restriction, so any depot
          can serve either role. */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-btn border border-line bg-surface-2/60 px-3 py-2">
          <p className="font-mono text-[10px] uppercase tracking-wide text-muted">
            Empty pickup depot
          </p>
          <p className="mb-1.5 mt-0.5 text-[11px] text-muted">
            Where the empty is collected. The CRO is issued from here and gate-out is logged
            against it.
          </p>
          <DepotPicker
            value={booking.depotId}
            onChange={(id) => updateBookingDepot(booking.id, 'pickup', id, 'Ops')}
          />
        </div>
        <div className="rounded-btn border border-line bg-surface-2/60 px-3 py-2">
          <p className="font-mono text-[10px] uppercase tracking-wide text-muted">
            Empty drop-off depot
          </p>
          <p className="mb-1.5 mt-0.5 text-[11px] text-muted">
            Where the empty is returned. Can be filled later, but must be set before the
            container goes back.
          </p>
          <DepotPicker
            value={booking.returnDepotId}
            onChange={(id) => updateBookingDepot(booking.id, 'dropoff', id, 'Ops')}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <FieldPill label="CRO status" value={croStatusValue} />
      </div>

      {/* The old free-text yard notes. Kept visible because real bookings
          carry values in them, but they are no longer how a depot is chosen. */}
      {(booking.emptyContainerYardOrigin || booking.emptyContainerYardDestination) && (
        <div className="grid grid-cols-2 gap-3">
          <EditableTextPill
            label="Empty container yard origin (free text, legacy)"
            value={booking.emptyContainerYardOrigin ?? ''}
            onChange={(v) => updateEmptyYardField(booking.id, 'emptyContainerYardOrigin', v, 'Ops')}
          />
          <EditableTextPill
            label="Empty container yard destination (free text, legacy)"
            value={booking.emptyContainerYardDestination ?? ''}
            onChange={(v) => updateEmptyYardField(booking.id, 'emptyContainerYardDestination', v, 'Ops')}
          />
        </div>
      )}

      <div className="rounded-card border border-line bg-surface-2/40 p-5">
        <div className="flex items-center gap-2">
          <ContainerIcon size={17} className="text-accent-orange" />
          <h3 className="text-[15px] font-semibold">CRO — Container Release Order (MNR action)</h3>
        </div>
        <p className="mt-1.5 text-xs text-muted">
          Auto-fills from booking: shipper, container type/size, empty yard, free days, validity. MNR enters the
          container number on pickup — which logs a gate-out activity and advances the cycle.
        </p>

        {!cro && !booking.depotId && (
          <p className="mt-3 text-sm text-amber-600">
            Set the empty pickup depot first — a CRO is issued from a depot, and this is the
            blank that used to print on it.
          </p>
        )}

        {!cro && (
          <div className="mt-4 flex flex-wrap items-end gap-2">
            <Button
              size="sm"
              disabled={!booking.depotId}
              className="disabled:opacity-50"
              onClick={async () => {
                const problem = booking.dbId ? await bookingIssueProblem(booking.dbId, 'CRO') : null
                setCroProblem(problem)
                if (!problem) generateCro(booking.id, croValidUntil || undefined)
              }}
            >
              Generate CRO from booking
            </Button>
            {croProblem && <p className="w-full text-xs text-accent-coral">{croProblem}</p>}
            <div className="w-44">
              <p className="mb-1.5 text-xs font-medium text-body">CRO validity date</p>
              <p className="mb-1.5 text-[11px] text-muted">Leave blank → defaults to 3 days from today</p>
              <DateBox
                value={croValidUntil}
                onChange={(e) => setCroValidUntil(e.target.value)}
                className="w-full rounded-input border border-[#E5E7EB] dark:border-line bg-surface px-3.5 py-2.5 text-sm text-heading focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
          </div>
        )}

        {cro && (
          <label className="mt-4 block w-56 rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
            <p className="font-mono text-[10px] uppercase tracking-wide text-muted">CRO validity date</p>
            <DateBox
              defaultValue={cro.validUntil ?? ''}
              key={cro.validUntil ?? 'unset'}
              onBlur={(e) => {
                if (e.target.value && e.target.value !== cro.validUntil) {
                  updateCroValidity(booking.id, e.target.value, 'Ops')
                }
              }}
              className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none"
            />
          </label>
        )}

        {cro?.status === 'Issued' && (
          <div className="mt-4 flex flex-wrap items-end gap-2">
            <div className="w-56">
              <p className="mb-1.5 text-xs font-medium text-body">Container number (on pickup)</p>
              <TextInput
                value={containerNo}
                onChange={(e) => setContainerNo(e.target.value.toUpperCase())}
                placeholder="e.g. KLCU4001234"
              />
            </div>
            <Button
              size="sm"
              disabled={containerNo.length < 8}
              className="disabled:opacity-50"
              onClick={() => croPickup(booking.id, containerNo)}
            >
              Confirm pickup — gate-out
            </Button>
          </div>
        )}

        {cro?.status === 'Container picked up' && (
          <p className="mt-4 flex items-center gap-2 text-sm text-primary">
            <Check size={15} /> Container <span className="font-mono font-semibold">{cro.containerNo}</span> picked
            up — gate-out logged, milestone marked
          </p>
        )}
      </div>
    </div>
  )
}

