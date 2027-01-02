import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle2 } from 'lucide-react'
import { PageHeader } from '../ui/PageHeader'
import { Card } from '../ui/Card'
import { Tabs } from '../ui/Tabs'
import { Loading } from '../ui/Loading'
import { EmptyState } from '../ui/EmptyState'
import { useFlow, useRoom } from './useRoom'
import './flow.css'
import { useWideReview } from '../../pages/rks/useWideReview'
import { useApprovalPlay, type RowPlay } from '../../pages/rks/useApprovalPlay'
import type { ApprovalPlay } from '../../lib/doneMotion'
import { useBackState } from '../../lib/backState'
import type { ApprovalBase } from '../../lib/invoiceApprovals'

/**
 * The approvals screen itself, taken out of Invoice approvals (26 Dec: "make sure the BL approval screen is like the invoice approval screen"), so that both are the same thing: three lists,
 * the list on the left, the document beside it, the whole screen on a phone, the wide view, the line that is said after deciding, and the row on its way out.
 */
const PHONE = '(max-width: 1023px)'
function usePhone() {
  const [p, setP] = useState(() => window.matchMedia(PHONE).matches)
  useEffect(() => { const m = window.matchMedia(PHONE); const f = () => setP(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [])
  return p
}
export type BoardTab = 'you' | 'waiting' | 'done'
export type DoneFn = (line: string, play?: ApprovalPlay, sheet?: () => void, /** more can be decided on it: it stays open */ stay?: boolean) => void
export interface ReviewProps<T> { r: T; full: boolean; wide: boolean; onWide?: (on: boolean) => void; onClose: () => void; onDone: DoneFn; /** says something more after the decision, in the place of the line that was said */ onSay: (line: string) => void }

export function ApprovalBoard<T extends ApprovalBase>({ title, subtitle, name, listLabel, read, split, find, missing, empty, problem, above, row: drawRow, review, flow = false }: {
  title: string; subtitle: string; /** the document at its full length on the page (flow.css) */ flow?: boolean; /** keeps the open list when coming back */ name: string; listLabel: string
  read: () => Promise<{ rows: T[]; error: string | null }>; split: (rows: T[]) => Record<BoardTab, T[]>; empty: Record<BoardTab, [string, string]>
  /** what an address names, when that is more than the id of a request */ find?: (rows: T[], id: string) => T | null; /** said when the address names something that is not in the lists */ missing?: string
  /** the words for a list that could not be read */ problem: (error: string) => string; above?: ReactNode
  row: (p: { r: T; on: boolean; play?: RowPlay; onOpen: () => void }) => ReactNode; review: (p: ReviewProps<T>) => ReactNode
}) {
  const [rows, setRows] = useState<T[] | null>(null)
  const [err, setErr] = useState('')
  const [said, setSaid] = useState('')
  const [tab, setTab] = useBackState<BoardTab>(name, 'you')
  const [sp, setSp] = useSearchParams()
  const phone = usePhone()
  const openId = sp.get('open')
  const reading = useRef(read), splitting = useRef(split), finding = useRef(find)
  reading.current = read; splitting.current = split; finding.current = find

  const load = useCallback(async (withRows?: (list: T[]) => void) => {
    const { rows: list, error } = await reading.current()
    setErr(error ?? ''); setRows(list)
    if (!error) withRows?.(list)
    return list
  }, [])
  useEffect(() => {
    void load()
    const again = () => { if (document.visibilityState === 'visible') void load() }
    const t = setInterval(again, 60_000)
    document.addEventListener('visibilitychange', again)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', again) }
  }, [load])

  const by = useMemo(() => splitting.current(rows ?? []), [rows])
  const open = useMemo(() => (openId && finding.current ? finding.current(rows ?? [], openId) : (rows ?? []).find((r) => r.id === openId)) ?? null, [rows, openId])
  // a laptop always has one open beside the list: the one picked, else the first that needs this person
  const beside = phone ? null : open ?? by[tab][0] ?? null

  const { wide, onWide, panel } = useWideReview(beside?.id)
  const room = useRoom()
  useFlow(panel, beside?.id, flow && !wide)

  // the open one is a step in the browser's history, so Back on a phone closes it and stays on the list
  const nav = useNavigate()
  const stepped = useRef(false)
  const show = (r: T) => { setSaid(''); stepped.current = phone && !openId; setSp({ open: r.id }, { replace: !stepped.current }) }
  const close = () => { if (stepped.current) { stepped.current = false; nav(-1) } else setSp({}, { replace: true }) }
  const row = useApprovalPlay<T>()
  const done = async (r: T, line: string, play?: ApprovalPlay, sheet?: () => void, stay?: boolean) => {
    if (stay) { setSaid(line); if (!openId) setSp({ open: r.id }, { replace: true }); await load(); return }
    const at = by[tab].findIndex((x) => x.id === r.id)
    let plays = false
    setSaid(line); close(); await load(play && ((list) => { plays = row.start(tab, at, r, list, play, sheet) })); if (!plays) sheet?.(); window.scrollTo({ top: 0 })
  }

  // while one fills the phone screen the page behind does not scroll
  const covers = phone && !!open
  useEffect(() => {
    if (!covers) return
    const was = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = was }
  }, [covers])

  const list = row.rowsOf(tab, by[tab])
  return (
    <div className="space-y-4">
      <PageHeader title={title} subtitle={subtitle} />
      {said && <p role="status" data-testid="approval-said" className="m-drop flex items-start gap-2 rounded-card border border-border bg-surface px-4 py-3 text-fs-body font-medium text-text shadow-card"><CheckCircle2 size={18} className="mt-px shrink-0 text-ok" aria-hidden="true" />{said}</p>}
      {above}
      {missing && openId && rows && !err && !open && !said && <p role="status" className="rounded-card border border-border bg-surface px-4 py-3 text-fs-body text-text">{missing}</p>}
      <Tabs tabs={[{ key: 'you', label: 'Needs you', badge: by.you.length }, { key: 'waiting', label: 'With others', badge: by.waiting.length }, { key: 'done', label: 'Done' }]} active={tab} onChange={(k) => { setTab(k as BoardTab); if (openId) close() }} />
      {rows === null ? <div className="py-16"><Loading /></div>
        : err ? <Card className="p-5"><p role="alert" className="text-fs-body text-danger">{problem(err)}</p></Card>
          : (
            <div ref={room} className={`grid grid-cols-1 gap-4 lg:items-start ${wide ? '' : 'lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]'}`}>
              <Card className={`overflow-hidden ${wide ? 'lg:hidden' : ''}`}>
                {list.length === 0 ? <EmptyState title={empty[tab][0]} hint={empty[tab][1]} /> : (
                  <ul ref={row.box} tabIndex={0} aria-label={listLabel} className="divide-y divide-[color:var(--row-line)] lg:max-h-[var(--room,calc(100vh-13rem))] lg:overflow-y-auto" data-testid="approval-list">
                    {list.map(({ r, play }) => drawRow({ r, play, on: !play && !phone && beside?.id === r.id, onOpen: () => show(r) }))}
                  </ul>
                )}
              </Card>
              {beside && <div ref={panel} className={`sticky top-4 hidden scroll-mt-2 lg:block ${wide ? 'h-[calc(100vh-1.5rem)] min-h-[380px]' : flow ? 'rv-flow' : 'h-[var(--room,calc(100vh-16rem))]'}`}>{review({ r: beside, wide, onWide, full: false, onClose: close, onDone: (...a) => void done(beside, ...a), onSay: setSaid })}</div>}
            </div>
          )}
      {/* drawn on the page itself, not inside a card, so nothing around it can cut it off on a phone */}
      {covers && open && createPortal(review({ r: open, full: true, wide: false, onClose: close, onDone: (...a) => void done(open, ...a), onSay: setSaid }), document.body)}
    </div>
  )
}

/** One line of the list: whose it is and what it is, who decides, and where it stands; the open one shows what was said too. */
export function ApprovalRowShell({ r, on, play, onOpen, party, end, line, more, steps, state, bad, good, notes }: {
  r: { id: string }; on: boolean; play?: RowPlay; onOpen: () => void; party: string; /** at the right of the name */ end: ReactNode; line: ReactNode; /** one more line under it */ more?: string
  steps: ReactNode; state: ReactNode; bad: boolean; good: boolean; notes: ReactNode
}) {
  return (
    <li data-slide={r.id} className={on ? 'bg-accent-tint shadow-[inset_3px_0_0_var(--accent)]' : play?.leaving ? 'dm-leave' : ''}>
      <button type="button" onClick={onOpen} aria-current={on ? 'true' : undefined} data-testid="approval-row" className={`block w-full px-4 py-3.5 text-left transition-colors ${on ? 'pb-2.5' : 'hover:bg-surface-head'}`}>
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-[15px] font-semibold text-text">{party}</span>
          <span className="shrink-0 text-[15px] font-semibold tabular-nums text-text">{end}</span>
        </span>
        <span className="mt-0.5 block truncate text-fs-table text-text-muted">{line}</span>
        {more && <span className="mt-0.5 block truncate text-fs-table text-text-muted">{more}</span>}
        <span className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          {steps}
          <span className={`text-fs-caption font-semibold ${bad ? 'text-danger' : good ? 'text-ok' : 'text-text-muted'}`}>{state}</span>
        </span>
      </button>
      {on && <div className="max-h-[30vh] overflow-y-auto px-4 pb-3.5" data-testid="approval-row-notes">{notes}</div>}
    </li>
  )
}
