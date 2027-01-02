import { useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { changeTitle, changeWas, isChange, needsReason, type TlEntry } from '../../lib/timeline'
import { BkCard, bkDate, todayIst, useIsAdmin } from '../rks-booking/ui'
import { DateBox } from '../ui/DateInput'
import { timelineChanged, useTimeline, type Which } from './useTimeline'
import './timeline.css'

/**
 * On the Lifecycle: the date the customer confirmed the booking, every change of line, agent or line booking number and every delay the database kept, and what staff
 * want to add. A change is never held up: its reason is typed here when it is known. mayType: whoever may tick the lifecycle.
 */
export function ChangesCard({ mayType, again, ...which }: Which & { mayType: boolean; again?: unknown }) {
  const list = useTimeline<TlEntry[]>('timeline_changes', which, true, again), admin = useIsAdmin()
  const [open, setOpen] = useState<string | null>(null), [text, setText] = useState(''), [on, setOn] = useState(''), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null)
  const call = async (save: () => PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(true); setBad(null)
    const { error } = await Promise.resolve(save()).catch(() => ({ error: { message: 'Not saved. Check the internet and try again.' } }))
    setBusy(false)
    if (error) return setBad(error.message)
    setOpen(null); setText(''); setOn(''); timelineChanged()
  }
  const start = (k: string, t = '', d = '') => { setBad(null); setOpen(open === k ? null : k); setText(t); setOn(d) }
  if (!list) return list === null ? <BkCard title="Dates and changes"><p className="bk-danger text-[13px]">These could not be read just now.</p></BkCard> : null
  const sure = list.find((e) => e.kind === 'confirmed'), rest = list.filter((e) => e.kind !== 'confirmed').reverse(), waits = rest.filter(needsReason).length
  const ids = { p_ff: which.ff ?? null, p_booking: which.booking ?? null }
  const error = bad && <p className="bk-danger w-full text-[12.5px]" role="alert">{bad}</p>
  const dateRow = (kind: 'confirmed' | 'note') => (
    <form className="tlc-add" onSubmit={(e) => { e.preventDefault(); if (!on) return setBad('Choose the date.'); if (kind === 'note' && !text.trim()) return setBad('Type what happened.'); void call(() => supabase.rpc('timeline_add', { ...ids, p_kind: kind, p_on: on, p_words: text || null })) }}>
      <label><span className="bk-label">Date</span><DateBox value={on} max={todayIst()} onChange={(e) => setOn(e.target.value)} className="bk-input !w-40" aria-label="Date" /></label>
      {kind === 'note' && <label className="min-w-0 flex-1"><span className="bk-label">What happened</span><input className="bk-input" maxLength={300} value={text} onChange={(e) => setText(e.target.value)} /></label>}
      <button type="submit" className="bk-btn bk-btn-sm bk-btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      <button type="button" className="bk-btn bk-btn-sm" onClick={() => start(kind)}>Cancel</button>{error}
    </form>
  )
  return (
    <BkCard title="Dates and changes" bodyClass="p-0" tag={waits > 0 ? <span className="tlc-wait text-[12.5px] font-semibold" data-testid="changes-wait">{waits === 1 ? '1 reason' : `${waits} reasons`} to fill in</span> : undefined}
      action={mayType ? <button type="button" className="bk-btn bk-btn-sm" onClick={() => start('note', '', todayIst())}>Add an entry</button> : undefined}>
      <div className="bk-divide" data-testid="lifecycle-changes">
        {open === 'note' && dateRow('note')}
        <div><div className="tlc-row"><time>{sure ? bkDate(sure.on) : ''}</time>
          <div><p className="text-[13px] font-semibold">Customer confirmed the booking</p>{!sure && <p className="bk-muted text-[12.5px]">No date yet</p>}</div>
          {mayType && open !== 'confirmed' && <button type="button" className="bk-link text-[12.5px] font-semibold" onClick={() => start('confirmed', '', sure?.on ?? '')}>{sure ? 'Change' : 'Enter the date'}</button>}</div>
          {open === 'confirmed' && dateRow('confirmed')}</div>
        {rest.map((e) => (
          <div key={e.id} className="tlc-row" data-testid={`change-${e.kind}`}>
            <time>{bkDate(e.on)}</time>
            <div className="min-w-0"><p className="text-[13px] font-semibold">{changeTitle(e)}</p>{changeWas(e) && <p className="bk-muted text-[12.5px]">{changeWas(e)}</p>}
              {isChange(e) ? <p className={`text-[12.5px] ${needsReason(e) ? 'tlc-wait font-semibold' : 'bk-muted'}`}>{e.reason ? `Reason: ${e.reason}` : e.old ? 'No reason recorded at the time' : 'Reason not given yet'}</p> : e.by && <p className="bk-muted text-[12.5px]">Entered by {e.by}</p>}</div>
            {mayType && (isChange(e) ? open !== e.id && <button type="button" className="bk-link text-[12.5px] font-semibold" onClick={() => start(e.id, e.reason ?? '')}>{e.reason ? 'Change reason' : 'Give the reason'}</button>
              : (admin || e.mine) && <button type="button" className="bk-link text-[12.5px] font-semibold" disabled={busy} onClick={() => void call(() => supabase.rpc('timeline_remove', { p_id: e.id }))}>Remove</button>)}
            {open === e.id && <form onSubmit={(x) => { x.preventDefault(); if (text.trim().length < 3) return setBad('Type the reason in a few words.'); void call(() => supabase.rpc('timeline_reason', { p_id: e.id, p_reason: text })) }}>
              <input className="bk-input" autoFocus maxLength={300} placeholder="For example: rolled by the line, no space" aria-label="Reason" value={text} onChange={(x) => setText(x.target.value)} />
              <button type="submit" className="bk-btn bk-btn-sm bk-btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="bk-btn bk-btn-sm" onClick={() => start(e.id)}>Cancel</button>{error}</form>}
          </div>
        ))}
        {bad && !open && <div className="px-5 py-2">{error}</div>}
      </div>
    </BkCard>
  )
}
