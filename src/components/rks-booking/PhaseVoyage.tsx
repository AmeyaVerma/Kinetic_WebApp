import type { ReactNode } from 'react'
import type { FfShipment } from '../../lib/types'
import { LifecycleVesselLine } from '../ff/LifecycleVesselLine'
import { deriveVesselStatus } from '../../lib/lifecycleVessel'
import { PHASE_NAMES } from './lifecycleSpec'
import type { BookingSteps } from './useBookingSteps'
import { todayIst } from './ui'

/** Short names for a phone, where eight full names do not fit under the water. */
const SHORT: Record<'Import' | 'Export', string[]> = {
  Import: ['Book', 'Docs', 'Sail', 'Arr.', 'DO', 'Out', 'Bill', 'Close'],
  Export: ['Book', 'Boxes', 'Docs', 'Gate', 'Sail', 'BL', 'Bill', 'Close'],
}
const BILLING = 7

export interface PhaseRow { n: number; name: string; short: string; done: number; total: number }

/** Each of the 8 phases with its own done and total (required steps only; skipped counts as done, as everywhere else). */
export function phaseRows(steps: BookingSteps, type: 'Import' | 'Export'): PhaseRow[] {
  const rows: PhaseRow[] = PHASE_NAMES[type].map((name, i) => ({ n: i + 1, name, short: SHORT[type][i], done: 0, total: 0 }))
  for (const s of steps.steps) {
    if (s.optional || s.phase == null || s.phase < 1 || s.phase > 8) continue
    const r = rows[s.phase - 1]
    r.total += 1
    if (steps.live.has(s.id)) r.done += 1
  }
  return rows
}

/** Where the ship sits, 0 to 1: the first unfinished phase (Billing runs alongside, so it never holds the ship back), plus how far into it. */
export function voyageFraction(rows: PhaseRow[]): number {
  const n = rows.length
  for (let i = 0; i < n; i++) {
    const r = rows[i]
    if (r.n === BILLING || r.total === 0 || r.done >= r.total) continue
    return (i + r.done / r.total) / n
  }
  return 1
}

/**
 * RKS booking page (Ameya, 21 Dec: "add the boat thing animation we had instead of the line and dots ... i need the vessel on the water
 * in the bookings page to show the lifecycle"): the lifecycle ship sails across the booking's 8 phases. Under the water, each phase has
 * its own name, a fill bar and its count, so the old 5-stop strip and the separate step count are no longer needed.
 * Bookings whose steps carry no phase (Kinetic's lists) get the ship alone, as before.
 */
export function PhaseVoyage({ shipment: f, steps, fallback, bare = false }: { shipment: FfShipment; steps: BookingSteps; fallback: ReactNode; /** the ship is already at the top of the page: only the phases */ bare?: boolean }) {
  const type = f.bookingType === 'Export' ? 'Export' : f.bookingType === 'Import' ? 'Import' : null
  if (!type || !steps.ready) return <>{fallback}</>
  const rows = phaseRows(steps, type)
  if (!rows.some((r) => r.total > 0)) return <>{fallback}</>
  const frac = f.lcClosed ? 1 : voyageFraction(rows)
  const scale = 1000
  const late = !!steps.nextPlanned && steps.nextPlanned < todayIst()
  const curIdx = rows.findIndex((r) => r.n !== BILLING && r.total > 0 && r.done < r.total)
  const { status, overdueDays } = deriveVesselStatus({
    workflowStatus: f.workflowStatus, onHold: f.onHold,
    lcClosed: f.lcClosed || frac >= 1,
    lcLastDate: steps.lastOn ?? f.lcLastDate, createdAt: f.createdAt,
  })
  return (
    <div data-testid="phase-voyage">
      {!bare && <LifecycleVesselLine
        stepsDone={Math.round(frac * scale)} totalSteps={scale}
        mode={f.mode === 'Air' ? 'air' : 'sea'} status={status}
        originLabel={f.portOfLoading || f.origin} destinationLabel={f.destination}
        currentStepName={curIdx >= 0 ? `${rows[curIdx].name}, ${rows[curIdx].done} of ${rows[curIdx].total} steps` : 'Every phase done'}
        nextStepName={steps.nextName} lastDate={steps.lastOn}
        holdReason={f.holdReason} cancelledReason={f.cancelledReason} overdueDays={overdueDays} nameLateStep hideNextAction
        countText={curIdx >= 0 ? `Phase ${curIdx + 1} of ${rows.length}` : `${steps.done} of ${steps.total} steps done`}
        pctOverride={steps.total ? Math.round((steps.done / steps.total) * 100) : 0}
      />}
      <ol className="mt-2 grid gap-1 px-[16px]" style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }} aria-label="Lifecycle phases">
        {rows.map((r, i) => {
          const done = r.total > 0 && r.done >= r.total
          const cur = i === curIdx
          const pct = r.total ? (r.done / r.total) * 100 : 0
          const tone = cur && late ? 'var(--bk-danger, #A71717)' : done ? 'var(--bk-success, #047857)' : cur ? 'var(--accent, #083FB4)' : 'var(--bk-muted, #64748B)'
          return (
            <li key={r.n} className="min-w-0" aria-current={cur ? 'step' : undefined} title={`${r.name}: ${r.done} of ${r.total} steps${r.n === BILLING ? ' (runs alongside)' : ''}`}>
              <span className="block h-[4px] overflow-hidden rounded-full" style={{ background: 'var(--bk-row, #E2E8F0)' }}>
                <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: tone }} />
              </span>
              <span className={`mt-1 block truncate text-[11px] sm:text-[12px] ${cur ? 'font-semibold' : ''}`} style={{ color: cur || done ? 'var(--bk-text, inherit)' : 'var(--bk-muted, #64748B)' }}>
                <span className="hidden sm:inline">{r.name}</span><span className="sm:hidden">{r.short}</span>
              </span>
              <span className="block text-[11px] tabular-nums sm:text-[12px]" style={{ color: tone }}>{r.total ? `${r.done}/${r.total}` : '–'}</span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
