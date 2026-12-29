import { useLayoutEffect, useRef, type CSSProperties } from 'react'
import { Check, X } from 'lucide-react'
import { DrawnTick } from '../ui/doneMotion'
import type { ApprovalPlay } from '../../lib/doneMotion'
import { fmtDayTime } from '../ui/format'
import { shortName, staffView, type ApprovalBase } from '../../lib/invoiceApprovals'

function Dot({ state, play = false, wait = 0 }: { state: 'done' | 'no' | 'pending' | 'pre' | 'none'; /** just turned green */ play?: boolean; wait?: number }) {
  const cls = { done: 'bg-ok text-white dark:text-surface', no: 'bg-danger text-white', pending: 'border-2 border-danger', pre: 'border-2 border-ok text-ok', none: 'border border-border' }[state]
  if (play) return <span aria-hidden="true" className={`dm-pop flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full ${cls}`} style={{ '--dm-wait': `${wait}ms` } as CSSProperties}><DrawnTick size={11} /></span>
  return (
    <span aria-hidden="true" className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full ${cls}`}>
      {state === 'done' || state === 'pre' ? <Check size={11} strokeWidth={3} /> : state === 'no' ? <X size={11} strokeWidth={3} /> : state === 'pending' ? <span className="h-2 w-2 rounded-full bg-danger" /> : null}
    </span>
  )
}

/** Who has checked it (Siddharth, 23 Dec): a red circle while pending, green with a tick once done, a red cross where it was rejected, a green ring where
    Capt. Khurana approved ahead of the checkers.
    Admins read the names; staff read Maker, Checker 1, Checker 2, Final Checker. */
export function ApprovalSteps({ r, className = '', play }: { r: ApprovalBase; className?: string; /** RKS, right after the press: this person's circle fills, or all three join into one tick */ play?: { kind: ApprovalPlay; steps: number[] } }) {
  if (play?.kind === 'final') return <Joined r={r} className={className} />
  return (
    <ol className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-fs-caption ${className}`} aria-label="Approvals">
      {staffView(r) && <li className="flex items-center gap-1.5" title={`Maker: sent, ${fmtDayTime(r.sent_at)}`}><Dot state="done" /><span className="text-text">Maker<span className="sr-only"> sent it</span></span></li>}
      {r.people.map((p) => {
        const state = p.decision === 'Approved' ? 'done' : p.decision === 'Rejected' ? 'no' : r.status === 'Waiting' ? (p.step === 3 && r.pre_at ? 'pre' : 'pending') : 'none'
        const said = { done: 'approved', no: 'rejected', pending: 'pending', pre: 'pre-approved', none: 'not decided' }[state]
        return (
          <li key={p.step} className="flex items-center gap-1.5" data-state={state} title={`${p.name}: ${said}${p.at ? `, ${fmtDayTime(p.at)}` : ''}`}>
            <Dot state={state} play={!!play?.steps.includes(p.step) && (state === 'done' || state === 'pre')} />
            <span className={state === 'none' ? 'text-text-muted' : 'text-text'}>{shortName(p.name)}{state === 'pre' ? ' (pre-approved)' : p.by ? ` (by ${shortName(p.by)})` : ''}<span className="sr-only"> {said}</span></span>
          </li>
        )
      })}
    </ol>
  )
}

/** The final yes: the three circles turn green one after the other, then come together as one tick. */
function Joined({ r, className }: { r: ApprovalBase; className: string }) {
  const list = useRef<HTMLOListElement>(null)
  useLayoutEffect(() => {
    const ol = list.current, dots = [...(ol?.querySelectorAll<HTMLElement>('.dm-under') ?? [])]
    if (!ol || !dots.length) return
    const at = dots.map((d) => d.getBoundingClientRect()), mid = at[Math.floor((at.length - 1) / 2)], x = mid.left + mid.width / 2
    dots.forEach((d, i) => d.style.setProperty('--dm-x', `${x - at[i].left - at[i].width / 2}px`))
    const one = ol.querySelector<HTMLElement>('.dm-one')
    if (one) one.style.left = `${x - ol.getBoundingClientRect().left}px`
  }, [])
  return (
    <ol ref={list} className={`relative flex flex-wrap items-center gap-x-3 gap-y-1 text-fs-caption ${className}`} aria-label="Approvals" data-testid="approvals-joined">
      {r.people.map((p, i) => (
        <li key={p.step} className="flex items-center gap-1.5" data-state="done">
          <span className="dm-under"><span className="dm-join"><Dot state="done" play wait={i * 120} /></span></span>
          <span className="dm-name text-text">{shortName(p.name)}<span className="sr-only"> approved</span></span>
        </li>
      ))}
      <li aria-hidden="true" className="dm-one dm-pop flex items-center justify-center rounded-full bg-ok text-white dark:text-surface"><DrawnTick size={15} /></li>
    </ol>
  )
}

/** What was said along the way: the note it was sent with, each decision, and the Final Checker's comments, in the order they were written. */
export function ApprovalNotes({ r }: { r: ApprovalBase }) {
  const said = [
    ...r.people.filter((p) => p.decision).map((p) => ({ key: `s${p.step}`, name: p.by ?? p.name, what: `${p.decision === 'Rejected' ? 'rejected it' : 'approved'}${p.by ? ` for ${shortName(p.name)}` : ''}`, bad: p.decision === 'Rejected', comment: p.comment, at: p.at ?? '' })),
    ...(r.comments ?? []).map((c, i) => ({ key: `c${i}`, name: c.name, what: 'commented', bad: false, comment: c.comment as string | null, at: c.at })),
  ].sort((a, b) => a.at.localeCompare(b.at))
  return (
    <ul className="space-y-2 text-fs-table">
      <li className="text-text-2"><b className="font-semibold text-text">{staffView(r) ? `Maker (${r.sent_by ?? 'Accounts'})` : r.sent_by ?? 'Accounts'}</b> sent it · {fmtDayTime(r.sent_at)}{r.sent_note && <span className="mt-0.5 block whitespace-pre-wrap text-text">“{r.sent_note}”</span>}</li>
      {said.map((p) => (
        <li key={p.key} className="text-text-2">
          <b className="font-semibold text-text">{p.name}</b> <span className={p.bad ? 'font-semibold text-danger' : p.what.startsWith('approved') ? 'text-ok' : ''}>{p.what}</span>{p.at && ` · ${fmtDayTime(p.at)}`}
          {p.comment && <span className="mt-0.5 block whitespace-pre-wrap text-text">“{p.comment}”</span>}
        </li>
      ))}
    </ul>
  )
}
