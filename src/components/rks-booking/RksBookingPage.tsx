import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useDataStore } from '../../store/useDataStore'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { useLifecycleProgress } from '../../lib/lifecycleProgress'
import { deriveVesselStatus } from '../../lib/lifecycleVessel'
import type { FfShipment } from '../../lib/types'
import { ErrorBoundary } from '../ui/ErrorBoundary'
import { SendButton } from '../ui/SendButton'
import { ShipLine } from '../ff/ShipLine'
import { LifecycleTab } from '../ff/LifecycleTab'
import { BookingUnlock } from '../ff/BookingUnlock'
import { LegsPanel } from '../ff/LegsPanel'
import { FfContainersEditor } from '../ff/FfContainersEditor'
import { FfContainerActivities } from '../ff/FfContainerActivities'
import { RksDocumentsTab, useDocCount } from '../ff/RksDocumentsTab'
import { PreviousUse, RksCustoms, RksExceptions, RksHazardous } from '../ff/RksBookingExtras'
import { RksCargoSection, RksCroSection, RksEditProvider, RksShipmentSections } from '../ff/RksBookingTabs'
import { ReleaseStrip } from '../invoicing/InvoicingPanel'
import { RecordComments } from '../work/RecordComments'
import { RecordHistory } from '../admin/RecordHistory'
import { WorkPanel } from '../work/WorkUi'
import { useAtRisk } from '../list/InlineCells'
import { BookingHeader } from './BookingHeader'
import { OverviewCards } from './OverviewCards'
import { InvoicingSlot, RatesSlot, type Prefill } from './slots'
import { useBookingSteps } from './useBookingSteps'
import { Bk, BkCard, Skel, todayIst, useIsAdmin } from './ui'

type TabKey = 'overview' | 'shipment' | 'container' | 'documents' | 'lifecycle' | 'invoicing' | 'rates' | 'comments' | 'history'
const ALL_TABS: { key: TabKey; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'shipment', label: 'Shipment' },
  { key: 'container', label: 'Container info' },
  { key: 'documents', label: 'Documents' },
  { key: 'lifecycle', label: 'Lifecycle' },
  { key: 'invoicing', label: 'Invoicing' },
  { key: 'rates', label: 'Rates' },
  { key: 'comments', label: 'Comments' },
  { key: 'history', label: 'History' },
]
// older links: ?tab=product and ?tab=activities land on the nearest tab
const ALIAS: Record<string, TabKey> = { product: 'shipment', activities: 'container', agents: 'shipment' }

/** 08 Booking overview: the RKS booking page (route /freight/:id). Kinetic keeps FfDetailPage as it is. */
export function RksBookingPage() {
  const { id } = useParams<{ id: string }>()
  const { ffShipments, fetchFfShipments } = useDataStore()
  const [loaded, setLoaded] = useState(false)
  useEffect(() => { void Promise.resolve(fetchFfShipments()).finally(() => setLoaded(true)) }, [fetchFfShipments])
  const shipment = ffShipments.find((f) => f.id === id)
  if (!shipment) {
    return (
      <Bk className="py-6">
        {!loaded ? (
          <div className="space-y-4" aria-busy="true"><Skel h={140} /><Skel h={44} /><Skel h={260} /></div>
        ) : (
          <p className="bk-muted py-16 text-center text-[13px]">Booking not found. <Link to="/freight" className="bk-link">Back to Bookings</Link></p>
        )}
      </Bk>
    )
  }
  return <RksEditProvider shipment={shipment}><BookingBody shipment={shipment} /></RksEditProvider>
}

function BookingBody({ shipment: f }: { shipment: FfShipment }) {
  const access = useAccess()
  const admin = useIsAdmin()
  const me = useCurrentUser()
  const asRole = useAuthStore((s) => s.viewAsRole)
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name) ?? 'RKS Global Logistics'
  const role = String(asRole ?? me?.role)
  const canSeeInvoices = ['admin', 'finance', 'management'].includes(role) || (role === 'staff' && access.can('acc.invoices.view'))
  const canEditBooking = access.can('rb.shipment.use')
  const steps = useBookingSteps(f)
  const docCount = useDocCount(f.dbId, f)
  const atRisk = useAtRisk()
  const land = f.mode === 'Air' || f.mode === 'Road'

  const tabs = useMemo(() => ALL_TABS.filter((t) => {
    if (t.key === 'documents') return access.can('rb.documents.view')
    if (t.key === 'lifecycle') return access.can('rb.lifecycle.view')
    if (t.key === 'invoicing') return canSeeInvoices
    if (t.key === 'rates') return admin // money is Admin only
    if (t.key === 'history') return access.can('rb.history.view')
    return true
  }).map((t) => (t.key === 'documents' && docCount.total ? { ...t, label: `Documents ${docCount.done}/${docCount.total}` } : t)), [access, canSeeInvoices, admin, docCount.done, docCount.total])

  const [params, setParams] = useSearchParams()
  const asked = params.get('tab') ?? 'overview'
  const wanted = (ALIAS[asked] ?? asked) as TabKey
  const tab: TabKey = tabs.some((t) => t.key === wanted) ? wanted : 'overview'
  const setTab = useCallback((k: string) => {
    const next = new URLSearchParams(params)
    if (k === 'overview') next.delete('tab'); else next.set('tab', k)
    setParams(next, { replace: true })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [params, setParams])

  const [prefill, setPrefill] = useState<Prefill | undefined>()
  const onRatesPrefill = useCallback((p: Prefill) => { setPrefill(p); setTab('invoicing') }, [setTab])

  const more = [
    { label: 'Print or save as PDF', run: () => window.print() },
    { label: 'Open documents', run: () => setTab('documents'), show: tabs.some((t) => t.key === 'documents') },
    { label: 'Comments', run: () => setTab('comments') },
    { label: 'History', run: () => setTab('history'), show: tabs.some((t) => t.key === 'history') },
  ]

  return (
    <Bk className="space-y-4 pb-10">
      <BookingHeader
        shipment={f}
        steps={steps}
        risk={f.dbId ? atRisk.get(f.dbId) : undefined}
        more={more}
        onOpenLifecycle={tabs.some((t) => t.key === 'lifecycle') ? () => setTab('lifecycle') : undefined}
        ship={<HeaderShip shipment={f} />}
        extra={<>
          <BookingUnlock shipmentDbId={f.dbId} closed={!!f.lcClosed} />
          {f.dbId && <SendButton kind="Booking" refNo={f.ref} company={companyName} customer={f.customerName} recordTable="ff_shipments" recordId={f.dbId} />}
        </>}
        notes={<>
          <div className="mt-2"><PreviousUse shipment={f} /></div>
          {!canEditBooking && <p className="bk-note mt-2" data-testid="view-only">View only: an Admin has given you View but not Edit on Bookings. Changes you try are refused.</p>}
          {(f.masterRepick?.length ?? 0) > 0 && (
            <p className="bk-note bk-note-warn mt-2" data-testid="master-repick">An Admin declined a new master entry this booking used. Pick again: <span className="font-semibold">{f.masterRepick!.join(', ')}</span>.</p>
          )}
        </>}
      />

      {f.dbId && <LegsPanel shipmentDbId={f.dbId} mode={f.mode} laneNeedsReview={f.laneNeedsReview} />}

      <TabBar tabs={tabs} active={tab} onChange={setTab} />

      <ErrorBoundary where={`Booking tab: ${tab}`} resetKey={`${f.id}:${tab}`}>
        <div role="tabpanel" id={`bk-panel-${tab}`} aria-labelledby={`bk-tab-${tab}`}>
          {tab === 'overview' && (
            <div className="space-y-4">
              <OverviewCards shipment={f} steps={steps} canSeeInvoices={canSeeInvoices} go={setTab} />
              {f.dbId && <WorkPanel shipmentId={f.dbId} />}
            </div>
          )}
          {tab === 'shipment' && (
            <BkCard><div className="space-y-6"><RksShipmentSections /><RksCargoSection /><RksHazardous shipment={f} /><RksCustoms shipment={f} /><RksExceptions shipment={f} /></div></BkCard>
          )}
          {tab === 'container' && (
            <BkCard>
              {land ? <p className="bk-muted text-[13px]">{f.mode} bookings have no containers.</p> : <div className="space-y-6"><RksCroSection /><FfContainersEditor shipment={f} /><FfContainerActivities shipment={f} /></div>}
            </BkCard>
          )}
          {tab === 'documents' && (
            <div className="space-y-4">
              {f.dbId && canSeeInvoices && <ReleaseStrip ff={{ id: f.dbId }} />}
              <BkCard><RksDocumentsTab shipment={f} onChanged={docCount.reload} /></BkCard>
            </div>
          )}
          {tab === 'lifecycle' && <BkCard><LifecycleTab shipment={f} /></BkCard>}
          {tab === 'invoicing' && <InvoicingSlot shipment={f} admin={admin} prefill={prefill} onPrefill={setPrefill} />}
          {tab === 'rates' && <BkCard><RatesSlot shipment={f} admin={admin} canEdit={access.can('rb.rates.use')} onPrefill={canSeeInvoices ? onRatesPrefill : undefined} /></BkCard>}
          {tab === 'comments' && f.dbId && <BkCard><RecordComments table="ff_shipments" recordId={f.dbId} /></BkCard>}
          {tab === 'history' && f.dbId && <BkCard><RecordHistory table="ff_shipments" recordId={f.dbId} /></BkCard>}
        </div>
      </ErrorBoundary>
    </Bk>
  )
}

function TabBar({ tabs, active, onChange }: { tabs: { key: string; label: string }[]; active: string; onChange: (k: string) => void }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({})
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!d) return
    e.preventDefault()
    const next = tabs[(i + d + tabs.length) % tabs.length]
    onChange(next.key)
    refs.current[next.key]?.focus()
  }
  return (
    <div role="tablist" aria-label="Booking sections" className="bk-tabs">
      {tabs.map((t, i) => (
        <button
          key={t.key}
          ref={(el) => { refs.current[t.key] = el }}
          id={`bk-tab-${t.key}`}
          role="tab"
          type="button"
          aria-selected={t.key === active}
          aria-controls={`bk-panel-${t.key}`}
          tabIndex={t.key === active ? 0 : -1}
          className={`bk-tab ${t.key === active ? 'bk-tab-on' : ''}`}
          onClick={() => onChange(t.key)}
          onKeyDown={(e) => onKey(e, i)}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

/** The header ship line (Ameya's animation, unchanged): reads the same lifecycle count as the Lifecycle tab and glides when it changes. */
function HeaderShip({ shipment }: { shipment: FfShipment }) {
  const p = useLifecycleProgress(shipment.dbId, shipment.bookingType)
  const { status } = deriveVesselStatus(shipment)
  if (!p.ready) return <div className="h-[84px]" aria-hidden="true" />
  const today = todayIst()
  const eta = shipment.podEta ? shipment.podEta.slice(0, 10) : null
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
