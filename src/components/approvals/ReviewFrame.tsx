import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, ChevronDown, GitCompare, MessageSquare, PanelLeftOpen } from 'lucide-react'
import { Button } from '../ui/Button'
import { useSettled } from './useSettled'
import { lowScreen } from './useRoom'
import { ApprovalNotes, ApprovalSteps } from '../invoicing/ApprovalSteps'
import { fmtDayTime } from '../ui/format'
import type { ApprovalBase } from '../../lib/invoiceApprovals'
import type { Change } from '../../lib/invoiceChanges'

/**
 * The card one document is decided on, taken out of the invoice review so that a BL is decided on the same card: on a phone the whole screen with Back, whose it is and who said what;
 * on a laptop beside the list; the document in the middle, and Approve, Reject and the comment always at the bottom.
 */
export const BIG_BUTTON = 'min-h-12 flex-1 justify-center !text-[15px] font-semibold'

export function ReviewFrame({ r, what, party, line, end, full, wide, onWide, onClose, children, footer }: {
  r: ApprovalBase; /** "Proforma", "Original BL" */ what: string; party: string; line: ReactNode; /** at the right of the name: the total, or the BL type */ end: ReactNode
  full: boolean; wide: boolean; onWide?: (on: boolean) => void; onClose: () => void; children: ReactNode; footer: ReactNode
}) {
  // what was written along the way: under the row in the list on a laptop, one tap away (with the count) on a phone, where the document needs the room
  const said = r.people.filter((p) => p.comment).length + (r.comments?.length ?? 0) + (r.sent_note ? 1 : 0)
  const [more, setMore] = useState(false)
  const top = useRef<HTMLElement>(null)
  useEffect(() => { top.current?.focus({ preventScroll: true }) }, [r.id])
  return (
    <section ref={top} tabIndex={-1} style={{ outline: 'none' }} aria-label={`${what} ${r.ref ?? ''}, ${party}`} data-testid="approval-review" className={full
      ? 'fixed inset-0 z-[110] flex flex-col bg-bg pt-[env(safe-area-inset-top)]'
      : 'flex h-full min-h-0 flex-col overflow-hidden rounded-card border border-border bg-surface shadow-card'}>
      {/* on a laptop the list beside it says whose it is, so nothing is repeated here; a phone shows one at a time and needs it once */}
      {full && (
        <header className="border-b border-border py-1.5 pl-2 pr-3">
          <div className="flex items-center gap-1">
            <button type="button" onClick={onClose} aria-label="Back to the list" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-btn text-text hover:bg-accent-tint"><ArrowLeft size={20} /></button>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-semibold text-text">{party}</p>
              <p className="truncate text-fs-caption text-text-muted">{line}</p>
            </div>
            <p data-testid="approval-total" className="shrink-0 text-[16px] font-bold tabular-nums text-text">{end}</p>
          </div>
          <button type="button" onClick={() => setMore((v) => !v)} aria-expanded={more} className="flex min-h-9 w-full items-center justify-between gap-2 pl-2 text-left">
            <ApprovalSteps r={r} />
            <span className="flex shrink-0 items-center gap-1 text-fs-caption font-semibold text-accent">{said > 0 && !more && <><MessageSquare size={14} aria-hidden="true" />{said}<span className="sr-only"> comment{said === 1 ? '' : 's'}</span></>}<ChevronDown size={16} className={`text-text-muted transition-transform ${more ? 'rotate-180' : ''}`} aria-hidden="true" /></span>
            <span className="sr-only">{more ? 'Hide' : 'Show'} who said what</span>
          </button>
          {more && <div className="max-h-[30vh] overflow-y-auto pb-1 pl-2 pt-2"><ApprovalNotes r={r} /></div>}
        </header>
      )}

      {/* Siddharth, 23 Dec: "minimise the side tab showing lists of invoices when i use side by side" */}
      {wide && !full && (
        <div className="flex items-center gap-4 border-b border-border px-3 py-1.5" data-testid="approval-wide">
          <button type="button" onClick={() => onWide?.(false)} className="flex min-h-9 shrink-0 items-center gap-1.5 rounded-btn border border-border px-3 text-fs-table font-semibold text-text hover:bg-accent-tint"><PanelLeftOpen size={16} aria-hidden="true" />Show list</button>
          <p className="min-w-0 truncate text-fs-table text-text-muted"><b className="font-semibold text-text">{party}</b> · {line}</p>
          <ApprovalSteps r={r} className="ml-auto shrink-0 max-xl:hidden" />
          <p className="shrink-0 font-bold tabular-nums text-text max-xl:ml-auto">{end}</p>
        </div>
      )}
      {children}
      <footer className="shrink-0 space-y-2 border-t border-border bg-surface px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2.5 md:px-5 md:pb-4">{footer}</footer>
    </section>
  )
}

/** The comment, Reject and Approve, in the same places for every document. */
export function DecideBar({ comment, onComment, busy, onReject, onApprove, blocked, busyWhy = 'One moment', label = 'Comment, optional', placeholder = 'Add a comment (optional)', extra, grey = false, rejecting, who }: {
  comment: string; onComment: (v: string) => void; busy: 'yes' | 'no' | string | null; onReject: () => void; onApprove: () => void; /** why it cannot be approved yet, in words */ blocked: string | null; busyWhy?: string
  label?: string; placeholder?: string; /** one more button before the two */ extra?: ReactNode; /** Approve also looks switched off while it is blocked */ grey?: boolean; /** whose approval it is, picked inside the Approve button */ who?: ApproveWho
  /** a rejection cannot be taken back: the words shown for the second press, in place. Without it one press rejects (the BL asks for a comment instead) */ rejecting?: ReactNode
}) {
  const settled = useSettled()
  const [sure, setSure] = useState(false)
  // the button itself lets no second press through within 0.7 s, so a double click never answers its own question
  const reject = () => { if (rejecting && !sure) { setSure(true); return } onReject() }
  const wait = 'One moment, this one has just opened'
  return (
    <div onKeyDown={(e) => { if (e.key === 'Escape' && sure) { e.stopPropagation(); setSure(false) } }}>
    {sure && <p role="status" data-testid="approval-sure" className="mb-2 flex items-start gap-1.5 text-fs-body text-text"><AlertTriangle size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" /><span className="min-w-0">{rejecting} <button type="button" className="ml-1 min-h-6 font-semibold text-link hover:underline" onClick={() => setSure(false)}>Do not reject</button></span></p>}
    <div className="space-y-2 lg:flex lg:items-stretch lg:gap-2.5 lg:space-y-0">
      {/* 16 px text: an iPhone zooms the whole page into any smaller box */}
      <textarea value={comment} onChange={(e) => onComment(e.target.value)} rows={1} maxLength={1000} aria-label={label} placeholder={placeholder}
        className="block w-full min-w-0 resize-none lg:flex-1 rounded-input border border-border bg-surface px-3 py-2.5 text-[16px] leading-snug text-text focus:border-accent focus:outline-none" data-testid="approval-comment" />
      <div className={`flex gap-2.5 ${extra ? 'lg:w-[420px]' : 'lg:w-[300px]'} lg:shrink-0`}>
        {extra}
        <Button variant="secondary" className={`${BIG_BUTTON} min-w-0 !border-danger ${sure ? '!bg-danger !text-white' : '!text-danger'}`} disabled={!!busy || !settled} why={busy ? 'One moment' : wait} onClick={reject} data-testid="approval-reject">{busy === 'no' ? 'Rejecting…' : sure ? 'Yes, reject' : 'Reject'}</Button>
        {who ? <ApproveAs who={who} busy={busy} blocked={blocked ?? (settled ? null : wait)} onApprove={onApprove} /> : <Button className={`${BIG_BUTTON} ${grey ? 'disabled:opacity-50' : ''}`} disabled={!!busy || !!blocked || !settled} why={blocked ?? (settled ? busyWhy : wait)} onClick={onApprove} data-testid="approval-approve">{busy === 'yes' ? 'Approving…' : 'Approve'}</Button>}
      </div>
    </div>
    </div>
  )
}

/** Approve with a list inside it: whose approval is given. The main part approves; the arrow opens the names. */
export interface ApproveWho { value: number; onPick: (v: number) => void; options: { value: number; name: string; /** why it cannot be picked */ note: string; off: boolean }[] }
function ApproveAs({ who, busy, blocked, onApprove }: { who: ApproveWho; busy: string | null; blocked: string | null; onApprove: () => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const now = who.options.find((o) => o.value === who.value && !o.off)
  useEffect(() => {
    if (!open) return
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); box.current?.querySelector<HTMLElement>('[aria-haspopup]')?.focus() } }
    document.addEventListener('pointerdown', out); document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', key, true) }
  }, [open])
  return (
    <div ref={box} className="relative flex min-w-0 flex-[1.4]">
      <Button className="min-h-12 min-w-0 flex-1 justify-center !rounded-r-none !px-2 !text-[15px] font-semibold" disabled={!!busy || (!!now && !!blocked)} why={blocked ?? 'One moment'} onClick={() => (now ? onApprove() : setOpen(true))} data-testid="approval-approve">
        <span className="flex min-w-0 flex-col items-center leading-tight"><span>{busy === 'yes' ? 'Approving…' : 'Approve'}</span><span className="max-w-full truncate text-[12px] font-medium" data-testid="approval-as">{now ? now.name : 'Choose name'}</span></span>
      </Button>
      <Button className="min-h-12 shrink-0 justify-center !rounded-l-none !px-3 shadow-[inset_1px_0_0_rgba(255,255,255,0.35)]" disabled={!!busy} why="One moment" onClick={() => setOpen((v) => !v)} aria-label="Whose approval" aria-haspopup="true" aria-expanded={open} data-testid="approval-who"><ChevronDown size={18} className={`transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" /></Button>
      {open && (
        <ul aria-label="Whose approval" className="absolute bottom-full right-0 z-10 mb-2 w-72 overflow-hidden rounded-card border border-border bg-surface py-1 shadow-card" data-testid="approval-who-list">
          {who.options.map((o) => (
            <li key={o.value}><button type="button" disabled={o.off} aria-pressed={o === now} onClick={() => { who.onPick(o.value); setOpen(false) }} className="flex min-h-11 w-full items-center justify-between gap-3 px-3.5 text-left text-[15px] font-medium text-text enabled:hover:bg-accent-tint disabled:text-text-muted">
              <span className="whitespace-nowrap">{o.name}</span>{o.note ? <span className="whitespace-nowrap text-fs-caption font-normal text-text-muted">{o.note}</span> : o === now && <Check size={17} className="shrink-0 text-accent" aria-hidden="true" />}
            </button></li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Above the document: what is wrong, open at once; or one quiet line when nothing is. */
export function CheckFold({ label, n, bad, good, open, onOpen, testId, children }: { label: string; n: number; bad: string; good: string; open: boolean; onOpen: (v: boolean) => void; testId: string; children: ReactNode }) {
  return (
    <section aria-label={label} data-testid={testId} className={`flex min-h-11 flex-col border-b border-border px-3 md:px-5 ${n ? 'bg-ers' : ''}`}>
      <button type="button" onClick={() => onOpen(!open)} aria-expanded={open} className="flex min-h-11 w-full shrink-0 items-center gap-2 text-left text-[14px]">
        {n ? <AlertTriangle size={17} className="shrink-0 text-danger" aria-hidden="true" /> : <CheckCircle2 size={17} className="shrink-0 text-ok" aria-hidden="true" />}
        <span className={`min-w-0 flex-1 font-semibold ${n ? 'text-danger' : 'text-text'}`}>{n ? bad : good}</span>
        <ChevronDown size={17} aria-hidden="true" className={`shrink-0 text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="max-h-[32vh] min-h-0 space-y-2.5 overflow-y-auto pb-3">{children}</div>}
    </section>
  )
}

/** On something that was sent before: what is different this time, old and new. */
export function ChangesFold({ list, at }: { list: Change[]; at: string }) {
  const [open, setOpen] = useState(() => window.innerWidth >= 1024 && !lowScreen()) // closed on a phone, where the document needs the room; the count shows
  const n = list.length
  return (
    <section aria-label="What changed since it was last sent" data-testid="approval-changes" className="flex min-h-11 flex-col border-b border-border px-3 md:px-5">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-11 w-full shrink-0 items-center gap-2 text-left text-[14px]">
        <GitCompare size={17} className="shrink-0 text-accent" aria-hidden="true" />
        <span className="min-w-0 flex-1 font-semibold text-text">{n ? `${n} change${n === 1 ? '' : 's'} since it was sent on ${fmtDayTime(at)}` : `Sent again with no change since ${fmtDayTime(at)}`}</span>
        {n > 0 && <ChevronDown size={17} aria-hidden="true" className={`shrink-0 text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} />}
      </button>
      {open && n > 0 && (
        <ul className="max-h-[28vh] min-h-0 space-y-1.5 overflow-y-auto pb-3 text-[14px] leading-snug">
          {list.map((c, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="min-w-0 break-words font-medium text-text">{c.what}</span>
              <span className="min-w-0 break-words text-text-muted">{c.was == null ? 'Not there before' : <s>{c.was}</s>}</span>
              <ArrowRight size={13} className="shrink-0 self-center text-text-muted" aria-label="to" />
              <b className={`min-w-0 break-words font-semibold ${c.now == null ? 'text-danger' : 'text-text'}`}>{c.now ?? 'Removed'}</b>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
