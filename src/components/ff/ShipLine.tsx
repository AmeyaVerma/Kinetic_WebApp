import { fmtDate } from '../../lib/dates'
import { lifecyclePct } from './LifecycleTab'
import { Pill } from '../ui/Pill'
import { stepCountText } from '../../lib/lifecycleProgress'
import type { LifecycleVesselStatus } from '../../lib/lifecycleVessel'

/**
 * The minimal ship line (K7): one thin grey line from the port of loading to the port of discharge, a small flat ship on it, and the
 * part behind the ship filled. Filled part: accent; amber when late; red when more than 3 days late; grey on hold. Hidden when cancelled.
 * The ship glides when the step count changes (CSS transition; off under reduced motion). The count comes from lifecycleProgress.ts.
 */
export function ShipLine({ done, total, optional = 0, status, lateDays, from, to, lastStep, lastDate, lastBy, nextName }: {
  done: number
  total: number
  /** F3: optional steps, shown as (+N optional) */
  optional?: number
  status: LifecycleVesselStatus
  /** days past the expected arrival (0 = on time) */
  lateDays: number
  from: string
  to: string
  lastStep: string | null
  lastDate: string | null
  lastBy: string | null
  nextName: string | null
}) {
  if (status === 'cancelled') return null
  const pct = lifecyclePct(done, total)
  const finished = total > 0 && done >= total
  const fill = status === 'hold' ? 'var(--faint)' : lateDays > 3 ? 'var(--er)' : lateDays > 0 || status === 'overdue' ? 'var(--wa)' : 'var(--acc)'
  return (
    <div>
      <div className="flex items-center gap-3 text-[13px]">
        <span className="min-w-0 flex-1 truncate text-ink">
          <b className="font-semibold">{stepCountText(done, total, optional)}</b>
          {lastStep ? <span className="text-mut"> · {lastStep}</span> : null}
        </span>
        <Pill tone={status === 'hold' ? 'wa' : lateDays > 3 ? 'er' : lateDays > 0 ? 'wa' : 'in'}>{pct}%</Pill>
      </div>
      {!finished && nextName && <p className="mt-0.5 text-xs text-mut">Next action: <span className="text-ink">{nextName}</span></p>}

      <div className="mt-3 flex items-center gap-2.5">
        <span className="max-w-[28%] shrink-0 truncate text-[10.5px] font-semibold uppercase tracking-[0.06em] text-mut" title={from}>{from || 'Origin'}</span>
        <div className="relative h-5 flex-1" role="img" aria-label={`Step ${done} of ${total}, ${pct} percent`}>
          {/* 7 Dec (Phase 34): waves on the line; the ship glides (ship-move) and bobs */}
          <div className={`sd-waves absolute left-0 right-0 top-1/2 h-2 -translate-y-1/2 ${status === 'hold' || finished ? 'paused' : ''}`} style={{ background: 'var(--line)' }} />
          <div className="ship-fill absolute left-0 top-1/2 h-[2px] -translate-y-1/2 rounded-full" style={{ width: `${pct}%`, background: fill }} />
          <svg className="ship-move absolute top-1/2 h-4 w-6 -translate-x-1/2 -translate-y-[62%]" style={{ left: `${Math.min(97, Math.max(3, pct))}%`, color: fill }} viewBox="0 0 24 16" fill="currentColor" aria-hidden="true">
            <g className={status === 'hold' || finished ? '' : 'ship-bob'}>
              <path d="M2 9h20l-3 5H5z" />
              <path d="M8 9V5h7v4z" opacity=".75" />
              <path d="M11 5V2h2v3z" opacity=".75" />
            </g>
          </svg>
        </div>
        <span className="max-w-[28%] shrink-0 truncate text-right text-[10.5px] font-semibold uppercase tracking-[0.06em] text-mut" title={to}>{to || 'Destination'}</span>
      </div>

      <p className="mt-2 text-[11.5px] text-mut">
        Last step:{' '}
        {lastStep ? <><span className="text-ink">{lastStep}</span>{lastDate ? ` · ${fmtDate(lastDate)}` : ''}{lastBy ? ` · ${lastBy}` : ''}</> : '—'}
        {status === 'hold' ? ' · on hold' : lateDays > 0 ? ` · ${lateDays} day${lateDays === 1 ? '' : 's'} late` : ''}
      </p>
    </div>
  )
}

/** The small ship line for a list row: no text, just the line, the filled part and the ship. Same colours as the booking page. */
export function MiniShip({ done, total, hold = false, late = false }: { done: number; total: number; hold?: boolean; late?: boolean }) {
  const pct = lifecyclePct(done, total)
  const fill = hold ? 'var(--faint)' : late ? 'var(--wa)' : 'var(--acc)'
  return (
    <div className="relative mt-1 h-3 w-24" role="img" aria-label={`${pct} percent of steps done`}>
      <div className="absolute left-0 right-0 top-1/2 h-px -translate-y-1/2 bg-line" />
      <div className="absolute left-0 top-1/2 h-px -translate-y-1/2" style={{ width: `${pct}%`, background: fill }} />
      <svg className="absolute top-1/2 h-3 w-4 -translate-x-1/2 -translate-y-1/2" style={{ left: `${Math.min(94, Math.max(6, pct))}%`, color: fill }} viewBox="0 0 24 16" fill="currentColor" aria-hidden="true"><path d="M2 9h20l-3 5H5z" /><path d="M8 9V5h7v4z" opacity=".75" /></svg>
    </div>
  )
}
