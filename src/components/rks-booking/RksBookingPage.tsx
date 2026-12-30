import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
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
import { PreviousUse, useHoldBooking, useClearBooking, useReuseBooking } from '../ff/RksBookingExtras'
import { RksEditProvider, useRksEdit } from '../ff/RksBookingTabs'
import { ShipmentView } from './ShipmentView'
import { CommentsView } from './CommentsView'
import { HistoryView } from './HistoryView'
import { useAtRisk } from '../list/InlineCells'
import { BookingHeader } from './BookingHeader'
import { BookingTop } from './BookingTop'
import { BookingNotFound } from './BookingNotFound'
import { ReadFailed } from '../ui/ReadFailed'
import { BlTermsWarning } from './BlTermsWarning'
import { OverviewGlance } from './OverviewGlance'
import { useSailingDates } from './SailingDates'
import { fullyPaid, type Glance, type TabName } from '../../lib/bookingGlance'
import { checklistFor, stateOf } from '../../lib/docChecklist'
import { OverviewCards } from './OverviewCards'
import { LifecycleView } from './LifecycleView'
import { InvoicingSlot, RatesSlot, type Prefill } from './slots'
import { useBookingSteps } from './useBookingSteps'
import { AdminOnlyTag, Bk, BkCard, Skel, useIsAdmin } from './ui'
import { MarkTestDialog } from './MarkTestDialog'
import { PhaseVoyage } from './PhaseVoyage'
import { PassToDialog, PassedHere } from './PassTo'
import { useCompanyKind } from '../../lib/company'
import { useFeature } from '../../lib/features'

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

/** 08 Booking overview: the booking page of RKS and of Kinetic freight (route /freight/:id). */
export function RksBookingPage() {
  const { id } = useParams<{ id: string }>()
  const { ffShipments, ffFailed, fetchFfShipments } = useDataStore()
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
        ) : ffFailed ? <ReadFailed what={kinetic ? 'The freight job' : 'The booking'} again={fetchFfShipments} /> : (
          <BookingNotFound id={id ?? ''} kinetic={kinetic} />
        )}
      </Bk>
    )
  }
  return <RksEditProvider shipment={shipment}><BookingBody shipment={shipment} /></RksEditProvider>
}

function BookingBody({ shipment: f }: { shipment: FfShipment }) {
  const access = useAccess()
  const admin = useIsAdmin()
  const kind = useCompanyKind()
  const kinetic = kind === 'kinetic'
  // mockup 5 (F176, F185): the short top with the ship over its 8 phases and the three-card Overview. RKS has it; Kinetic freight with the switch booking_top (SQL 3680).
  // Without the switch the page is the one from before
  const rks = useFeature('booking_top')
  const edit = useRksEdit()
  const sailing = useSailingDates()
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)
  const me = useCurrentUser()
  const asRole = useAuthStore((s) => s.viewAsRole)
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name) ?? 'RKS Global Logistics'
  const role = String(asRole ?? me?.role)
  const rksCo = useCompanyKind() === 'rks'
  const canSeeInvoices = ['admin', 'finance', 'management'].includes(role) || (role === 'staff' && access.can('acc.invoices.view'))
  // F82: the tab has its own right, so operations can see paid or pending on the booking without the Invoicing menu
  // C12: at Kinetic the tab follows Kinetic's own tick and nothing else; an Admin always has it
  const ownTick = useFeature('invoicing_tab_tick') && !rksCo
  const canSeeInvoiceTab = ownTick ? role === 'admin' || access.can('kf.invoicing.view') : canSeeInvoices || (role === 'staff' && access.can('rb.invoicing.view'))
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
  const slim = !admin && access.loaded && (!bookingListOpen('freight', role, access) || !access.can(kinetic ? 'kbookings.ff_new.use' : 'bookings.new.use'))
  // the facts at the top (SQL 3395), read again when the booking, its steps or its invoices change
  const [glance, setGlance] = useState<Glance | null | undefined>(undefined)
  const [params, setParams] = useSearchParams(), certOn = useFeature('freight_certificate')
  const asked = params.get('tab') ?? 'overview'
  useEffect(() => {
    if (!rks || !f.dbId) return
    let live = true
    void Promise.resolve(supabase.rpc('rks_booking_glance', { p_ff: f.dbId })).then(({ data, error }) => { if (live) setGlance(error ? null : (data as Glance | null)) }, () => { if (live) setGlance(null) })
    return () => { live = false }
  }, [rks, f, steps, asked])
  const boxes = glance?.boxes
  const missingDocs = useMemo(() => {
    if (!rks || !f.bookingType) return []
    if (!docCount.files) return null
    const files = docCount.files
    return checklistFor(f, files).filter((c) => c.mandatory && stateOf(c.slot, files) === 'Missing' && !(c.either && stateOf(c.either, files) !== 'Missing')).map((c) => c.label)
  }, [rks, f, docCount.files])
  const tabs = useMemo(() => ALL_TABS.filter((t) => {
    if (slim && (t.key === 'shipment' || t.key === 'comments' || t.key === 'history')) return false
    if (slim && t.key === 'container') return access.can('rb.lifecycle.container_dates.use') || access.can('rb.container.use')
    if (t.key === 'documents') return access.can('rb.documents.view')
    if (t.key === 'lifecycle') return access.can('rb.lifecycle.view')
    if (t.key === 'invoicing') return canSeeInvoiceTab
    if (t.key === 'history') return access.can('rb.history.view')
    return true
  }).map((t) => (rks && t.key === 'container' ? { ...t, label: 'Containers', badge: boxes }
    : rks && t.key === 'documents' ? { ...t, chip: missingDocs?.length ? { text: `${missingDocs.length} missing`, tone: 'amber' as const } : undefined }
    : rks && t.key === 'invoicing' ? { ...t, chip: !glance ? undefined : fullyPaid(glance) ? { text: 'Paid', tone: 'green' as const } : glance.pay === 'Pending' ? { text: 'Not paid', tone: 'amber' as const } : glance.sailed && (glance.freight_missing || glance.local_missing) ? { text: glance.freight_missing && glance.local_missing ? 'Not made' : glance.freight_missing ? 'Freight not made' : 'Local not made', tone: 'amber' as const } : undefined }
    : t.key === 'documents' && docCount.mandTotal ? { ...t, label: `Documents ${docCount.mandDone}/${docCount.mandTotal}` }
    // 15 Dec: "Comments 2" only when there are comments
    : t.key === 'comments' && commentCount ? { ...t, label: `Comments ${commentCount}` } : t)), [slim, access, canSeeInvoiceTab, docCount.mandDone, docCount.mandTotal, commentCount, rks, boxes, missingDocs, glance])

  const wanted = (ALIAS[asked] ?? asked) as TabKey
  const tab: TabKey = tabs.some((t) => t.key === wanted) ? wanted : 'overview'
  const goTab = useTabStep() // Back leaves the tab first, then the booking (24 Dec)
  const tabRow = useRef<HTMLDivElement>(null)
  const setTab = useCallback((k: string, make?: 'freight' | 'local') => {
    const next = new URLSearchParams(params)
    if (k === 'overview') next.delete('tab'); else next.set('tab', k)
    next.delete('invoice')
    if (make) { next.set('new', 'sales'); next.set('bill', make) } // as on Kinetic NVOCC: Make freight invoice opens the new invoice itself, of that type
    goTab(next)
    // F176: at RKS the tab row comes to the top of the screen, so the content of the tab that was tapped is in sight; nothing moves when it is there already
    if (rks) { const el = tabRow.current, y = el ? el.getBoundingClientRect().top + window.scrollY : 0; if (window.scrollY > y - 8 || window.innerWidth < 768) window.scrollTo({ top: Math.max(0, y - 4), behavior: 'smooth' }) } else window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [params, goTab, rks])

  const [prefill, setPrefill] = useState<Prefill | undefined>()
  const onRatesPrefill = useCallback((p: Prefill) => { setPrefill(p); setTab('invoicing') }, [setTab])

  const [markTest, setMarkTest] = useState(false)
  // audit F190: pass a job on this booking to a colleague (RKS; whoever sees the Lifecycle)
  const passOn = useFeature('pass_to')
  const [passing, setPassing] = useState(false)
  const [openStep, setOpenStep] = useState<string | null>(null), stepOpened = useCallback(() => setOpenStep(null), []) // "Release the DO" at the top: that step itself
  const [openPhase, setOpenPhase] = useState<number | null>(null) // a phase pressed at the top
  const phaseOpened = useCallback(() => setOpenPhase(null), [])
  // the rates form under the three cards: closed until Edit is pressed, open for a link that asks for it (?tab=rates)
  const [ratesOpen, setRatesOpen] = useState(asked === 'rates')
  const ratesBox = useRef<HTMLDivElement>(null)
  const openRates = () => { setRatesOpen(true); setTimeout(() => ratesBox.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60) }
  const [sending, setSending] = useState(false)
  const may = useMemo(() => new Set(tabs.filter((t) => (t.key === 'container' ? access.can('rb.lifecycle.container_dates.use') || access.can('rb.container.use')
    : t.key === 'documents' ? access.can('rb.documents.upload.use') : t.key === 'lifecycle' ? access.can('rb.lifecycle.use')
    : t.key === 'invoicing' ? access.can('acc.invoice.create.use') : t.key === 'shipment')).map((t) => t.key as TabName)), [tabs, access])
  const sea = f.mode !== 'Air' && f.mode !== 'Road'
  const datesOn = useFeature('sailing_dates')
  const mayDates = datesOn && !slim && sea && edit.canEdit && !edit.editing
  const changeDates = async () => {
    const day = (x: unknown) => String(x ?? '').slice(0, 10)
    let now = { polEta: day(f.polEta), polEtd: day(f.polEtd), podEta: day(f.podEta) }
    if (f.voyageId) {
      const { data } = await supabase.from('vessel_voyages').select('pol_eta, pol_etd, pod_eta').eq('id', f.voyageId).maybeSingle()
      const v = data as { pol_eta: string | null; pol_etd: string | null; pod_eta: string | null } | null
      if (v) now = { polEta: day(v.pol_eta), polEtd: day(v.pol_etd), podEta: day(v.pod_eta) }
    }
    const moved = await sailing.askSailing({ voyageId: f.voyageId ?? null, voyageName: [f.vesselName, f.voyageNo].filter(Boolean).join(' '), ff: f.dbId ? { id: f.dbId, ref: f.ref } : null, now })
    if (moved !== null) await fetchFfShipments()
  }
  const have = (slot: 'MBL' | 'HBL') => !!docCount.files && stateOf(slot, docCount.files) !== 'Missing'
  const blWords = !rks || !docCount.files || !f.bookingType ? '' : have('MBL') && have('HBL') ? 'MBL and HBL received' : have('MBL') ? 'MBL received, HBL not yet' : have('HBL') ? 'HBL received, MBL not yet' : ''
  const reuse = useReuseBooking(f)
  const clear = useClearBooking(f, reuse.show && rksCo)
  const hold = useHoldBooking(f)
  // Siddharth 86/87: Documents, Comments and History are tabs already, so More keeps only what has no other place.
  const mayCert = certOn && f.bookingType === 'Import' && f.workflowStatus !== 'Cancelled' && !!f.dbId && access.can('rb.documents.view') && (access.can('rb.documents.generate.use') || access.can('rb.documents.freight_cert.use'))
  const makeCert = () => { const next = new URLSearchParams(params); next.set('tab', 'documents'); next.set('make', 'freight_cert'); setParams(next) }
  const more = [
    { label: 'Pass to a colleague', run: () => setPassing(true), show: passOn && !!f.dbId && (admin || !rksCo || access.can('rb.lifecycle.view')) },
    { label: 'Change sailing dates', run: () => void changeDates(), show: mayDates },
    { label: 'Send', run: () => setSending(true), show: rks && !!f.dbId },
    // siddharth, 30 Dec: made on Documents; this opens it there
    { label: 'Freight certificate', run: makeCert, show: mayCert },
    { label: 'Print or save as PDF', run: () => window.print() },
    { label: 'Copy booking no.', run: () => void navigator.clipboard?.writeText(f.ref) },
    // final decisions 14 Dec: Reuse booking moved from the header into More
    // 17 Dec (Ameya): Hold booking back in More, with Resume once it is on hold, so a parked booking can be picked up or reused later
    { label: 'Hold booking', run: hold.startHold, show: hold.hold },
    { label: 'Resume booking', run: hold.startResume, show: hold.resume },
    { label: 'Reuse booking', run: reuse.start, show: reuse.show },
    { label: 'Clear booking for reuse', run: clear.start, show: clear.show },
    { label: 'Copy link to this booking', run: () => void navigator.clipboard?.writeText(`${window.location.origin}/freight/${f.dbId ?? f.id}`) },
    // Bug list 13 Dec #4: a booking is never deleted; an Admin marks a test booking as TEST data instead (SQL 0943)
    { label: f.isTest ? 'Remove the test mark' : 'Mark as test booking', run: () => setMarkTest(true), show: admin && !!f.dbId },
  ]

  const notes = (
    <>
      {passOn && f.dbId && <PassedHere ffId={f.dbId} />}
      <div className="mt-2"><PreviousUse shipment={f} /></div>
      {access.loaded && !canEditBooking && !(rks && slim) && <p className="bk-note mt-2" data-testid="view-only">View only: an Admin has given you View but not Edit on Bookings. Changes you try are refused.</p>}
      {(f.masterRepick?.length ?? 0) > 0 && (
        <p className="bk-note bk-note-warn mt-2" data-testid="master-repick">An Admin declined a new master entry this booking used. Pick again: <span className="font-semibold">{f.masterRepick!.join(', ')}</span>.</p>
      )}
    </>
  )

  return (
    <Bk className="space-y-4 pb-10">
      {passOn && f.dbId && <PassToDialog ffId={f.dbId} refNo={f.ref} open={passing} onClose={() => setPassing(false)} />}
      <MarkTestDialog shipment={f} open={markTest} onClose={() => setMarkTest(false)} />
      {sailing.node}
      {rks && f.dbId && <SendButton kind="Booking" refNo={f.ref} company={companyName} customer={f.customerName} email={partyContact.email} phone={partyContact.phone} recordTable="ff_shipments" recordId={f.dbId} menu={{ open: sending, onClose: () => setSending(false) }} />}
      {rks ? (
        <BookingTop
          shipment={f} steps={steps} glance={glance} risk={f.dbId ? atRisk.get(f.dbId) : undefined} more={more} noEdit={slim} blWords={blWords} may={may} go={(t, make, step) => { setOpenStep(step ?? null); setTab(t, make) }}
          onPhase={tabs.some((t) => t.key === 'lifecycle') ? (n) => { setOpenPhase(n); setTab('lifecycle') } : undefined}
          below={<>{hold.node}{reuse.node}{clear.node}</>}
          extra={<BookingUnlock shipmentDbId={f.dbId} closed={!!f.lcClosed} />}
          notes={notes}
        />
      ) : <BookingHeader
        shipment={f}
        steps={steps}
        risk={f.dbId ? atRisk.get(f.dbId) : undefined}
        more={more}
        noEdit={slim}
        below={<>{hold.node}{reuse.node}{clear.node}</>}
        onOpenLifecycle={tabs.some((t) => t.key === 'lifecycle') ? () => setTab('lifecycle') : undefined}
        // 21 Dec (Ameya): the ship sails across the 8 phases
        ship={<PhaseVoyage shipment={f} steps={steps} fallback={<HeaderShip shipment={f} />} />}
        extra={<>
          <BookingUnlock shipmentDbId={f.dbId} closed={!!f.lcClosed} />
          {f.dbId && <SendButton kind="Booking" refNo={f.ref} company={companyName} customer={f.customerName} email={partyContact.email} phone={partyContact.phone} recordTable="ff_shipments" recordId={f.dbId} />}
        </>}
        notes={notes}
      />}

      {f.dbId && <LegsPanel shipmentDbId={f.dbId} mode={f.mode} laneNeedsReview={f.laneNeedsReview} />}

      {!edit.editing && <BlTermsWarning shipment={f} canEdit={edit.canEdit} actor={me?.name ?? 'Staff'} className="mb-3" />}

      <div ref={tabRow} className={rks ? 'bkt-tabs' : undefined}>
        <Tabs tabs={tabs} active={tab} onChange={(k) => setTab(k)} />
        {/* the top is out of sight while somebody types further down on a phone */}
        {rks && edit.editing && (
          <div className="flex items-center justify-end gap-2 border-b py-1.5 md:hidden" style={{ borderColor: 'var(--bk-row)' }}>
            <button type="button" className="bk-btn" onClick={edit.cancel}>Cancel</button>
            <button type="button" className="bk-btn bk-btn-primary" disabled={edit.busy} onClick={edit.save}>{edit.busy ? 'Saving…' : 'Save'}</button>
          </div>
        )}
      </div>

      <ErrorBoundary where={`Booking tab: ${tab}`} resetKey={`${f.id}:${tab}`}>
        <div className={rks ? 'max-md:min-h-[85vh]' : undefined} role="tabpanel" aria-label={tabs.find((t) => t.key === tab)?.label}>
          {tab === 'overview' && (
            <div className="space-y-4">
              {rks
                ? <OverviewGlance shipment={f} steps={steps} glance={glance} docs={missingDocs} may={may} go={(t, make, step) => { setOpenStep(step ?? null); setTab(t, make) }} admin={admin} onEditRates={openRates} onMakeCert={mayCert ? makeCert : undefined} onChangeDates={mayDates ? () => void changeDates() : undefined} />
                : <OverviewCards shipment={f} steps={steps} canSeeInvoices={canSeeInvoices} go={setTab} />}
              {/* 19 Dec (Ameya): the Rates section on the overview too, for Admins only. Staff never get it; the database also refuses
                  them the rate lines (rks_money_admin_only) and, from SQL 1630, the approved sell lines. */}
              {admin && (!rks || ratesOpen) && (
                <div ref={ratesBox} className="scroll-mt-16" data-testid={rks ? 'rates-form' : 'overview-rates'}>
                  <BkCard title="Rates" tag={<AdminOnlyTag />} action={rks ? <button type="button" className="bk-link text-[13px] font-semibold" onClick={() => setRatesOpen(false)}>Close</button> : undefined}>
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
            land ? <BkCard><p className="bk-muted text-[13px]">{f.mode} bookings have no containers.</p></BkCard> : <ContainerInfoView shipment={f} noDo={!!glance?.import && !glance.do_in && !glance.do_on && !glance.do_skipped} />
          )}
          {tab === 'documents' && <DocumentsView shipment={f} canSeeInvoices={canSeeInvoices} onChanged={docCount.reload} />}
          {tab === 'lifecycle' && (
            <LifecycleView shipment={f} openPhase={openPhase} onPhaseOpened={phaseOpened} openStep={openStep} onStepOpened={stepOpened} />
          )}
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
