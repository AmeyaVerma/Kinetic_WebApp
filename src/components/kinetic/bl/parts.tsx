import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { Modal } from '../../ui/Modal'
import { DateInput } from '../../ui/DateInput'
import { fmtDateTime } from '../../../lib/dates'
import type { BlTextKey } from '../../../lib/pdf/klBlEdits'
import type { BlDraft } from './useBlDraft'

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([tabindex="-1"]), textarea:not(:disabled), select:not(:disabled), iframe, [tabindex="0"]'

/** Placed inside a Modal: the keyboard starts in it, stays in it, and goes back to where it was when it closes. */
function KeepFocus() {
  const here = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const box = here.current?.closest<HTMLElement>('[role=dialog]')
    if (!box) return
    const from = document.activeElement as HTMLElement | null
    const all = () => [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => e.offsetParent !== null)
    if (!box.contains(from)) (box.querySelector<HTMLElement>('[data-first]') ?? all()[1] ?? all()[0])?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const f = all(); if (!f.length) return
      const at = document.activeElement
      if (e.shiftKey && (at === f[0] || !box.contains(at))) { e.preventDefault(); f[f.length - 1].focus() }
      else if (!e.shiftKey && (at === f[f.length - 1] || !box.contains(at))) { e.preventDefault(); f[0].focus() }
    }
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('keydown', key); if (from?.isConnected) from.focus() }
  }, [])
  return <span ref={here} hidden />
}

export function BlPop({ open, onClose, title, subtitle, wide, footer, children }: { open: boolean; onClose: () => void; title: string; subtitle?: string; wide?: boolean; footer?: ReactNode; children: ReactNode }) {
  return (
    <Modal open={open} onClose={onClose} title={title} subtitle={subtitle} wide={wide} footer={footer && <div className="blm-pop flex flex-wrap justify-end gap-2">{footer}</div>}>
      <KeepFocus /><div className="blm-pop">{children}</div>
    </Modal>
  )
}

/** Asks for a reason, then does it. The answer of the server is said in the pop-up when it refuses. */
export function ReasonPop({ title, note, button, need = true, optional, word, placeholder, run, onClose }: { title: string; note?: string; button: string; need?: boolean; /** nothing is needed, but a line may be written: its name */ optional?: string; /** the name of the box when not Reason; a short word is enough then */ word?: string; placeholder?: string; run: (reason: string) => Promise<string | null>; onClose: () => void }) {
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const go = async () => { setBusy(true); const e = await run(reason.trim()); setBusy(false); if (e) setErr(e); else onClose() }
  return (
    <BlPop open onClose={onClose} title={title} footer={<>
      <button type="button" className="blm-btn" onClick={onClose}>Cancel</button>
      <button type="button" className="blm-btn is-main" disabled={busy || (need && reason.trim().length < (word ? 2 : 5))} onClick={() => void go()}>{busy ? 'One moment…' : button}</button></>}>
      {note && <p className="mb-3 text-[13.5px] text-text-2">{note}</p>}
      {(need || optional) && <label className="block"><span className="blm-lab">{need ? word ?? 'Reason' : optional}</span>
        <textarea data-first rows={3} className="blm-in" style={{ fontFamily: 'inherit' }} value={reason} placeholder={placeholder} onChange={(e) => setReason(e.target.value)} aria-describedby={err ? 'blm-reason-err' : undefined} /></label>}
      {err && <p id="blm-reason-err" role="alert" className="mt-3 text-[13.5px] text-danger">{err}</p>}
    </BlPop>
  )
}

export type Mark = 'ok' | 'open' | 'warn' | 'later' | 'note'
const SAY: Record<Mark, string> = { ok: 'Done', open: 'To do', warn: 'Look at this first', later: 'Later', note: 'Reminder' }
export function MarkIcon({ mark }: { mark: Mark }) {
  return <span className={`blm-mark ${mark === 'ok' ? 'is-ok' : mark === 'later' || mark === 'note' ? 'is-later' : ''}`}><span className="sr-only">{SAY[mark]}: </span>{mark === 'ok' ? <Check size={14} aria-hidden="true" /> : mark === 'open' || mark === 'warn' ? <span aria-hidden="true">!</span> : null}</span>
}
/** A long answer of the server: its first sentence, and the rest behind Details. */
const firstOf = (t: string): [string, string] => { const m = /^(.{12,}?[.!?])\s+(?=[A-Z])/.exec(t); return m ? [m[1], t.slice(m[0].length)] : [t, ''] }
export function CheckRow({ mark, title, text, action, id, after, fold }: { mark: Mark; title: string; text: string; action?: ReactNode; id?: string; /** said after the short line */ after?: string; /** a long answer: one line, the rest behind Details */ fold?: boolean }) {
  const [short, rest] = fold && (mark === 'open' || mark === 'note') ? firstOf(text) : [text, '']
  return (
    <li className="blm-check" data-check={id} data-mark={mark}><MarkIcon mark={mark} />
      <div><p className="font-semibold text-text">{title}</p><p className={mark === 'warn' ? 'blm-warn' : undefined}>{short}{after && ` ${after}`}</p>{rest && <details><summary className="blm-link w-fit cursor-pointer text-[13px]">Details<span className="sr-only"> of {title}</span></summary><p>{rest}</p></details>}</div>
      {action && <div className="flex flex-wrap gap-2">{action}</div>}
    </li>
  )
}
export function StepCard({ n, title, ok, children }: { n: number; title: string; ok: boolean; children: ReactNode }) {
  return (
    <section className="blm-card" aria-labelledby={`blm-step-${n}`}>
      <h2 id={`blm-step-${n}`} className="mb-4 flex items-center gap-3 text-[16px] font-semibold text-text">
        <span className={`blm-num ${ok ? 'is-ok' : ''}`} aria-hidden="true">{n}</span>{title}<span className="sr-only">{ok ? ' (complete)' : ' (something is left)'}</span>
      </h2>
      {children}
    </section>
  )
}

const when = (at: string | null) => (at ? fmtDateTime(at) : '')

/** Two people changed the same box: neither text is lost, the person chooses. */
export function ConflictNote({ d, k, shown }: { d: BlDraft; k: BlTextKey | 'boxes'; shown?: string }) {
  const c = d.conflicts[k]
  if (!c) return null
  return (
    <div className="blm-conflict" role="alert">
      <p><b>{c.by ?? 'Somebody else'}</b> changed this too{c.at ? `, ${when(c.at)}` : ''}. Yours is not saved yet.</p>
      <p className="mt-1 whitespace-pre-wrap font-mono text-[12.5px]">{shown ?? (typeof c.value === 'string' ? c.value || '(empty)' : c.value === undefined ? '(back to the booking)' : '')}</p>
      <div className="mt-2 flex flex-wrap gap-4">
        <button type="button" className="blm-link" onClick={() => d.settle(k, 'theirs')}>Use theirs</button>
        <button type="button" className="blm-link" onClick={() => d.settle(k, 'mine')}>Keep mine</button>
      </div>
    </div>
  )
}

/** One box of the BL: its name, the text, and whether that text comes from the booking or was typed on this BL. */
export function BlField({ d, k, label, from, locked, rows, date, warn, use, tidy, placeholder }: {
  d: BlDraft; k: BlTextKey; label: string; /** what the booking prints here */ from: string; locked: boolean; rows?: number; date?: boolean
  /** what is wrong with it, in words */ warn?: string | null; /** one press that puts it right */ use?: { label: string; run: () => void }; /** on leaving the box */ tidy?: (v: string) => string; placeholder?: string
}) {
  const id = `blm-${k}`, box = useRef<HTMLDivElement>(null)
  const typed = d.draft[k], value = typed ?? from
  const [badDate, setBadDate] = useState(false)
  const said = badDate ? 'Type the date as DD/MM/YYYY' : warn
  const put = (v: string) => d.set(k, v === from ? undefined : v)
  const back = () => { d.set(k, undefined); setBadDate(false); box.current?.querySelector<HTMLElement>('input, textarea')?.focus() }
  const cls = `blm-in ${said ? 'is-open' : ''}`
  const common = { id, className: cls, value, readOnly: locked, 'aria-describedby': `${id}-src`, placeholder }
  return (
    <div ref={box} className="min-w-0">
      <label htmlFor={id} className="blm-lab">{label}</label>
      {date ? <DateInput id={id} value={value} readOnly={locked} onChange={put} onBad={setBadDate} inputClassName={cls} aria-describedby={`${id}-src`} />
        : rows ? <textarea {...common} rows={rows} onChange={(e) => put(e.target.value)} />
          : <input {...common} type="text" autoComplete="off" onChange={(e) => put(e.target.value)} onBlur={() => { if (tidy && !locked && typed) { const t = tidy(value); if (t !== value) put(t) } }} />}
      <div id={`${id}-src`} className="blm-src">
        <span>{said ? <span className="blm-warn">{said}</span> : typed !== undefined ? <span className="blm-typed">Typed on this BL</span> : from ? 'From the booking' : 'Not on the booking'}</span>
        {typed !== undefined && !locked && <button type="button" className="blm-link" onClick={back} aria-label={`Use booking for ${label}`}>Use booking</button>}
      </div>
      {use && !locked && <button type="button" className="blm-link text-[13px]" onClick={() => { use.run(); box.current?.querySelector<HTMLElement>('input, textarea')?.focus() }}>{use.label}</button>}
      <ConflictNote d={d} k={k} />
    </div>
  )
}
