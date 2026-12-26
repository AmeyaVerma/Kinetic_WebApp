import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useCompanyKind } from '../../lib/company'
import { useFreightRights } from '../../lib/access'
import { useDismiss } from '../../lib/useDismiss'
import { ArrowRight, Check, ChevronDown, MoreHorizontal } from 'lucide-react'
import type { FfShipment } from '../../lib/types'
import { bookingStatus, containersLabel } from '../../lib/rksBookingStatus'
import { AtRiskBadge } from '../list/InlineCells'
import { RksFlagBar } from '../ff/RksBookingExtras'
import { OnSoaChip } from '../ff/OnSoaChip'
import { KycBadge } from '../kyc/KycBadge'
import { FfKycBanner } from '../kyc/KycBlock'
import { FromQuoteChip } from '../ff/FromQuoteChip'
import { RksEditBar } from '../ff/RksBookingTabs'
import { Chip, Skel, bkDate, todayIst, type ChipKind } from './ui'
import { lateText, stepCount } from '../../lib/stepProgress'
import { STAGES, type BookingSteps } from './useBookingSteps'
import { MTick } from '../ui/motionKit'
import { BackLink } from '../../components/ui/BackLink'

export const STATUS_CHIP: Record<string, ChipKind> = {
  Cancelled: 'booked', 'On hold': 'hold', 'Cancelled by customer': 'hold', 'Number free to reuse': 'hold', Delivered: 'delivered', 'Check route': 'hold', Booked: 'booked',
  Arrived: 'arrived', 'In transit': 'transit', 'Docs pending': 'customs', 'In progress': 'transit',
  // M6 40/53/152: the status words of the database stage (0800)
  'On board': 'transit', 'On the water': 'transit', Sailed: 'transit', Closed: 'delivered',
}

/**
 * 08 header: number, import/export, mode, status, at-risk flag, next action, More and Hold, then the stage strip
 * Booked · Sailed · On board · Arrived · Delivered. Below it, the one ship animation (12 Dec, Siddharth 10: the big lifecycle ship with cranes).
 */
export function BookingHeader({ shipment: f, steps, risk, more, ship, extra, notes, below, onOpenLifecycle, noEdit = false }: {
  shipment: FfShipment
  /** The short page has no booking fields to change, so Edit would open nothing. */
  noEdit?: boolean
  extra?: ReactNode
  notes?: ReactNode
  /** Shown under the hold and close row (the Hold reason box, the Reuse booking wizard and their messages). */
  below?: ReactNode
  steps: BookingSteps
  risk: string[] | undefined
  more: { label: string; run: () => void; show?: boolean }[]
  ship: ReactNode
  onOpenLifecycle?: () => void
}) {
  // M6 40/53/152: the database stage's status word once 0800 is applied (the same word as the list, Tracker and DSR);
  // "Check route" still shows first because it is a data problem to fix. Before 0800, the old client rule.
  // Bug list 13 Dec #5/#31: Cancelled and On hold always win (the database stage word knows nothing of a hold), and until the
  // lifecycle has loaded the chip waits instead of showing the client word first and then flipping to the database word.
  const own = bookingStatus(f)
  const cancelled = f.workflowStatus === 'Cancelled'
  const fixed = cancelled || f.onHold || own.label === 'Check route'
  const st = fixed ? own : steps.engine ? { label: steps.engine.status } : steps.ready ? own : null
  const mayList = useFreightRights().list
  const kind = useCompanyKind()
  const kinetic = kind === 'kinetic'
  const polShown = usePortName(f.portOfLoading || f.origin || '', kinetic)
  const podShown = usePortName(f.destination || '', kinetic)
  return (
    <header className="bk-card">
      <div className="px-5 pt-4">
        <nav className="bk-caption mb-2" aria-label="Breadcrumb">
          {mayList ? <BackLink to="/freight" className="bk-link">Bookings</BackLink> : <span>Bookings</span>} <span aria-hidden="true">/</span> <span className="bk-text-2">{f.ref}</span>
        </nav>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {kind !== 'fedrex' ? <CopyRef value={f.ref} /> : <h1 className="bk-title bk-mono">{f.ref}</h1>}
              {f.bookingType ? <Chip kind={f.bookingType === 'Import' ? 'transit' : 'arrived'}>{f.bookingType}</Chip> : <Chip kind="customs">Type not set</Chip>}
              <Chip kind="outline">{f.mode}</Chip>
              {/* RKS motion 37: the status chip drops in when it first shows. C5 (21 Dec): when the status changes it pops once instead
                  (the span is no longer keyed by the status, so the chip stays and its own pop, Chip motion 21, runs) */}
              {st ? <span className="m-drop inline-flex"><Chip kind={STATUS_CHIP[st.label] ?? 'booked'}>{st.label}</Chip></span> : <span className="inline-block w-20"><Skel h={22} /></span>}
              {/* final decisions 14 Dec: never At risk on a closed booking */}
              {f.dbId && !f.closedAt && !f.lcClosed && <AtRiskBadge reasons={risk} />}
              <OnSoaChip shipmentId={f.dbId ?? null} />
              <FromQuoteChip shipmentId={f.dbId ?? null} />
              {/* 1500 (change 1): the customer's KYC status, with what is missing */}
              <KycBadge partyId={f.bookingPartyId ?? (f.customerId && /^[0-9a-f-]{36}$/i.test(f.customerId) ? f.customerId : null)} name={f.customerName} />
            </div>
            <p className="bk-text-2 mt-1 text-[13px]">
              {[f.customerName, `${polShown || 'POL not set'} to ${podShown || 'POD not set'}`, containersLabel(f)].filter(Boolean).join(' · ')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {extra}
            {!noEdit && <RksEditBar shipment={f} />}
            <MoreMenu items={more.filter((m) => m.show !== false)} />
          </div>
        </div>
        {/* 17 Dec (Ameya): Hold and Resume live in More (useHoldBooking); the bar keeps the On hold flag and Close */}
        <div className="mt-2"><RksFlagBar shipment={f} holdButtons={false} /></div>
        {/* 1510 (change 5): red banner when the customer's KYC is short while the company's KYC block is on */}
        {!cancelled && <FfKycBanner ffDbId={f.dbId} className="mt-2" />}
        {below}
        {notes}
        {!cancelled && <NextActionLine steps={steps} onOpen={onOpenLifecycle} type={f.bookingType ?? null} />}
      </div>
      {/* 21 Dec (Ameya): RKS shows the lifecycle once, as the ship across the 8 phases below. Kinetic too (Siddharth, 21 Dec: match RKS) */}
      {kind === 'fedrex' && (
        <div className="mt-3 border-t px-5 py-3" style={{ borderColor: 'var(--bk-row)' }}>
          <StageStrip stage={steps.ready ? steps.stage : -1} />
        </div>
      )}
      <div className="border-t px-5 py-3" style={{ borderColor: 'var(--bk-row)' }}>{ship}</div>
    </header>
  )
}

/** Sweep item 13 (Kinetic): a port saved as a UN/LOCODE (TRGEM) shows by its name, so the route never mixes a code with a name. */
function usePortName(value: string, on: boolean): string {
  const code = on && /^[A-Z]{5}$/.test(value.trim()) ? value.trim() : ''
  const [name, setName] = useState<{ code: string; name: string } | null>(null)
  useEffect(() => {
    if (!code) return
    let live = true
    void Promise.resolve(supabase.from('sea_ports').select('name').eq('code', code).limit(1).maybeSingle())
      .then(({ data }) => { const n = (data as { name: string | null } | null)?.name?.trim(); if (live && n) setName({ code, name: n }) }, () => undefined)
    return () => { live = false }
  }, [code])
  return code && name?.code === code ? name.name : value
}

/** RKS motion 37: the next-step bar drops in 80 ms after the status chip (only the delay is set here; the class is RKS only). */
const DROP_2 = { animationDelay: '80ms' }
function NextActionLine({ steps, onOpen, type }: { steps: BookingSteps; onOpen?: () => void; type: string | null }) {
  if (!type) return <p className="bk-note bk-note-warn mt-3">Next action: choose Import or Export (Edit, Shipment) to start the lifecycle.</p>
  if (!steps.ready) return <div className="mt-3"><Skel h={34} /></div>
  // a booking with no lifecycle list yet is not "done" (review 20 Dec: it read "Every step is done" beside "0 of — steps")
  if (!steps.next && steps.total === 0) return null
  if (!steps.next) return <p className="bk-note bk-note-ok m-drop mt-3 flex items-center gap-2" style={DROP_2}><Check size={14} /> Every lifecycle step is done{steps.lastOn ? ` (last on ${bkDate(steps.lastOn)})` : ''}.</p>
  return (
    <div key={steps.nextName ?? ''} role="status" aria-label="Next action" className="bk-note m-drop mt-3 flex flex-wrap items-center gap-2" style={DROP_2}>
      <ArrowRight size={14} className="bk-accent" aria-hidden="true" />
      <span className="font-semibold" style={{ color: 'var(--bk-text)' }}>Next action: {steps.nextName}</span>
      <span className="bk-caption">{stepCount(steps.done, steps.total)}</span>
      {steps.nextPlanned && steps.nextPlanned < todayIst() && <span className="bk-caption bk-warning font-semibold">{lateText(steps.nextName)}: planned for {bkDate(steps.nextPlanned)}</span>}
      {onOpen && <button type="button" className="bk-link ml-auto text-[12px] font-semibold" onClick={onOpen}>Open lifecycle</button>}
    </div>
  )
}

export function StageStrip({ stage }: { stage: number }) {
  return (
    <ol className="bk-stage" aria-label="Stage">
      {STAGES.map((s, i) => {
        const done = stage >= 0 && i < stage
        const now = i === stage
        return (
          <li key={s} className={`bk-stage-step ${done || now ? 'bk-stage-done' : ''} ${now ? 'bk-stage-now' : ''}`} aria-current={now ? 'step' : undefined}>
            <span className="bk-stage-dot">{(done || now) && <Check size={11} aria-hidden="true" />}</span>
            <span>{s}</span>
            {i < STAGES.length - 1 && <span className="bk-stage-bar" aria-hidden="true" />}
          </li>
        )
      })}
    </ol>
  )
}

/** Siddharth 86/87: More holds only what no tab or button already offers, and closes on Esc or a click outside. */
export function MoreMenu({ items, plain }: { items: { label: string; run: () => void }[]; /** without the three dots, at the size of the buttons beside it */ plain?: boolean }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(open, () => setOpen(false), ref)
  // C15: opened with Enter or Space, the focus goes to the first line; the arrows, Home and End move in it, and Tab leaves it. With a mouse nothing changes.
  const byKey = useRef(false), trigger = useRef<HTMLButtonElement>(null)
  const lines = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]') ?? [])]
  useEffect(() => { if (open && byKey.current) ref.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus() }, [open])
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!open) return
    if (e.key === 'Escape') { trigger.current?.focus(); return }
    if (e.key === 'Tab') { setOpen(false); return }
    const all = lines(), at = all.indexOf(document.activeElement as HTMLButtonElement)
    const to = e.key === 'ArrowDown' ? (at + 1) % all.length : e.key === 'ArrowUp' ? (at <= 0 ? all.length : at) - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1
    if (to < 0) return
    e.preventDefault()
    all[to]?.focus()
  }
  if (items.length === 0) return null
  return (
    <div className="relative" ref={ref} onKeyDown={move}>
      <button ref={trigger} type="button" className={`bk-btn ${plain ? '' : 'bk-btn-sm'}`} aria-haspopup="menu" aria-expanded={open} onClick={(e) => { byKey.current = e.detail === 0; setOpen((o) => !o) }}>
        {!plain && <MoreHorizontal size={14} aria-hidden="true" />} More <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" className="bk-menu">
          {items.map((m) => (
            <button key={m.label} role="menuitem" type="button" className="bk-menu-item" onClick={(e) => { if (e.detail === 0) trigger.current?.focus(); setOpen(false); m.run() }}>{m.label}</button>
          ))}
        </div>
      )}
    </div>
  )
}

/** RKS motion 69: the booking number copies when tapped, and a tick with "Copied" shows for 1.5 s. RKS only. */
export function CopyRef({ value, className = 'bk-title bk-mono' }: { value: string; className?: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const copy = () => {
    if (!value || !navigator.clipboard) return
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(true)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1500)
    }, () => {})
  }
  return (
    <>
      <h1 className={className}>
        <button type="button" className="m-copyref" title="Copy booking number" onClick={copy}>{value}</button>
      </h1>
      <span role="status" className="inline-flex items-center">
        {copied && <span className="m-popin inline-flex items-center gap-1 text-[12px] font-medium" style={{ color: 'var(--success, #16a34a)' }}><MTick size={13} />Copied</span>}
      </span>
    </>
  )
}
