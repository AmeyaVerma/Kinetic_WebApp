import { setPageActions } from '../../lib/pageActions'
import { LiquidBack } from '../ui/Liquid'
import '../rks-booking/top.css'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Check, ChevronLeft } from 'lucide-react'
import type { Booking } from '../../lib/types'
import { boxLinesOf } from '../nvocc/nvoccRules'
import { bookingTypeLabel } from '../../lib/bookingType'
import { STAGE_SHORT, STAGE_TAB, klAlertLine, klMainAction, klWhatIsLeft, shipAt, stageWords, type KlMake, type KlGlance, type KlMay, type KlTab } from '../../lib/klGlance'
import { markClosedHere, useScenes } from '../../lib/scenes'
import { motionOn } from '../../lib/motionKit'
import { LifecycleVesselLine } from '../ff/LifecycleVesselLine'
import { useBookingEdit } from '../booking/BookingEditContext'
import { CopyRef, MoreMenu } from '../rks-booking/BookingHeader'
import { BkCard, Chip, Skel } from '../rks-booking/ui'
import { KycBadge } from '../kyc/KycBadge'
import { KlKycBanner } from '../kyc/KycBlock'
import { PassToDialog, PassedHere } from '../rks-booking/PassTo'
import { useFeature } from '../../lib/features'
import { useAccess } from '../../lib/access'
import { useDataStore } from '../../store/useDataStore'
import { useSailingDates, voyageNow } from '../rks-booking/SailingDates'
import { toast } from '../ui/Toast'
import { useNvoccHold } from '../booking/HoldControl'
import { retiredMark } from '../../lib/holdReasons'
import { useCloneBooking } from '../booking/CloneBookingButton'
import { BackLink } from '../ui/BackLink'
import { KL_STATUS_CHIP } from './klStatusChip'
import { useNvoccBack } from './useNvoccBack'
import { useCloseAsked } from './klLcVersion'
import { useDatesAsked } from './klBoxesChanged'
import { askedStep } from '../../lib/klBoxes'

/**
 * The top of a Kinetic NVOCC booking (S12, D10), in the shape of the freight one: who, where and which vessel in one line, the ship over the eight stages, and one main
 * button that is always the next thing to do. KlBookingHeader before it stays for when the switch nv_booking_top is off.
 */
export function KlBookingTop({ booking: b, glance: g, status, statusWaiting, onHold, more, may, go, tab, tabs, below, notes }: {
  booking: Booking; glance: KlGlance | null | undefined; status: string | null; statusWaiting: boolean; onHold: boolean
  more: { label: string; run: () => void; show?: boolean }[]
  may: KlMay; go: (tab: KlTab, make?: KlMake, step?: string) => void
  /** the tab that is open: Edit stays on it when it is one that is edited */
  tab: string
  /** the tabs this person has; a stage is a button only when its tab is among them */
  tabs: ReadonlySet<string>
  below?: ReactNode; notes?: ReactNode
}) {
  const edit = useBookingEdit(), back = useNvoccBack()
  const cancelled = !!b.cancelled
  const shown = cancelled ? (b.voided ? 'Voided' : 'Cancelled') : onHold ? 'Hold' : status
  const action = g ? klMainAction(g, may) : null
  // the containers person has no Shipment tab: he edits on Container info, where the CRO is issued and the containers are allocated
  const editOn: KlTab | null = tab === 'container' && tabs.has('container') ? 'container' : tabs.has('shipment') ? 'shipment' : tabs.has('container') ? 'container' : null
  const line = [b.bookingPartyName, `${b.pol || 'POL not set'} → ${b.finalPlaceOfDischarge || b.pod || 'POD not set'}`, [b.vesselName, b.voyageNo].filter((x) => x?.trim()).join(' '), b.hblNo ? `HBL ${b.hblNo}` : '']
    .filter(Boolean).join(' · ')
  const boxes = boxLinesOf({ containerDetails: b.containerDetails, containerQty: Number(b.containerQty || b.numberOfContainers) || null, containerType: b.containerType || b.sizeOfContainer }).map((l) => `${l.count} × ${l.type}`).join(' + ')
  return (
    <header className="bk-card bkt" data-testid="booking-top">
      <LiquidBack />
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <BackLink to={back.to} className="bkt-back bk-muted inline-flex items-center gap-0.5 text-[13px] hover:underline"><ChevronLeft size={14} aria-hidden="true" />{back.label}</BackLink>
          <CopyRef value={b.bookingRef} className="bkt-title" />
          <Chip kind={b.direction === 'Import' ? 'transit' : 'arrived'}>{bookingTypeLabel(b) || b.direction}</Chip>
          {boxes && <Chip kind="booked">{boxes}</Chip>}
          {statusWaiting ? <span className="inline-block w-20"><Skel h={22} /></span> : shown ? <span className="m-drop inline-flex"><Chip kind={KL_STATUS_CHIP[shown] ?? 'booked'}>{shown === 'Hold' ? 'On hold' : shown}</Chip></span> : null}
          {b.hazmatStatus === 'Haz' && <Chip kind="hold">Haz</Chip>}
          <KycBadge partyId={b.bookingPartyId && /^[0-9a-f-]{36}$/i.test(b.bookingPartyId) ? b.bookingPartyId : null} name={b.bookingPartyName} />
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:ml-0 max-sm:w-full">
          <div ref={setPageActions} className="contents" />{/* Excel and PDF: beside the booking's own buttons, not in a row of their own */}
          {edit.editing ? <KlEditButtons /> : (
            <>
              <MoreMenu items={more.filter((m) => m.show !== false)} plain />
              {edit.canEdit && edit.editable && editOn && <button type="button" className="bk-btn" onClick={() => { edit.begin(); go(editOn) }} data-testid="booking-edit">Edit</button>}
              {action && <button type="button" data-opens="" className="bk-btn bk-btn-primary max-sm:flex-1 max-sm:justify-center" onClick={() => { if (action.label === 'Close booking' && b.dbId) useCloseAsked.getState().ask(b.dbId); if (action.tab === 'container' && /^Enter /.test(action.label)) useDatesAsked.getState().ask(askedStep(action.label) ?? askedStep(g?.ask)); go(action.tab, action.make, action.step) }} data-testid="booking-main-action">{action.label}</button>}
            </>
          )}
        </div>
      </div>
      <p className="bk-muted mt-1 text-[13px]" data-testid="booking-line">{line}</p>
      {edit.error && <p className="bk-note bk-note-danger mt-2" role="alert">{edit.error}</p>}
      {below}
      {!cancelled && <KlKycBanner bookingDbId={b.dbId} className="mt-2" />}
      {notes}
      <KlVoyage b={b} g={g} onHold={onHold} tabs={tabs} go={go} />
    </header>
  )
}

/** Save and Cancel while the booking is being edited; also on the row of tabs of a phone, where the top is out of sight. */
export function KlEditButtons() {
  const { editing, dirtyCount, saving, cancel, save } = useBookingEdit()
  if (!editing) return null
  return (
    <>
      <button type="button" className="bk-btn" disabled={saving} onClick={cancel}>Cancel</button>
      <button type="button" className="bk-btn bk-btn-primary" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : dirtyCount === 0 ? 'Done' : `Save ${dirtyCount} change${dirtyCount === 1 ? '' : 's'}`}</button>
    </>
  )
}

/** The ship on the water with the eight stages under it. It stands over the stage the booking has reached (kl_stages); a planned date never moves it. */
/** The ship over the eight stages. Without tabs it is only to look at (Booking at a glance). */
export function KlVoyage({ b, g, onHold, tabs, go }: { b: Pick<Booking, 'dbId' | 'cancelled' | 'cancelReason'>; g: KlGlance | null | undefined; onHold: boolean; tabs?: ReadonlySet<string>; go?: (tab: KlTab) => void }) {
  const closedHere = useScenes((s) => !!b.dbId && s.closed === b.dbId)
  const box = useRef<HTMLDivElement>(null)
  // closing is pressed further down (the last step of the Lifecycle): the top is brought into sight, so the ship is seen to dock
  useEffect(() => {
    if (!closedHere) return
    if (motionOn() && box.current && box.current.getBoundingClientRect().top < 0) window.scrollTo({ top: 0, behavior: 'smooth' })
    return () => markClosedHere(null)
  }, [closedHere])
  if (!b.dbId) return null
  if (g === undefined) return <div className="mt-3" aria-hidden="true"><Skel h={112} /></div>
  if (g === null) return <p className="bk-danger mt-3 text-[13px]">Where this booking is could not be read. Reload the page.</p>
  const alert = klAlertLine(g)
  return (
    <div ref={box}>
      <div className="bkt-sea" data-testid="booking-ship"><LifecycleVesselLine key={b.dbId} bare compact sailIn stepsDone={Math.round(shipAt(g) * 1000)} totalSteps={1000} mode="sea"
        status={g.cancelled ? 'cancelled' : onHold ? 'hold' : 'normal'} cancelledReason={b.cancelReason ?? null} currentStepName={g.closed ? 'Closed' : g.stage}
        celebrationsEnabled={closedHere ? undefined : false} /></div>
      <KlStageRow g={g} onPick={go} tabs={tabs} />
      {alert && <p className="bk-danger mt-2 px-[16px] text-[13px] font-semibold max-sm:px-[8px]" data-testid="booking-alert">{alert}</p>}
    </div>
  )
}

/** The eight stages: a bar, the name, and its date or how many containers have passed it. Pressing one opens the tab where its date is typed. */
export function KlStageRow({ g, onPick, tabs }: { g: KlGlance; onPick?: (tab: KlTab) => void; tabs?: ReadonlySet<string> }) {
  const quiet = g.cancelled || g.closed
  return (
    <ol className="keep-grid mt-2 grid gap-1 px-[16px] max-sm:gap-[2px] max-sm:px-0" style={{ gridTemplateColumns: `repeat(${g.steps.length}, minmax(0, 1fr))` }} aria-label="Where this booking is" data-testid="kl-stages">
      {g.steps.map((x, i) => {
        const now = !quiet && i === g.stage_no, done = !!x.done, part = done ? 1 : x.of ? (x.n ?? 0) / x.of : 0, words = stageWords(x, g.today)
        const tone = g.cancelled ? 'var(--bk-muted, #64748B)' : done ? 'var(--bk-success, #047857)' : 'var(--accent, #0f766e)'
        const said = `${x.name}${now ? ', the booking is here' : ''}: ${words || (done ? 'done' : 'not yet')}${x.blank ? ' entered' : ''}`
        const body = (
          <>
            <span className="block h-[4px] overflow-hidden rounded-full" style={{ background: 'var(--bk-row, #E2E8F0)' }}><span className="bkt-bar block h-full" style={{ transform: `scaleX(${part})`, background: tone }} /></span>
            <span className={`mt-1 block truncate text-[12px] ${now ? 'font-semibold' : ''}`} style={{ color: now || done ? 'var(--bk-text, inherit)' : 'var(--bk-muted, #64748B)' }}>
              <span className="hidden lg:inline">{x.name}</span><span className="lg:hidden">{STAGE_SHORT[i]}</span>
            </span>
            <span className="block text-[12px] tabular-nums leading-4 sm:truncate" style={{ color: x.blank ? 'var(--bk-warning, #92400E)' : 'var(--bk-muted, #64748B)' }}>{words || (done ? <Check size={12} aria-hidden="true" className="inline" /> : '–')}</span>
          </>
        )
        const tab = STAGE_TAB[i]
        return (
          <li key={x.name} className="min-w-0" aria-current={now ? 'step' : undefined}>
            {onPick && tabs?.has(tab) ? <button type="button" className="bkt-phase" title={`${said}. Open it.`} aria-label={said} onClick={() => onPick(tab)}>{body}</button> : <div title={said} className={onPick ? 'pt-1' : undefined}><span className="sr-only">{said}</span><div aria-hidden="true">{body}</div></div>}
          </li>
        )
      })}
    </ol>
  )
}

const TONE = { red: 'hold', amber: 'customs', grey: 'booked' } as const
/** What is left on the booking, the most pressing first. */
export function KlLeftCard({ g, may, go, onHold }: { g: KlGlance | null | undefined; may: KlMay; go: (tab: KlTab, make?: KlMake, step?: string) => void; onHold: boolean }) {
  const [all, setAll] = useState(false)
  const list = g ? klWhatIsLeft(g, may).filter((x) => !onHold || x.key === 'empties') : []
  const say = (t: string) => <p className="bk-muted px-5 pb-2 text-[13px]">{t}</p>
  return (
    <BkCard title="What is left" bodyClass="pb-2">
      <div data-testid="what-is-left">
        {g === undefined ? <div className="space-y-2 px-5 pb-2"><Skel h={38} /><Skel h={38} /></div>
          : g === null ? <p className="bk-danger px-5 pb-2 text-[13px]">What is left could not be read. Reload the page.</p>
          : g.cancelled ? say('Nothing. This booking is cancelled.') : g.closed && !list.length ? say('Nothing. This booking is closed.')
          : onHold && !list.length ? say('This booking is on hold. What is left shows again once it is resumed.')
          : !list.length ? <p className="flex items-center gap-2 px-5 pb-2 text-[13px]"><Check size={15} className="bk-success" aria-hidden="true" />Nothing now. The next stage is not here yet.</p>
          : (all ? list : list.slice(0, 5)).map((x) => (
            <div key={x.key} className="bkt-row">
              <div className="min-w-0 flex-1"><p className="text-[13px] font-bold" style={{ color: 'var(--bk-text)' }}>{x.title}</p><p className="bk-muted text-[12px]">{x.sub}</p></div>
              {x.chip && <Chip kind={TONE[x.chip.tone]}>{x.chip.text}</Chip>}
              {x.go && <button type="button" className="bk-btn bk-btn-sm shrink-0" aria-label={`${x.go.label}: ${x.title}`} onClick={() => { if (x.go!.tab === 'container' && (x.key === 'ask' || x.key === 'empties')) useDatesAsked.getState().ask(x.key === 'ask' ? askedStep(g.ask) : 'empty_return'); go(x.go!.tab, x.go!.make, x.step) }}>{x.go.label}</button>}
            </div>
          ))}
        {list.length > 5 && <button type="button" className="bk-link min-h-10 px-5 text-[13px] font-semibold" onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `${list.length - 5} more`}</button>}
      </div>
    </BkCard>
  )
}

/** The top with everything its menu does: hold and resume, copy, print. */
export function KlBookingTopWired({ booking, onHold, isAdmin, ...p }: Omit<Parameters<typeof KlBookingTop>[0], 'more' | 'below'> & { isAdmin: boolean }) {
  const hold = useNvoccHold({ dbId: booking.dbId, onHold, isAdmin }), reuse = useCloneBooking(booking)
  const live = !booking.cancelled && !booking.demo && !!booking.dbId
  const passOn = useFeature('pass_to') && !!booking.dbId && !booking.demo, [passing, setPassing] = useState(false)
  // C6: the dates of a sailing in one window, for this booking or for all bookings with the vessel. A transhipment booking has one line per vessel.
  const access = useAccess()
  const datesOn = useFeature('sailing_dates') && live && (isAdmin || access.can('kb.shipment.use')), sailing = useSailingDates(), fetchBookings = useDataStore((s) => s.fetchBookings)
  const legs = (booking.vesselLegs ?? []).filter((l) => l.voyageId), sails = legs.length ? legs.map((l) => ({ id: l.voyageId as string | null, name: [l.vesselName, l.voyageNo].filter(Boolean).join(' '), eta: l.etaOrigin, etd: l.etdOrigin, pod: l.etaDestination })) : [{ id: booking.voyageId ?? null, name: [booking.vesselName, booking.voyageNo].filter(Boolean).join(' '), eta: null as string | null, etd: booking.etd as string | null, pod: booking.eta as string | null }]
  const changeDates = async (x: (typeof sails)[number]) => {
    const d = (v: string | null | undefined) => String(v ?? '').slice(0, 10)
    const now = { polEta: d(x.eta), polEtd: d(x.etd), podEta: d(x.pod) }, onVoyage = x.id ? await voyageNow(x.id) : null
    if (x.id && !onVoyage) { toast('The voyage could not be read. Try again.'); return }
    const moved = await sailing.askSailing({ voyageId: x.id, voyageName: x.name, ff: booking.dbId ? { id: booking.dbId, ref: booking.bookingRef } : null, now, onVoyage, noPolEta: !x.id })
    if (moved === null) return
    toast(`Dates changed on ${moved} booking${moved === 1 ? '' : 's'}`)
    await fetchBookings()
  }
  // "Change the ETD" beside the container dates (?do=dates)
  const [params, setParams] = useSearchParams(), askDates = params.get('do') === 'dates'
  useEffect(() => {
    if (!askDates) return
    const next = new URLSearchParams(window.location.search); next.delete('do'); setParams(next, { replace: true })
    if (datesOn) void changeDates(sails[0])
  }, [askDates]) // eslint-disable-line react-hooks/exhaustive-deps
  const certOn = useFeature('nv_freight_certificate') && live && booking.direction === 'Import' // SQL 4062: made on Documents
  const more = [
    ...sails.map((x) => ({ label: sails.length > 1 ? `Change sailing dates, ${x.name || 'vessel'}` : 'Change sailing dates', run: () => void changeDates(x), show: datesOn })),
    { label: 'Freight certificate', run: () => { const next = new URLSearchParams(window.location.search); next.set('tab', 'documents'); next.set('step', 'lc_freight_certificate'); setParams(next) }, show: certOn },
    { label: 'Print or save as PDF', run: () => window.print() },
    { label: 'Copy booking no.', run: () => void navigator.clipboard?.writeText(booking.bookingRef) },
    { label: 'Pass to a colleague', run: () => setPassing(true), show: passOn },
    { label: 'Hold booking', run: hold.startHold, show: live && !onHold },
    { label: hold.canResume ? 'Resume booking' : 'Ask an Admin to resume', run: hold.resume, show: live && onHold },
    { label: 'Copy booking', run: () => void reuse.run(), show: reuse.can && !reuse.busy },
    { label: 'Copy link to this booking', run: () => void navigator.clipboard?.writeText(`${window.location.origin}/nvocc/${booking.dbId ?? booking.id}`) },
  ]
  const below = (onHold || hold.form || hold.message || reuse.busy || reuse.error) ? (
    <div className="mt-2 space-y-2">
      {hold.form}
      {onHold && <p className="bk-note bk-note-warn" data-testid="kl-on-hold">{retiredMark(hold.heldFor) ? <strong>{hold.heldFor}</strong> : <><strong>On hold.</strong> {hold.heldFor ?? ''}</>}</p>}
      {hold.message}
      {reuse.busy && <p className="bk-caption" role="status">Making the new booking…</p>}
      {reuse.error && <p className="bk-note bk-note-danger" role="alert">{reuse.error}</p>}
    </div>
  ) : null
  return (
    <>
      {sailing.node}
      <KlBookingTop booking={booking} onHold={onHold} more={more} below={<>{passOn && <PassedHere bookingId={booking.dbId} />}{below}</>} {...p} />
      {passOn && <PassToDialog bookingId={booking.dbId} refNo={booking.bookingRef} open={passing} onClose={() => setPassing(false)} />}
    </>
  )
}
