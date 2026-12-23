import { useCallback, useEffect, useState } from 'react'
import { GraduationCap } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { TEACH_LABEL } from '../../lib/blTeach'
import { fmtDateTime } from '../../lib/dates'
import { Card, CardHeader } from '../ui/Card'
import { Button } from '../ui/Button'

/**
 * 24 Dec (Siddharth: "make sure the BL checker learns everyday even if we're not improving it manually or by you").
 * Settings > Documents: what the checker taught itself overnight (bl_learn_daily, SQL 3040): the last night's result, the places it learned
 * from bookings staff completed, and the values it will not fill again. An Admin can turn a place off; it then stays off.
 */
interface Place { id: string; slot: string; layout_key: string; layout_name: string | null; field: string; bookings_right: number; bookings_wrong: number; sample: string | null; off: boolean; off_by: string | null }
interface Run { ran_at: string; places: number | null; new_places: number | null; tested: number | null; right_n: number | null; filled: number | null; error: string | null }
interface Blocked { id: string; field: string; value: string; bookings: number }

export function BlLearnedSection() {
  const [data, setData] = useState<{ places: Place[]; run: Run | null; blocked: Blocked[] } | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')
  const load = useCallback(async () => {
    const [p, r, b] = await Promise.all([
      supabase.from('bl_learned_places').select('id, slot, layout_key, layout_name, field, bookings_right, bookings_wrong, sample, off, off_by').order('layout_key').order('slot').order('field'),
      supabase.from('bl_learn_runs').select('ran_at, places, new_places, tested, right_n, filled, error').order('ran_at', { ascending: false }).limit(1),
      supabase.from('bl_learned_blocked').select('id, field, value, bookings').order('field'),
    ])
    const error = p.error ?? r.error ?? b.error
    if (error) setMsg(`Could not load what was learned: ${error.message}`)
    setData({ places: (p.data as Place[] | null) ?? [], run: ((r.data as Run[] | null) ?? [])[0] ?? null, blocked: (b.data as Blocked[] | null) ?? [] })
  }, [])
  useEffect(() => { void load() }, [load])
  const turn = async (x: Place) => {
    setBusy(x.id); setMsg('')
    const { error } = await supabase.rpc('bl_learned_place_off', { p_id: x.id, p_off: !x.off })
    setBusy('')
    if (error) { setMsg(error.message); return }
    await load()
  }
  const run = data?.run
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><GraduationCap size={16} className="text-primary" /> Learned by the BL checker</span>} />
      <div className="space-y-3 px-5 pb-5" data-testid="bl-learned">
        <p className="text-xs text-muted">Every night the checker compares each BL with its booking. Where the booking's value is printed at the same place on the same form on two or more bookings, it learns that place and uses it when a box could not be read. A value staff remove after it was filled is not filled again on that booking.</p>
        {msg && <p className="text-xs text-heading" role="status">{msg}</p>}
        {!data ? <p className="text-xs text-muted">Loading…</p> : <>
          {run && <p className="text-xs text-heading">Last run {fmtDateTime(run.ran_at)}: {run.error ? `stopped: ${run.error}` : `${run.places ?? 0} places in use, ${run.new_places ?? 0} new. ${run.right_n ?? 0} of ${run.tested ?? 0} matched the booking. ${run.filled ?? 0} blank boxes filled.`}</p>}
          {!data.places.length ? <p className="text-xs text-muted">Nothing learned yet.</p> : (
            <div className="divide-y divide-line rounded-btn border border-line text-xs">
              {data.places.map((x) => (
                <div key={x.id} className="flex flex-wrap items-start gap-3 px-3 py-2">
                  <div className={`min-w-0 flex-1 ${x.off ? 'opacity-60' : ''}`}>
                    <p className="break-words text-heading"><b>{x.slot}</b> · {x.layout_name || x.layout_key} · <span className="font-medium">{TEACH_LABEL[x.field] ?? x.field}</span></p>
                    <p className="mt-0.5 text-[11px] text-muted">Right on {x.bookings_right} booking{x.bookings_right === 1 ? '' : 's'}{x.bookings_wrong ? `, different on ${x.bookings_wrong}` : ''}{x.sample ? ` · e.g. ${x.sample}` : ''}{x.off ? ` · turned off${x.off_by ? ` by ${x.off_by}` : ''}` : ''}</p>
                  </div>
                  <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void turn(x)}>{x.off ? 'Turn on' : 'Turn off'}</Button>
                </div>
              ))}
            </div>
          )}
          {data.blocked.length > 0 && <p className="text-xs text-muted">Not filled any more: {data.blocked.map((b) => `${TEACH_LABEL[b.field] ?? b.field} "${b.value}"`).join(', ')}.</p>}
        </>}
      </div>
    </Card>
  )
}
