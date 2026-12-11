import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Check, ChevronDown, MoreHorizontal } from 'lucide-react'
import type { FfShipment } from '../../lib/types'
import { bookingStatus, containersLabel } from '../../lib/rksBookingStatus'
import { AtRiskBadge } from '../list/InlineCells'
import { RksFlagBar } from '../ff/RksBookingExtras'
import { OnSoaChip } from '../ff/OnSoaChip'
import { FromQuoteChip } from '../ff/FromQuoteChip'
import { MarkNextDone } from '../ff/MarkNextDone'
import { RksEditBar } from '../ff/RksBookingTabs'
import { Chip, RoleTag, Skel, bkDate, type ChipKind } from './ui'
import { STAGES, type BookingSteps } from './useBookingSteps'

const STATUS_CHIP: Record<string, ChipKind> = {
  Cancelled: 'booked', 'On hold': 'hold', Delivered: 'delivered', 'Check route': 'hold', Booked: 'booked',
  Arrived: 'arrived', 'In transit': 'transit', 'Docs pending': 'customs', 'In progress': 'transit',
}

/**
 * 08 header: number, import/export, mode, status, at-risk flag, next action, More and Hold, then the stage strip
 * Booked · Sailed · On water · Arrived · Delivered. The lifecycle ship below it is Ameya's and is kept as it is.
 */
export function BookingHeader({ shipment: f, steps, risk, more, ship, extra, notes, onOpenLifecycle }: {
  shipment: FfShipment
  extra?: ReactNode
  notes?: ReactNode
  steps: BookingSteps
  risk: string[] | undefined
  more: { label: string; run: () => void; show?: boolean }[]
  ship: ReactNode
  onOpenLifecycle?: () => void
}) {
  const st = bookingStatus(f)
  const cancelled = f.workflowStatus === 'Cancelled'
  return (
    <header className="bk-card">
      <div className="px-5 pt-4">
        <nav className="bk-caption mb-2" aria-label="Breadcrumb">
          <Link to="/freight" className="bk-link">Bookings</Link> <span aria-hidden="true">/</span> <span className="bk-text-2">{f.ref}</span>
        </nav>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="bk-title bk-mono">{f.ref}</h1>
              {f.bookingType ? <Chip kind={f.bookingType === 'Import' ? 'transit' : 'arrived'}>{f.bookingType}</Chip> : <Chip kind="customs">Type not set</Chip>}
              <Chip kind="outline">{f.mode}</Chip>
              <Chip kind={STATUS_CHIP[st.label] ?? 'booked'}>{st.label}</Chip>
              {f.dbId && <AtRiskBadge reasons={risk} />}
              <OnSoaChip shipmentId={f.dbId ?? null} />
              <FromQuoteChip shipmentId={f.dbId ?? null} />
            </div>
            <p className="bk-text-2 mt-1 text-[13px]">
              {[f.customerName, `${f.portOfLoading || f.origin || 'POL not set'} to ${f.destination || 'POD not set'}`, containersLabel(f)].filter(Boolean).join(' · ')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {extra}
            <MarkNextDone shipment={f} />
            <RksEditBar shipment={f} />
            <MoreMenu items={more.filter((m) => m.show !== false)} />
          </div>
        </div>
        <div className="mt-2"><RksFlagBar shipment={f} /></div>
        {notes}
        {!cancelled && <NextActionLine steps={steps} onOpen={onOpenLifecycle} type={f.bookingType ?? null} />}
      </div>
      <div className="mt-3 border-t px-5 py-3" style={{ borderColor: 'var(--bk-row)' }}>
        <StageStrip stage={steps.ready ? steps.stage : -1} />
      </div>
      <div className="border-t px-5 py-3" style={{ borderColor: 'var(--bk-row)' }}>{ship}</div>
    </header>
  )
}

function NextActionLine({ steps, onOpen, type }: { steps: BookingSteps; onOpen?: () => void; type: string | null }) {
  if (!type) return <p className="bk-note bk-note-warn mt-3">Next action: choose Import or Export (Edit, Shipment) to start the lifecycle.</p>
  if (!steps.ready) return <div className="mt-3"><Skel h={34} /></div>
  if (!steps.next) return <p className="bk-note bk-note-ok mt-3 flex items-center gap-2"><Check size={14} /> Every lifecycle step is done{steps.lastOn ? ` (last on ${bkDate(steps.lastOn)})` : ''}.</p>
  return (
    <div role="status" aria-label="Next action" className="bk-note mt-3 flex flex-wrap items-center gap-2">
      <ArrowRight size={14} className="bk-accent" aria-hidden="true" />
      <span className="font-semibold" style={{ color: 'var(--bk-text)' }}>Next action: {steps.nextName}</span>
      {steps.nextRole && <RoleTag role={steps.nextRole} />}
      <span className="bk-caption">Step {steps.done + 1} of {steps.total}</span>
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

function MoreMenu({ items }: { items: { label: string; run: () => void }[] }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  if (items.length === 0) return null
  return (
    <div className="relative" ref={ref}>
      <button type="button" className="bk-btn bk-btn-sm" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <MoreHorizontal size={14} aria-hidden="true" /> More <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" className="bk-menu">
          {items.map((m) => (
            <button key={m.label} role="menuitem" type="button" className="bk-menu-item" onClick={() => { setOpen(false); m.run() }}>{m.label}</button>
          ))}
        </div>
      )}
    </div>
  )
}
