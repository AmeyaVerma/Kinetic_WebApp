import { useRef, type ReactNode } from 'react'
import { useStageFlow } from '../ui/useTouches'
import type { FfShipment } from '../../lib/types'
import { LifecycleVesselLine } from '../ff/LifecycleVesselLine'
import { deriveVesselStatus } from '../../lib/lifecycleVessel'
import { BILLING, currentPhase, phaseRows, voyageFraction, type PhaseRow } from './phaseRows'
import type { BookingSteps } from './useBookingSteps'
import { todayIst } from './ui'

/** The row of 8 phases: a fill bar, the name and its count. With `onPick` each phase is a button (RKS: it opens the Lifecycle tab at that phase). A cancelled or closed booking has no phase it is in. */
export function PhaseList({ rows, late = false, state, onPick }: { rows: PhaseRow[]; late?: boolean; state?: 'cancelled' | 'closed'; onPick?: (n: number) => void }) {
  const curIdx = state ? -1 : currentPhase(rows)
  const list = useRef<HTMLOListElement>(null)
  useStageFlow(list, curIdx < 0 ? null : curIdx, window.location.pathname)
  return (
    <ol ref={list} className="keep-grid mt-2 grid gap-1 px-[16px] max-sm:gap-[2px] max-sm:px-[8px]" style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }} aria-label="Lifecycle phases" data-testid="booking-phases">
      {rows.map((r, i) => {
        const done = r.total > 0 && r.done >= r.total
        const cur = i === curIdx
        const pct = r.total ? r.done / r.total : 0
        const tone = state === 'cancelled' ? 'var(--bk-muted, #64748B)' : cur && late ? 'var(--bk-danger, #A71717)' : done ? 'var(--bk-success, #047857)' : cur ? 'var(--accent, #083FB4)' : 'var(--bk-muted, #64748B)'
        const said = `${r.name}: ${r.done} of ${r.total} steps${r.n === BILLING ? ' (runs alongside)' : ''}`
        const body = (
          <>
            <span data-stage="" className="block h-[4px] overflow-hidden rounded-full" style={{ background: 'var(--bk-row, #E2E8F0)' }}>
              <span className="bkt-bar block h-full" style={{ transform: `scaleX(${pct})`, background: tone }} />
            </span>
            <span className={`mt-1 block truncate text-[11px] sm:text-[12px] ${cur ? 'font-semibold' : ''}`} style={{ color: cur || done ? 'var(--bk-text, inherit)' : 'var(--bk-muted, #64748B)' }}>
              <span className="hidden lg:inline">{r.name}</span><span className="lg:hidden">{r.short}</span>
            </span>
            <span className="block text-[11px] tabular-nums sm:text-[12px]" style={{ color: tone }}>{r.total ? `${r.done}/${r.total}` : '–'}</span>
          </>
        )
        return (
          <li key={r.n} className="min-w-0" aria-current={cur ? 'step' : undefined}>
            {onPick ? <button type="button" className="bkt-phase" title={`${said}. Open it.`} aria-label={said} onClick={() => onPick(r.n)}>{body}</button> : <div title={said}>{body}</div>}
          </li>
        )
      })}
    </ol>
  )
}

/**
 * RKS booking page (Ameya, 21 Dec: "add the boat thing animation we had instead of the line and dots ... i need the vessel on the water
 * in the bookings page to show the lifecycle"): the lifecycle ship sails across the booking's 8 phases. Under the water, each phase has
 * its own name, a fill bar and its count, so the old 5-stop strip and the separate step count are no longer needed.
 * Bookings whose steps carry no phase (Kinetic's lists) get the ship alone, as before.
 */
export function PhaseVoyage({ shipment: f, steps, fallback }: { shipment: FfShipment; steps: BookingSteps; fallback: ReactNode }) {
  const type = f.bookingType === 'Export' ? 'Export' : f.bookingType === 'Import' ? 'Import' : null
  if (!type || !steps.ready) return <>{fallback}</>
  const rows = phaseRows(steps, type)
  if (!rows.some((r) => r.total > 0)) return <>{fallback}</>
  const frac = f.lcClosed ? 1 : voyageFraction(rows)
  const scale = 1000
  const late = !!steps.nextPlanned && steps.nextPlanned < todayIst()
  const curIdx = currentPhase(rows)
  const { status, overdueDays } = deriveVesselStatus({
    workflowStatus: f.workflowStatus, onHold: f.onHold,
    lcClosed: f.lcClosed || frac >= 1,
    lcLastDate: steps.lastOn ?? f.lcLastDate, createdAt: f.createdAt,
  })
  return (
    <div data-testid="phase-voyage">
      <LifecycleVesselLine
        stepsDone={Math.round(frac * scale)} totalSteps={scale}
        mode={f.mode === 'Air' ? 'air' : 'sea'} status={status}
        originLabel={f.portOfLoading || f.origin} destinationLabel={f.destination}
        currentStepName={curIdx >= 0 ? `${rows[curIdx].name}, ${rows[curIdx].done} of ${rows[curIdx].total} steps` : 'Every phase done'}
        nextStepName={steps.nextName} lastDate={steps.lastOn}
        holdReason={f.holdReason} cancelledReason={f.cancelledReason} overdueDays={overdueDays} nameLateStep hideNextAction
        countText={curIdx >= 0 ? `Phase ${curIdx + 1} of ${rows.length}` : `${steps.done} of ${steps.total} steps done`}
        pctOverride={steps.total ? Math.round((steps.done / steps.total) * 100) : 0}
      />
      <PhaseList rows={rows} late={late} />
    </div>
  )
}
