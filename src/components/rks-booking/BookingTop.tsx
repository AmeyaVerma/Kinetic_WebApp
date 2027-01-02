import { setPageActions } from '../../lib/pageActions'
import { LiquidBack } from '../ui/Liquid'
import { LifecycleVesselLine } from '../ff/LifecycleVesselLine'
import './top.css'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft } from 'lucide-react'
import type { FfShipment } from '../../lib/types'
import { bookingStatus, containersLabel } from '../../lib/rksBookingStatus'
import { holdLine, isCleared, retiredMark } from '../../lib/holdReasons'
import { alertLine, mainAction, type Glance, type May, type TabName } from '../../lib/bookingGlance'
import { useAccess, useFreightRights } from '../../lib/access'
import { bookingLocked } from '../../lib/bookingLock'
import { AtRiskBadge } from '../list/InlineCells'
import { OnSoaChip } from '../ff/OnSoaChip'
import { FromQuoteChip } from '../ff/FromQuoteChip'
import { KycBadge } from '../kyc/KycBadge'
import { FfKycBanner } from '../kyc/KycBlock'
import { RksFlagBar } from '../ff/RksBookingExtras'
import { useRksEdit } from '../ff/RksBookingTabs'
import { BackLink } from '../ui/BackLink'
import { CopyRef, MoreMenu, STATUS_CHIP } from './BookingHeader'
import type { BookingSteps } from './useBookingSteps'
import { Chip, Skel, todayIst } from './ui'
import { PhaseList } from './PhaseVoyage'
import { currentPhase, phaseRows, voyageFraction } from './phaseRows'
import { markClosedHere, useScenes } from '../../lib/scenes'
import { motionOn } from '../../lib/motionKit'

/**
 * The top of an RKS booking (mockup 5): who, where and which vessel in one line, the ship over its 8 phases, and one main button that is always the next thing to do. About half
 * as tall as the header before it, which Kinetic and Fedrex keep (BookingHeader). Close booking and Send live in More.
 */
export function BookingTop({ shipment: f, steps, glance: g, risk, more, below, notes, extra, noEdit, blWords, may, go, onPhase }: {
  shipment: FfShipment; steps: BookingSteps; glance: Glance | null | undefined; risk: string[] | undefined
  more: { label: string; run: () => void; show?: boolean }[]
  below?: ReactNode; notes?: ReactNode; extra?: ReactNode; noEdit?: boolean
  /** "MBL and HBL received", or what is missing of the two */
  blWords: string
  may: May; go: (tab: TabName, make?: 'freight' | 'local', step?: string) => void
  /** opens the Lifecycle tab at that phase; not given to somebody without the tab */
  onPhase?: (n: number) => void
}) {
  const c = useRksEdit()
  const mayList = useFreightRights().list
  const mayClose = useAccess().can('rb.close.use')
  const [closing, setClosing] = useState(false)
  const own = bookingStatus(f), cancelled = f.workflowStatus === 'Cancelled'
  const st = cancelled || f.onHold || own.label === 'Check route' ? own : steps.engine ? { label: steps.engine.status } : steps.ready ? own : null
  const boxes = containersLabel(f)
  const items = [...more, { label: 'Close booking', run: () => setClosing((v) => !v), show: mayClose && !f.closedAt && !cancelled }].filter((m) => m.show !== false)
  const action = g ? mainAction(g, steps.next ? { code: steps.next.code ?? null, name: steps.nextName, planned: steps.nextPlanned } : null, may, { hold: !!f.onHold, cancelled, locked: bookingLocked(f) }) : null
  const vessel = [f.vesselName, f.voyageNo].filter(Boolean).join(' ')
  const line = [f.customerName, `${f.portOfLoading || f.origin || 'POL not set'} → ${f.destination || 'POD not set'}`, vessel, blWords].filter(Boolean).join(' · ')
  // the hold reason in words, when it says more than the chip already does
  const heldFor = f.onHold && f.holdReason !== retiredMark(f.holdReason) ? holdLine(f.holdReason) : ''
  return (
    <header className="bk-card bkt" data-testid="booking-top">
      <LiquidBack />
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <BackLink to={mayList ? '/freight' : '/home'} className="bkt-back bk-muted inline-flex items-center gap-0.5 text-[13px] hover:underline"><ChevronLeft size={14} aria-hidden="true" />{mayList ? 'Bookings' : 'Home'}</BackLink>
          <CopyRef value={f.ref} className="bkt-title" />
          {f.bookingType ? <Chip kind={f.bookingType === 'Import' ? 'transit' : 'arrived'}>{f.bookingType}</Chip> : <Chip kind="customs">Type not set</Chip>}
          {boxes ? <Chip kind="booked">{boxes}</Chip> : <Chip kind="booked">{f.mode}</Chip>}
          {st ? <span className="m-drop inline-flex"><Chip kind={STATUS_CHIP[st.label] ?? 'booked'}>{st.label}</Chip></span> : <span className="inline-block w-20"><Skel h={22} /></span>}
          {f.dbId && !f.closedAt && !f.lcClosed && <AtRiskBadge reasons={risk} />}
          <OnSoaChip shipmentId={f.dbId ?? null} />
          <FromQuoteChip shipmentId={f.dbId ?? null} />
          <KycBadge partyId={f.bookingPartyId ?? (f.customerId && /^[0-9a-f-]{36}$/i.test(f.customerId) ? f.customerId : null)} name={f.customerName} />
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:ml-0 max-sm:w-full">
          <div ref={setPageActions} className="contents" />{/* Excel and PDF: beside the booking's own buttons, not in a row of their own */}
          {c.editing ? (
            <>
              <button type="button" className="bk-btn" onClick={c.cancel}>Cancel</button>
              <button type="button" className="bk-btn bk-btn-primary" disabled={c.busy} onClick={c.save}>{c.busy ? 'Saving…' : 'Save'}</button>
            </>
          ) : (
            <>
              <MoreMenu items={items} plain />
              {!noEdit && c.canEdit && <button type="button" className="bk-btn" onClick={() => { c.startEdit(); go('shipment') }} data-testid="booking-edit">Edit</button>}
              {action && <button type="button" data-opens="" className="bk-btn bk-btn-primary max-sm:flex-1 max-sm:justify-center" onClick={() => go(action.tab, action.make, action.step)} data-testid="booking-main-action">{action.label}</button>}
            </>
          )}
        </div>
      </div>
      <p className="bk-muted mt-1 text-[13px]" data-testid="booking-line">{line}</p>
      {c.msg && <p className="bk-note mt-2" role="status">{c.msg}</p>}
      {(f.closedAt || cancelled || closing || heldFor) && <div className="mt-2"><RksFlagBar shipment={f} holdButtons={false} closeBar={!!f.closedAt || closing} /></div>}
      {!cancelled && <FfKycBanner ffDbId={f.dbId} className="mt-2" />}
      {below}
      {extra}
      {notes}
      {isCleared(f) ? <p className="bk-note mt-3" data-testid="cleared">This booking is cleared and its number is free. Press More, then Reuse booking, to put a new shipment on it.</p>
        : !f.bookingType && <p className="bk-note bk-note-warn mt-3">Choose Import or Export first (Edit, then Shipment). The steps start after that.</p>}
      {f.bookingType && <Voyage f={f} steps={steps} glance={g} onPhase={onPhase} />}
    </header>
  )
}

/**
 * The ship on the water with the 8 phases under it (Siddharth, 25 Dec: the row of phases with counts back at the top, in place of the seven dots). The ship
 * stands where the phases are, sails in from the origin port when the booking is opened, and docks under a flag when it is closed. Under them one short line,
 * only when something needs somebody.
 */
function Voyage({ f, steps, glance, onPhase }: { f: FfShipment; steps: BookingSteps; glance: Glance | null | undefined; onPhase?: (n: number) => void }) {
  const closedHere = useScenes((s) => !!f.dbId && s.closed === f.dbId)
  const box = useRef<HTMLDivElement>(null)
  // closing is pressed further down (More, or the last step of the Lifecycle): the top is brought into sight, so the ship is seen to dock
  useEffect(() => {
    if (!closedHere) return
    if (motionOn() && box.current && box.current.getBoundingClientRect().top < 0) window.scrollTo({ top: 0, behavior: 'smooth' })
    return () => markClosedHere(null)
  }, [closedHere])
  // the phases wait for the facts too (they come right after the steps), or the red line would push the tabs down a moment later
  if (!steps.ready || glance === undefined) return <div className="mt-3" aria-hidden="true"><Skel h={112} /></div>
  const cancelled = f.workflowStatus === 'Cancelled', shut = !!f.lcClosed || bookingLocked(f)
  const rows = phaseRows(steps, f.bookingType === 'Export' ? 'Export' : 'Import')
  const phased = rows.some((r) => r.total > 0)
  const at = shut ? 1 : phased ? voyageFraction(rows) : steps.total ? steps.done / steps.total : 0
  const late = !cancelled && !f.onHold && !shut && !!steps.nextPlanned && steps.nextPlanned < todayIst()
  const alert = glance ? alertLine(glance, !!f.onHold || cancelled) : ''
  return (
    <div ref={box}>
      <div className="bkt-sea" data-testid="booking-ship"><LifecycleVesselLine key={f.id} bare compact sailIn stepsDone={Math.round(at * 1000)} totalSteps={1000} mode={f.mode === 'Air' ? 'air' : 'sea'}
        status={cancelled ? 'cancelled' : f.onHold ? 'hold' : 'normal'} holdReason={f.holdReason ?? null} cancelledReason={f.cancelledReason} currentStepName={phased ? rows[currentPhase(rows)]?.name ?? null : steps.nextName}
        celebrationsEnabled={closedHere ? undefined : false} /></div>
      {phased ? <PhaseList rows={rows} late={late} state={cancelled ? 'cancelled' : shut ? 'closed' : undefined} onPick={onPhase} />
        : steps.total > 0 && <p className="bk-muted mt-1 text-[13px]">{steps.done} of {steps.total} steps done</p>}
      {alert && <p className="bk-danger mt-2 px-[16px] text-[13px] font-semibold max-sm:px-[8px]" data-testid="booking-alert">{alert}</p>}
    </div>
  )
}
