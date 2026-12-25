import { LifecycleVesselLine } from '../ff/LifecycleVesselLine'
import './top.css'
import { useState, type ReactNode } from 'react'
import { Check, ChevronLeft } from 'lucide-react'
import type { FfShipment } from '../../lib/types'
import { bookingStatus, containersLabel } from '../../lib/rksBookingStatus'
import { holdLine, retiredMark } from '../../lib/holdReasons'
import { mainAction, shipAt, stopsOf, type Glance, type May, type TabName } from '../../lib/bookingGlance'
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
import { Chip, Skel } from './ui'

/**
 * The top of an RKS booking (mockup 5): who, where and which vessel in one line, seven stops, and one main button that is always the next thing to do. About half
 * as tall as the header before it, which Kinetic and Fedrex keep (BookingHeader). Close booking and Send live in More.
 */
export function BookingTop({ shipment: f, steps, glance: g, risk, more, below, notes, extra, noEdit, blWords, may, go }: {
  shipment: FfShipment; steps: BookingSteps; glance: Glance | null | undefined; risk: string[] | undefined
  more: { label: string; run: () => void; show?: boolean }[]
  below?: ReactNode; notes?: ReactNode; extra?: ReactNode; noEdit?: boolean
  /** "MBL and HBL received", or what is missing of the two */
  blWords: string
  may: May; go: (tab: TabName) => void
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
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
          {mayList && <BackLink to="/freight" className="bkt-back bk-muted inline-flex items-center gap-0.5 text-[13px] hover:underline"><ChevronLeft size={14} aria-hidden="true" />Bookings</BackLink>}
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
          {c.editing ? (
            <>
              <button type="button" className="bk-btn" onClick={c.cancel}>Cancel</button>
              <button type="button" className="bk-btn bk-btn-primary" disabled={c.busy} onClick={c.save}>{c.busy ? 'Saving…' : 'Save'}</button>
            </>
          ) : (
            <>
              <MoreMenu items={items} plain />
              {!noEdit && c.canEdit && <button type="button" className="bk-btn" onClick={() => { c.startEdit(); go('shipment') }} data-testid="booking-edit">Edit</button>}
              {action && <button type="button" className="bk-btn bk-btn-primary max-sm:flex-1 max-sm:justify-center" onClick={() => go(action.tab)} data-testid="booking-main-action">{action.label}</button>}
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
      {!f.bookingType && <p className="bk-note bk-note-warn mt-3">Choose Import or Export first (Edit, then Shipment). The steps start after that.</p>}
      {f.bookingType && g !== null && <Stops glance={g} quiet={!!f.onHold || cancelled} ship={{ air: f.mode === 'Air', hold: !!f.onHold, cancelled, reason: f.holdReason ?? null }} />}
    </header>
  )
}

/** undefined: still loading (the same height is kept, so nothing jumps). */
export function Stops({ glance, quiet, ship }: { glance: Glance | undefined; quiet?: boolean; ship?: { air: boolean; hold: boolean; cancelled: boolean; reason: string | null } }) {
  if (!glance) return <div className="bkt-stops" aria-hidden="true"><Skel h={ship ? 122 : 64} /></div>
  const list = stopsOf(glance, quiet)
  const said = list.filter((s) => s.state === 'alert' || s.state === 'now')
  return (
    <>
      {/* the ship on the water (Ameya, 21 Dec; Siddharth, 25 Dec: "put it back"): it stands on its way to the next stop, and sails on when a stop is done */}
      {ship && <div className="bkt-sea" data-testid="booking-ship"><LifecycleVesselLine bare compact stepsDone={Math.round(shipAt(list) * 1000)} totalSteps={1000} mode={ship.air ? 'air' : 'sea'}
        status={ship.cancelled ? 'cancelled' : ship.hold ? 'hold' : 'normal'} holdReason={ship.reason} currentStepName={list.filter((x) => x.state === 'done').at(-1)?.label ?? null} /></div>}
      <ol className={`bkt-stops keep-grid ${ship ? 'has-ship' : ''}`} aria-label="Where this shipment is" data-testid="booking-stops">
        {list.map((s) => (
          <li key={s.key} className={`bkt-stop is-${s.state}`} title={[s.label, s.sub].filter(Boolean).join(': ')} aria-current={s.state === 'now' ? 'step' : undefined}>
            <span className="bkt-dot" aria-hidden="true">{s.state === 'done' ? <Check size={13} strokeWidth={3.2} /> : s.state === 'alert' ? '!' : null}</span>
            <span className="sr-only">{s.state === 'done' ? 'Done: ' : s.state === 'alert' ? 'Needs attention: ' : s.state === 'now' ? 'Next: ' : 'Later: '}</span>
            <div className="bkt-name">{s.label}</div>
            <div className="bkt-sub">{s.sub}</div>
          </li>
        ))}
      </ol>
      {/* on a phone seven dates do not fit under seven dots: the stops that matter now are said in a line */}
      {said.length > 0 && <p className="mt-2 text-[13px] md:hidden" data-testid="booking-stops-words">{said.map((s, i) => <span key={s.key} className={s.state === 'alert' ? 'bk-danger font-semibold' : 'bk-text-2'}>{i ? ' · ' : ''}{s.label}{s.sub ? `: ${s.sub}` : ''}</span>)}</p>}
    </>
  )
}
