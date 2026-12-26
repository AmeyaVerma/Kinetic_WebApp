import { useBoxesChanged } from './klBoxesChanged'
import { useLcVersionOf } from './klLcVersion'
import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { isMissing } from '../../pages/kinetic/KlState'
import { closedBookingIds, nextStepFor, withClosed } from '../../pages/kinetic/klBookings'

/** K04 status strip: the booking's status worked out from its boxes (1004 kl_booking_status). `missing` before 1004. */
/** `loaded` turns true after the first answer (bug 19: the page waits for it, so it does not show Booked and then CRO issued). */
export function useKlBookingStatus(dbId: string | undefined, enabled: boolean, refreshKey = 0): { status: string | null; missing: boolean; loaded: boolean } {
  const [s, setS] = useState<{ status: string | null; missing: boolean; loaded: boolean }>({ status: null, missing: false, loaded: false })
  const boxes = useBoxesChanged((x) => x.v), steps = useLcVersionOf(dbId) // a date or a step saved here: the chip follows the ship at once
  useEffect(() => {
    if (!enabled || !dbId) return
    let live = true
    // sweep item 21: the Lifecycle "Close" step makes the booking Closed (the database says so too: SQL 1400, applied 18 Dec)
    const load = () => void Promise.all([supabase.rpc('kl_booking_status', { p_booking: dbId }), closedBookingIds([dbId])]).then(([{ data, error }, closed]) => {
      if (live) setS(isMissing(error) ? { status: null, missing: true, loaded: true } : { status: data == null ? null : withClosed(data as string, closed.has(dbId)), missing: false, loaded: true })
    }, () => { if (live) setS((c) => ({ ...c, loaded: true })) })
    load()
    const t = window.setInterval(() => { if (!document.hidden) load() }, 60_000) // a hidden tab reads nothing (company wall)
    return () => { live = false; window.clearInterval(t) }
  }, [dbId, enabled, refreshKey, boxes, steps])
  return s
}

const EXPORT_STEPS = ['Booked', 'CRO issued', 'Empty out', 'Gated in full', 'Sailed', 'Arrived', 'Empty returned', 'Closed']
const IMPORT_STEPS = ['Booked', 'Sailed', 'Arrived', 'Delivered', 'Empty returned', 'Closed']
const AT: Record<string, string> = { 'Gated in': 'Gated in full', 'BL approved': 'Gated in full', 'BL released': 'Sailed', Delivered: 'Delivered' }

/** `next`: the booking page passes its one worked-out next step (klNextStep) so the strip and the header agree; `hideNext` drops the line. */
export function KlStatusStrip({ status, direction, next, hideNext }: { status: string; direction: string; next?: string; hideNext?: boolean }) {
  const steps = direction === 'Import' ? IMPORT_STEPS : EXPORT_STEPS
  const mapped = direction === 'Import' ? (status === 'BL released' ? 'Sailed' : status) : (AT[status] ?? (status === 'Delivered' ? 'Arrived' : status))
  const idx = Math.max(0, steps.indexOf(mapped))
  const stopped = status === 'Hold' || status === 'Cancelled'
  return (
    <div className="mt-4 border-t border-border pt-4">
      <ol className="flex items-start overflow-x-auto" aria-label="Booking progress">
        {steps.map((s, i) => (
          <li key={s} className="flex min-w-[84px] flex-1 flex-col items-center gap-1 text-center">
            <span className={`h-2.5 w-2.5 rounded-full ${i <= idx && !stopped ? 'bg-accent' : 'border border-border bg-surface'}`} />
            <span className={`text-fs-caption ${i === idx ? 'font-medium text-text' : 'text-text-muted'}`}>{s}</span>
          </li>
        ))}
      </ol>
      {!hideNext && <p className={`mt-3 rounded-card px-4 py-2.5 text-fs-body ${stopped ? 'bg-chip-hold-bg text-chip-hold-fg' : 'bg-chip-delivered-bg text-chip-delivered-fg'}`}>
        {stopped ? `This booking is ${status === 'Hold' ? 'on hold' : 'cancelled'}.` : `Next: ${next ?? nextStepFor(status, direction, undefined, 0)}`}
      </p>}
    </div>
  )
}
