import { useEffect, useRef, useState } from 'react'
import { useStageFlow } from '../ui/useTouches'
import { Check } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { bkDate, Skel } from '../rks-booking/ui'
import { useBoxesChanged } from './klBoxesChanged'

/**
 * Where a Kinetic NVOCC booking is: the eight stages (Siddharth, 25 Dec), each with its date and how many containers have passed it. Worked out in the
 * database from the typed dates and the papers (kl_stages, SQL 3563), the same answer the lists use. When a planned date has passed it asks; it never moves
 * the booking by itself. The ship comes on top of this in the next round.
 */
interface Stage { name: string; done: boolean; on: string | null; n: number | null; of: number | null; blank: boolean }
export interface KlStages { booking_id: string; stage_no: number; stage: string; status: string; steps: Stage[]; boxes: number; ask: string | null; closed: boolean; held: boolean }

export function useKlStages(bookingId: string | undefined, version = 0): KlStages | null | undefined {
  const [s, setS] = useState<KlStages | null | undefined>(undefined)
  const v = useBoxesChanged((x) => x.v)
  useEffect(() => {
    if (!bookingId) return
    let live = true
    void supabase.rpc('kl_stages', { p_ids: [bookingId] }).then(({ data, error }) => { if (live) setS(error ? null : ((data as KlStages[] | null)?.[0] ?? null)) })
    return () => { live = false }
  }, [bookingId, v, version])
  return s
}

export function KlStageLine({ bookingId, version }: { bookingId: string | undefined; version?: number }) {
  const s = useKlStages(bookingId, version), line = useRef<HTMLOListElement>(null)
  useStageFlow(line, s && !s.closed ? s.stage_no : null, bookingId)
  if (s === null) return null
  return (
    <section className="rounded-card border border-border bg-surface px-5 py-4 shadow-card" aria-label="Where this booking is" data-testid="kl-stages">
      <h2 className="text-[13px] font-semibold text-text">Where it is{s ? `: ${s.closed ? 'Closed' : s.stage}` : ''}</h2>
      {!s ? <div className="mt-3"><Skel h={44} /></div> : (
        <ol ref={line} className="mt-3 grid grid-cols-1 gap-y-2 sm:grid-cols-4 sm:gap-y-4 xl:grid-cols-8">
          {s.steps.map((x, i) => {
            const now = !s.closed && i === s.stage_no
            const detail = x.on ? bkDate(x.on, true) : x.blank ? 'No date entered' : x.of && x.n ? `${x.n} of ${x.of}` : ''
            return (
              <li key={x.name} aria-current={now ? 'step' : undefined} className="relative flex items-start gap-2 sm:block sm:pr-2">
                <span aria-hidden="true" className="flex items-center sm:mb-1.5"><span data-stage="" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${x.done ? 'border-accent bg-accent text-accent-ink dark:text-[#06201d]' : now ? 'border-accent bg-surface' : 'border-[var(--bk-muted,#64748b)] bg-surface'}`}>{x.done && <Check size={12} strokeWidth={3} />}</span>
                  <span className={`ml-1 hidden h-0.5 flex-1 sm:block ${i === s.steps.length - 1 ? 'opacity-0' : i < s.stage_no ? 'bg-accent' : 'bg-border'}`} /></span>
                <span className="min-w-0 max-sm:flex max-sm:flex-1 max-sm:justify-between max-sm:gap-3"><span className={`block text-[12.5px] ${now ? 'font-semibold text-text' : 'text-text-2'}`}>{x.name}<span className="sr-only">{x.done ? ', done' : x.blank ? ', passed without a date' : ', not yet'}</span></span>
                  <span className={`block text-[12px] tabular-nums ${x.blank ? 'text-warning' : 'text-text-muted'}`}>{detail}{x.on && x.of && x.n !== null && x.n < x.of ? ` · ${x.n} of ${x.of}` : ''}</span></span>
              </li>
            )
          })}
        </ol>
      )}
      {s?.ask && <p className="mt-3 text-[13px] font-medium text-warning">{s.ask}</p>}
    </section>
  )
}
