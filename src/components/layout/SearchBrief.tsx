import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { stopsOf, whatIsLeft, type Glance, type Todo } from '../../lib/bookingGlance'
import { klWhatIsLeft, stageWords, STAGE_SHORT, type KlGlance } from '../../lib/klGlance'

/** What stands in the search under one booking, for a person who is on a call about it (Siddharth, 27 Dec 2026: "needs to be prepared with what is going on in the shipment").
 *  The same facts as the top of the booking page (rks_booking_glance, kl_booking_glance): words and dates, never an amount. */
type Mark = { key: string; label: string; sub: string; state: 'done' | 'now' | 'alert' | 'todo' }
type Brief = { marks: Mark[]; left: Pick<Todo, 'key' | 'title' | 'sub' | 'chip'>[] }
const kept = new Map<string, { at: number; brief: Brief | null }>()
const FRESH = 60_000

async function load(kind: 'ff' | 'nv', id: string): Promise<Brief | null> {
  const had = kept.get(id)
  if (had && Date.now() - had.at < FRESH) return had.brief
  const { data, error } = kind === 'ff' ? await supabase.rpc('rks_booking_glance', { p_ff: id }) : await supabase.rpc('kl_booking_glance', { p_booking: id })
  if (error) return null
  let brief: Brief | null = null
  if (data && kind === 'ff') { const g = data as Glance; brief = { marks: stopsOf(g), left: whatIsLeft(g, null, [], new Set()) } }
  if (data && kind === 'nv') {
    const g = data as KlGlance
    brief = { marks: g.steps.map((s, i) => ({ key: s.name, label: STAGE_SHORT[i] ?? s.name, sub: stageWords(s, g.today), state: i < g.stage_no || (i === g.stage_no && s.done) ? 'done' : i === g.stage_no ? 'now' : 'todo' })), left: klWhatIsLeft(g, new Set()) }
  }
  kept.set(id, { at: Date.now(), brief })
  return brief
}

const DOT = { done: 'bg-accent', now: 'border-2 border-accent bg-surface', alert: 'bg-danger', todo: 'border border-border bg-surface' }
const CHIP = { red: 'text-danger', amber: 'text-warning', grey: 'text-text-muted' }

export function SearchBrief({ kind, id }: { kind: 'ff' | 'nv'; id: string }) {
  const [b, setB] = useState<Brief | null | undefined>(undefined)
  useEffect(() => { let live = true; setB(undefined); void load(kind, id).then((x) => { if (live) setB(x) }, () => { if (live) setB(null) }); return () => { live = false } }, [kind, id])
  if (b === null) return null // this person does not see the facts of the booking page: the line above is all
  if (b === undefined) return <p className="px-3 pb-2 text-fs-caption text-text-muted" role="status">Reading the booking…</p>
  return (
    <div className="mx-3 mb-2 rounded-btn border border-border bg-surface-2 p-2.5" data-testid="search-brief">
      <ol className="grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-4">
        {b.marks.map((m) => (
          <li key={m.key} className="flex min-w-0 items-start gap-1.5">
            <span aria-hidden className={`mt-[5px] size-2 shrink-0 rounded-full ${DOT[m.state]}`} />
            <span className="min-w-0"><span className={`block text-[12px] leading-tight ${m.state === 'todo' ? 'text-text-muted' : 'font-medium text-text'}`}>{m.label}<span className="sr-only">{m.state === 'done' ? ', done' : m.state === 'alert' ? ', needs attention' : ', not yet'}</span></span>
              {m.sub && <span className={`block text-[12px] leading-tight ${m.state === 'alert' ? 'font-medium text-danger' : 'text-text-muted'}`}>{m.sub}</span>}</span>
          </li>
        ))}
      </ol>
      {b.left.length > 0 && (
        <div className="mt-2 border-t border-border pt-2">
          <p className="text-[12px] font-semibold text-text">What is left</p>
          <ul className="mt-0.5 space-y-0.5">
            {b.left.slice(0, 4).map((t) => <li key={t.key} className="text-[12px] leading-snug text-text">{t.title}{t.chip && <b className={`ml-1.5 font-semibold ${CHIP[t.chip.tone]}`}>{t.chip.text}</b>}{t.sub && <span className="text-text-muted"> · {t.sub}</span>}</li>)}
          </ul>
          {b.left.length > 4 && <p className="text-[12px] text-text-muted">and {b.left.length - 4} more on the booking</p>}
        </div>
      )}
    </div>
  )
}
