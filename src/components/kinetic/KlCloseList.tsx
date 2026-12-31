import { sailOff } from '../../lib/touches'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { bkDate } from '../rks-booking/ui'
import { useBoxesChanged } from './klBoxesChanged'

/**
 * Finished Kinetic bookings, for an Admin (Siddharth, 26 Dec): what the ERP would close by itself, and what is still open on the others. Closing by itself is
 * off until an Admin has seen this list and pressed Yes. A booking never closes while a container is out or detention, a repair or the agent's account is open
 * (the database refuses it, SQL 3564); smaller things, such as an old booking whose BL was never ticked, can be passed with a note.
 */
interface CloseRow { booking_id: string; booking_ref: string; kind: string; direction: string; customer: string | null; containers: number; last_back: string | null; blockers: string[]; waits: string[]; would_close: boolean }
const say = (n: number) => `${n} booking${n === 1 ? '' : 's'}`

export function KlCloseList({ only }: { only?: Set<string> }) {
  const [rows, setRows] = useState<CloseRow[] | null>(null), [on, setOn] = useState<boolean | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set()), [note, setNote] = useState('')
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null), [busy, setBusy] = useState(false), [sure, setSure] = useState(false)
  const bump = useBoxesChanged((s) => s.bump), v = useBoxesChanged((s) => s.v)
  const load = useCallback(async () => {
    const [l, o] = await Promise.all([supabase.rpc('kl_close_list'), supabase.rpc('kl_auto_close_is_on')])
    if (l.error) setMsg({ t: l.error.message, bad: true }); else setRows((l.data as CloseRow[]) ?? [])
    setOn(!!o.data)
  }, [])
  useEffect(() => { void load() }, [load, v])
  const list = (rows ?? []).filter((r) => !only || r.kind === 'Freight' || only.has(r.booking_id))
  const ready = list.filter((r) => r.would_close), able = list.filter((r) => r.kind === 'NVOCC' && !r.blockers.length)
  const flip = async (to: boolean) => {
    setBusy(true); setSure(false)
    const { data, error } = await supabase.rpc('kl_auto_close_switch', { p_on: to })
    setBusy(false)
    setMsg(error ? { t: error.message, bad: true } : { t: to ? `On. ${data ? `${say(Number(data))} closed now; the` : 'The'} ERP looks again every 30 minutes.` : 'Off. Only an Admin closes bookings now.' })
    if (!error) { setOn(to); bump() }
  }
  const close = async () => {
    setBusy(true)
    const { data, error } = await supabase.rpc('kl_close_many', { p_ids: [...ticked], p_note: note })
    setBusy(false)
    if (error) { setMsg({ t: error.message, bad: true }); return }
    const r = data as { closed: number; left: { ref: string; why: string }[] }
    setMsg({ t: `${say(r.closed)} closed.${r.left.length ? ` Not closed: ${r.left.map((x) => `${x.ref} (${x.why.replace(/^(Before closing: |This booking cannot close yet: )/, '').replace(/ Write a note.*$/, '')})`).join('; ')}` : ''}`, bad: r.left.length > 0 })
    // the closed ones sail off the list, then it is read again
    const left = new Set(r.left.map((x) => x.ref))
    await sailOff([...document.querySelectorAll<HTMLElement>('[data-testid="kl-close-list"] li[data-close]')].filter((li) => ticked.has(li.dataset.close!) && !left.has(li.dataset.ref!)))
    setTicked(new Set()); if (!r.left.length) setNote(''); bump()
  }
  return (
    <div className="border-t border-border" data-testid="kl-close-list">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-surface-head/40 px-5 py-3 text-[13px]">
        <p className="min-w-0 flex-1 text-text">{rows === null ? 'Reading the finished bookings…' : <><b className="font-semibold">{ready.length ? `The ERP would close ${say(ready.length)} now` : 'Nothing would close by itself now'}</b>{ready.length ? `: ${ready.map((r) => r.booking_ref).join(', ')}` : ''}. <span className="text-text-muted">Closing by itself is {on ? 'on' : 'off'}.</span></>}</p>
        {on !== null && (sure ? (
          <span className="flex flex-wrap items-center gap-2" role="group" aria-label="Close finished bookings by itself" onKeyDown={(e) => { if (e.key === 'Escape') setSure(false) }}>
            <span role="alert">{ready.length ? `${say(ready.length)} will close now, and later ones as they finish.` : 'Bookings will close as they finish.'}</span>
            <Button size="sm" autoFocus className="max-md:min-h-10" disabled={busy} onClick={() => void flip(true)}>Yes, switch it on</Button><Button size="sm" variant="ghost" className="max-md:min-h-10" onClick={() => setSure(false)}>Cancel</Button></span>
        ) : <Button size="sm" variant="secondary" className="max-md:min-h-10" disabled={busy} onClick={() => (on ? void flip(false) : setSure(true))} data-testid="kl-auto-close">{on ? 'Switch closing by itself off' : 'Let the ERP close finished bookings'}</Button>)}
      </div>
      <div role="status" aria-live="polite">{msg && <p className={`border-t border-border px-5 py-2.5 text-[13px] font-medium ${msg.bad ? 'text-danger' : 'text-ok'}`}>{msg.t}</p>}</div>
      {ticked.size > 0 && (
        <form className="flex flex-wrap items-end gap-3 border-t border-border px-5 py-3" onSubmit={(e) => { e.preventDefault(); void close() }}>
          <label className="min-w-[14rem] flex-1 text-[12px] font-medium text-text-2">Note (needed when something is still open)<input className="bk-input mt-1 !h-10" value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: old booking, finished before the ERP" /></label>
          <Button type="submit" className="max-md:min-h-10" disabled={busy}>{busy ? 'Closing…' : `Close ${say(ticked.size)}`}</Button>
        </form>
      )}
      <ul className="divide-y divide-border border-t border-border">
        {able.length > 1 && <li className="px-5 py-2"><label className="inline-flex min-h-10 cursor-pointer items-center gap-3 text-[13px] text-text"><input type="checkbox" className="!h-6 !w-6 accent-primary" checked={able.every((r) => ticked.has(r.booking_id))} onChange={(e) => setTicked(e.target.checked ? new Set(able.map((r) => r.booking_id)) : new Set())} />Tick all {able.length} that may be closed</label></li>}
        {list.map((r) => (
          <li key={r.booking_id} data-close={r.booking_id} data-ref={r.booking_ref} className="flex items-start gap-3 px-5 py-2.5 text-[13px]">
            {r.kind === 'NVOCC' ? <input type="checkbox" className="mt-0.5 !h-6 !w-6 shrink-0 accent-primary disabled:opacity-40" disabled={r.blockers.length > 0} aria-label={`Tick ${r.booking_ref}`} checked={ticked.has(r.booking_id)} onChange={() => setTicked((t) => { const s = new Set(t); if (s.has(r.booking_id)) s.delete(r.booking_id); else s.add(r.booking_id); return s })} /> : <span className="w-6 shrink-0" />}
            <span className="min-w-0 flex-1">
              <Link className="inline-flex min-h-6 items-center font-semibold text-accent hover:underline max-md:min-h-10" to={r.kind === 'NVOCC' ? `/mnr-tracking/nvocc/${r.booking_id}` : `/freight/${r.booking_id}`}>{r.booking_ref}</Link>
              <span className="ml-2 text-text">{r.customer}</span><span className="ml-2 text-text-muted">{r.containers} container{r.containers === 1 ? '' : 's'}{r.last_back ? `, last one back ${bkDate(r.last_back, true)}` : ''}</span>
              {r.would_close ? <span className="block text-[12.5px] font-medium text-success">Finished, nothing is open</span> : <>
                {r.blockers.length > 0 && <span className="block text-[12.5px] text-danger">Cannot close: {r.blockers.join('; ')}</span>}
                {r.waits.length > 0 && <span className="block text-[12.5px] text-text-muted">Still open: {r.waits.join('; ')}</span>}</>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
