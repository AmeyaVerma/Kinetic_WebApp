import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useTabStep } from '../../lib/historyStep'
import { useDataStore } from '../../store/useDataStore'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useAccess, bookingListOpen } from '../../lib/access'
import { useLifecycleProgress } from '../../lib/lifecycleProgress'
import { deriveVesselStatus } from '../../lib/lifecycleVessel'
import type { FfShipment } from '../../lib/types'
import { ErrorBoundary } from '../ui/ErrorBoundary'
import { Tabs } from '../ui/Tabs'
import { SendButton } from '../ui/SendButton'
import { LifecycleVesselLine } from '../ff/LifecycleVesselLine'
import { BookingUnlock } from '../ff/BookingUnlock'
import { LegsPanel } from '../ff/LegsPanel'
import { ContainerInfoView } from './ContainerInfoView'
import { useDocCount } from '../ff/RksDocumentsTab'
import { DocumentsView } from './DocumentsView'
import { PreviousUse, useHoldBooking, useReuseBooking } from '../ff/RksBookingExtras'
import { RksEditProvider } from '../ff/RksBookingTabs'
import { ShipmentView } from './ShipmentView'
import { CommentsView } from './CommentsView'
import { HistoryView } from './HistoryView'
import { useAtRisk } from '../list/InlineCells'
import { BookingHeader } from './BookingHeader'
import { OverviewCards } from './OverviewCards'
import { LifecycleView } from './LifecycleView'
import { InvoicingSlot, RatesSlot, type Prefill } from './slots'
import { useBookingSteps } from './useBookingSteps'
import { AdminOnlyTag, Bk, BkCard, Skel, useIsAdmin } from './ui'
import { MarkTestDialog } from './MarkTestDialog'
import { PhaseVoyage } from './PhaseVoyage'
import { PassToDialog, PassedHere } from './PassTo'
import { useCompanyKind } from '../../lib/company'

type TabKey = 'overview' | 'shipment' | 'container' | 'documents' | 'lifecycle' | 'invoicing' | 'rates' | 'comments' | 'history'
const ALL_TABS: { key: TabKey; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'shipment', label: 'Shipment' },
  { key: 'container', label: 'Container info' },
  { key: 'documents', label: 'Documents' },
  { key: 'lifecycle', label: 'Lifecycle' },
  // 15 Dec: Rates moved into Invoicing; 19 Dec (Ameya): Rates moved to the Overview (Admin only), so ?tab=rates opens the Overview
  { key: 'invoicing', label: 'Invoicing' },
  { key: 'comments', label: 'Comments' },
  { key: 'history', label: 'History' },
]
// older links: ?tab=product and ?tab=activities land on the nearest tab; ?tab=containers (the free-days warning link) opens Container info
const ALIAS: Record<string, TabKey> = { product: 'shipment', activities: 'container', containers: 'container', agents: 'shipment', rates: 'overview' }

/** 08 Booking overview: the RKS booking page (route /freight/:id). Kinetic keeps FfDetailPage as it is. */
export function RksBookingPage() {
  const { id } = useParams<{ id: string }>()
  const { ffShipments, fetchFfShipments } = useDataStore()
  const [loaded, setLoaded] = useState(false)
  useEffect(() => { void Promise.resolve(fetchFfShipments()).finally(() => setLoaded(true)) }, [fetchFfShipments])
  const shipment = ffShipments.find((f) => f.id === id || f.dbId === id)
  // sweep item 35: at Kinetic the freight list is "Freight jobs" (KLF); RKS keeps its own wording
  const kinetic = useCompanyKind() === 'kinetic'
  if (!shipment) {
    return (
      <Bk className="py-6">
        {!loaded ? (
          <div className="space-y-4" aria-busy="true"><Skel h={140} /><Skel h={44} /><Skel h={260} /></div>
        ) : (
          <p className="bk-muted py-16 text-center text-[13px]">{kinetic ? 'Freight job not found.' : 'Booking not found.'} <Link to="/freight" className="bk-link">{kinetic ? 'Back to freight jobs' : 'Back to Bookings'}</Link></p>
        )}
      </Bk>
    )
  }
  return <RksEditProvider shipment={shipment}><BookingBody shipment={shipment} /></RksEditProvider>
}

function BookingBody({ shipment: f }: { shipment: FfShipment }) {
  const access = useAccess()
  const admin = useIsAdmin()
  const kinetic = useCompanyKind() === 'kinetic'
  const me = useCurrentUser()
  const asRole = useAuthStore((s) => s.viewAsRole)
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name) ?? 'RKS Global Logistics'
  const role = String(asRole ?? me?.role)
  const canSeeInvoices = ['admin', 'finance', 'management'].includes(role) || (role === 'staff' && access.can('acc.invoices.view'))
  // F82: the tab has its own right, so operations can see paid or pending on the booking without the Invoicing menu
  const canSeeInvoiceTab = canSeeInvoices || (role === 'staff' && access.can('rb.invoicing.view'))
  const canEditBooking = access.can('rb.shipment.use')
  const steps = useBookingSteps(f)
  const docCount = useDocCount(f.dbId, f)
  const atRisk = useAtRisk()
  const land = f.mode === 'Air' || f.mode === 'Road'
  // Siddharth 84: Send opens with the booking party's email and phone from the party master already filled in
  const [partyContact, setPartyContact] = useState<{ email: string | null; phone: string | null }>({ email: null, phone: null })
  useEffect(() => {
    if (!f.bookingPartyId) { setPartyContact({ email: null, phone: null }); return }
    let live = true
    void Promise.resolve(supabase.from('parties').select('email, phone').eq('id', f.bookingPartyId).maybeSingle()).then(({ data }) => {
      if (!live) return
      const d = data as { email: string | null; phone: string | null } | null
      setPartyContact({ email: d?.email?.trim() || null, phone: d?.phone?.trim() || null })
    }, () => undefined)
    return () => { live = false }
  }, [f.bookingPartyId])

  const [commentCount, setCommentCount] = useState(0)
  useEffect(() => {
    if (!f.dbId) return
    let live = true
    void Promise.resolve(supabase.from('record_comments').select('id', { count: 'exact', head: true }).eq('table_name', 'ff_shipments').eq('record_id', f.dbId))
      .then(({ count }) => { if (live) setCommentCount(count ?? 0) }, () => undefined)
    return () => { live = false }
  }, [f.dbId])
  // Access plan (Siddharth, 22 Dec): staff without the Bookings list (Dhananjay, Sudarshan) get a slim booking: the details (Overview),
  // then only their own tabs. Sudarshan: Lifecycle (invoice steps; SQL 2804) and Invoicing. Dhananjay: Container info (MNR dates and
  // repairs), Documents and Lifecycle. Shipment edits, Comments and History stay with the people who run the booking.
  // F81 (25 Dec): Dhananjay has the Bookings list now, but his booking page stays the slim one: at RKS the full page is for people who make bookings.
  const slim = !admin && access.loaded && (!bookingListOpen('freight', role, access) || (!kinetic && !access.can('bookings.new.use')))
  const tabs = useMemo(() => ALL_TABS.filter((t) => {
    if (slim && (t.key === 'shipment' || t.key === 'comments' || t.key === 'history')) return false
    if (slim && t.key === 'container') return access.can('rb.lifecycle.container_dates.use') || access.can('rb.container.use')
    if (t.key === 'documents') return access.can('rb.documents.view')
    if (t.key === 'lifecycle') return access.can('rb.lifecycle.view')
    if (t.key === 'invoicing') return canSeeInvoiceTab
    if (t.key === 'history') return access.can('rb.history.view')
    return true
  }).map((t) => (t.key === 'documents' && docCount.mandTotal ? { ...t, label: `Documents ${docCount.mandDone}/${docCount.mandTotal}` }
    // 15 Dec: "Comments 2" only when there are comments
    : t.key === 'comments' && commentCount ? { ...t, label: `Comments ${commentCount}` } : t)), [slim, access, canSeeInvoiceTab, docCount.mandDone, docCount.mandTotal, commentCount])

  const [params] = useSearchParams()
  const asked = params.get('tab') ?? 'overview'
  const wanted = (ALIAS[asked] ?? asked) as TabKey
  const tab: TabKey = tabs.some((t) => t.key === wanted) ? wanted : 'overview'
  const goTab = useTabStep() // Back leaves the tab first, then the booking (24 Dec)
  const setTab = useCallback((k: string) => {
    const next = new URLSearchParams(params)
    if (k === 'overview') next.delete('tab'); else next.set('tab', k)
    next.delete('invoice')
    goTab(next)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [params, goTab])

  const [prefill, setPrefill] = useState<Prefill | undefined>()
  const onRatesPrefill = useCallback((p: Prefill) => { setPrefill(p); setTab('invoicing') }, [setTab])

  const [markTest, setMarkTest] = useState(false)
  // audit F190: pass a job on this booking to a colleague (RKS; whoever sees the Lifecycle)
  const rksCo = useCompanyKind() === 'rks'
  const [passing, setPassing] = useState(false)
  const reuse = useReuseBooking(f)
  const hold = useHoldBooking(f)
  // Siddharth 86/87: Documents, Comments and History are tabs already, so More keeps only what has no other place.
  const more = [
    { label: 'Pass to a colleague', run: () => setPassing(true), show: rksCo && !!f.dbId && (admin || access.can('rb.lifecycle.view')) },
    { label: 'Print or save as PDF', run: () => window.print() },
    { label: 'Copy booking no.', run: () => void navigator.clipboard?.writeText(f.ref) },
    // final decisions 14 Dec: Reuse booking moved from the header into More
    // 17 Dec (Ameya): Hold booking back in More, with Resume once it is on hold, so a parked booking can be picked up or reused later
    { label: 'Hold booking', run: hold.startHold, show: hold.hold },
    { label: 'Resume booking', run: hold.startResume, show: hold.resume },
    { label: 'Reuse booking', run: reuse.start, show: reuse.show },
    { label: 'Copy link to this booking', run: () => void navigator.clipboard?.writeText(`${window.location.origin}/freight/${f.dbId ?? f.id}`) },
    // Bug list 13 Dec #4: a booking is never deleted; an Admin marks a test booking as TEST data instead (SQL 0943)
    { label: f.isTest ? 'Remove the test mark' : 'Mark as test booking', run: () => setMarkTest(true), show: admin && !!f.dbId },
  ]

  return (
    <Bk className="space-y-4 pb-10">
      {rksCo && f.dbId && <PassToDialog ffId={f.dbId} refNo={f.ref} open={passing} onClose={() => setPassing(false)} />}
      <MarkTestDialog shipment={f} open={markTest} onClose={() => setMarkTest(false)} />
      <BookingHeader
        shipment={f}
        steps={steps}
        risk={f.dbId ? atRisk.get(f.dbId) : undefined}
        more={more}
        noEdit={slim}
        below={<>{hold.node}{reuse.node}</>}
        onOpenLifecycle={tabs.some((t) => t.key === 'lifecycle') ? () => setTab('lifecycle') : undefined}
        // 21 Dec (Ameya): the ship sails across the 8 phases (RKS); Kinetic's lists have no phases and keep the ship alone
        ship={<PhaseVoyage shipment={f} steps={steps} fallback={<HeaderShip shipment={f} />} />}
        extra={<>
          <BookingUnlock shipmentDbId={f.dbId} closed={!!f.lcClosed} />
          {f.dbId && <SendButton kind="Booking" refNo={f.ref} company={companyName} customer={f.customerName} email={partyContact.email} phone={partyContact.phone} recordTable="ff_shipments" recordId={f.dbId} />}
        </>}
        notes={<>
          {rksCo && f.dbId && <PassedHere ffId={f.dbId} />}
          <div className="mt-2"><PreviousUse shipment={f} /></div>
          {access.loaded && !canEditBooking && <p className="bk-note mt-2" data-testid="view-only">View only: an Admin has given you View but not Edit on Bookings. Changes you try are refused.</p>}
          {(f.masterRepick?.length ?? 0) > 0 && (
            <p className="bk-note bk-note-warn mt-2" data-testid="master-repick">An Admin declined a new master entry this booking used. Pick again: <span className="font-semibold">{f.masterRepick!.join(', ')}</span>.</p>
          )}
        </>}
      />

      {f.dbId && <LegsPanel shipmentDbId={f.dbId} mode={f.mode} laneNeedsReview={f.laneNeedsReview} />}

      <Tabs tabs={tabs} active={tab} onChange={setTab} />

      <ErrorBoundary where={`Booking tab: ${tab}`} resetKey={`${f.id}:${tab}`}>
        <div role="tabpanel" aria-label={tabs.find((t) => t.key === tab)?.label}>
          {tab === 'overview' && (
            <div className="space-y-4">
              <OverviewCards shipment={f} steps={steps} canSeeInvoices={canSeeInvoices} go={setTab} />
              {/* 19 Dec (Ameya): the Rates section on the overview too, for Admins only. Staff never get it; the database also refuses
                  them the rate lines (rks_money_admin_only) and, from SQL 1630, the approved sell lines. */}
              {admin && (
                <div data-testid="overview-rates">
                  <BkCard title="Rates" tag={<AdminOnlyTag />}>
                    <RatesSlot shipment={f} admin={admin} canEdit={access.can('rb.rates.use')} onPrefill={canSeeInvoices ? onRatesPrefill : undefined} />
                  </BkCard>
                </div>
              )}
              {/* final decisions 14 Dec: "Work on this booking" and its Assign to button are removed (everyone owns every booking) */}
            </div>
          )}
          {tab === 'shipment' && (
            <ShipmentView shipment={f} />
          )}
          {tab === 'container' && (
            land ? <BkCard><p className="bk-muted text-[13px]">{f.mode} bookings have no containers.</p></BkCard> : <ContainerInfoView shipment={f} />
          )}
          {tab === 'documents' && <DocumentsView shipment={f} canSeeInvoices={canSeeInvoices} onChanged={docCount.reload} />}
          {tab === 'lifecycle' && <LifecycleView shipment={f} />}
          {tab === 'invoicing' && (
            // 19 Dec (Ameya): Rates left Invoicing; it lives on the Overview (Admin only). Invoicing keeps the money line, invoices and costing.
            <InvoicingSlot shipment={f} admin={admin} prefill={prefill} onPrefill={setPrefill} />
          )}
          {tab === 'comments' && f.dbId && <CommentsView shipment={f} onCount={setCommentCount} />}
          {/* 15 Dec: the separate Activity list is gone; the History table keeps its search and filters */}
          {tab === 'history' && f.dbId && <HistoryView shipment={f} />}
        </div>
      </ErrorBoundary>
    </Bk>
  )
}

/** 12 Dec (Siddharth 10): one ship animation only, at the top of the booking page: the lifecycle ship with the port cranes (Ameya's), in place of the small strip. */
function HeaderShip({ shipment }: { shipment: FfShipment }) {
  const p = useLifecycleProgress(shipment.dbId, shipment.bookingType)
  if (!p.ready) return <div className="h-[84px]" aria-hidden="true" />
  const { status, overdueDays } = deriveVesselStatus({
    workflowStatus: shipment.workflowStatus, onHold: shipment.onHold,
    lcClosed: shipment.lcClosed || (p.total > 0 && p.done >= p.total),
    lcLastDate: p.lastDate ?? shipment.lcLastDate, createdAt: shipment.createdAt,
  })
  return (
    <LifecycleVesselLine
      stepsDone={p.done} totalSteps={p.total} optionalSteps={p.optional}
      mode={shipment.mode === 'Air' ? 'air' : 'sea'} status={status}
      originLabel={shipment.portOfLoading || shipment.origin} destinationLabel={shipment.destination}
      currentStepName={p.lastStep ?? shipment.lcLastStep ?? null} nextStepName={p.nextName ?? shipment.lcNext ?? null}
      lastDate={p.lastDate ?? shipment.lcLastDate ?? null} holdReason={shipment.holdReason} cancelledReason={shipment.cancelledReason} overdueDays={overdueDays} nameLateStep
    />
  )
}
