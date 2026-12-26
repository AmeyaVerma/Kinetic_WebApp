import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle2 } from 'lucide-react'
import { PageHeader } from '../../components/ui/PageHeader'
import { Card } from '../../components/ui/Card'
import { Tabs } from '../../components/ui/Tabs'
import { Loading } from '../../components/ui/Loading'
import { EmptyState } from '../../components/ui/EmptyState'
import { ApprovalNotes, ApprovalSteps } from '../../components/invoicing/ApprovalSteps'
import { ApprovalReview } from '../../components/invoicing/ApprovalReview'
import { CreditNotesForDoCard } from '../../components/invoicing/CreditNoteYes'
import { KycRequestsCard } from '../../components/kyc/KycBlock'
import { useWideReview } from './useWideReview'
import { useApprovalPlay, type RowPlay } from './useApprovalPlay'
import type { ApprovalPlay } from '../../lib/doneMotion'
import { useBackState } from '../../lib/backState'
import { fmtDayTime } from '../../components/ui/format'
import { approvalList, canPreApprove, requestTotal, stateLine, toRedo, useApprovalSetup, type ApprovalRequest } from '../../lib/invoiceApprovals'

/**
 * Invoice approvals (RKS, Siddharth 22 Dec: "you can make a approval invoice screen for all 3 of us"). One screen for Seema, Siddharth and
 * Capt. Khurana, and for Sudarshan, who sees where his invoices are and which came back. Tap a request: the invoice PDF opens with
 * Approve, Reject and a comment. On a phone it fills the screen; on a laptop it opens beside the list.
 */
type Tab = 'you' | 'waiting' | 'done'
const needsYou = (r: ApprovalRequest) => r.for_me || canPreApprove(r) || (r.sent_by_me && toRedo(r))
const PHONE = '(max-width: 1023px)'
function usePhone() {
  const [p, setP] = useState(() => window.matchMedia(PHONE).matches)
  useEffect(() => { const m = window.matchMedia(PHONE); const f = () => setP(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [])
  return p
}

export function InvoiceApprovalsPage() {
  const [rows, setRows] = useState<ApprovalRequest[] | null>(null)
  const [err, setErr] = useState('')
  const [said, setSaid] = useState('')
  const [tab, setTab] = useBackState<Tab>('invapproval.tab', 'you')
  const [sp, setSp] = useSearchParams()
  const setup = useApprovalSetup()
  const phone = usePhone()
  const openId = sp.get('open')

  const load = useCallback(async (withRows?: (list: ApprovalRequest[]) => void) => {
    const { rows: list, error } = await approvalList()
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

  const by = useMemo(() => {
    const all = rows ?? []
    const you = all.filter(needsYou)
    const waiting = all.filter((r) => r.status === 'Waiting' && !r.for_me && !canPreApprove(r))
    return { you, waiting, done: all.filter((r) => !you.includes(r) && r.status !== 'Waiting' && r.latest) }
  }, [rows])
  const open = useMemo(() => (rows ?? []).find((r) => r.id === openId) ?? null, [rows, openId])
  // a laptop always has one invoice open beside the list: the one picked, else the first that needs this person
  const beside = phone ? null : open ?? by[tab][0] ?? null

  const { wide, onWide, panel } = useWideReview(beside?.id)

  // the open invoice is a step in the browser's history, so Back on a phone closes it and stays on the list
  const nav = useNavigate()
  const stepped = useRef(false)
  const show = (r: ApprovalRequest) => { setSaid(''); stepped.current = phone && !openId; setSp({ open: r.id }, { replace: !stepped.current }) }
  const close = () => { if (stepped.current) { stepped.current = false; nav(-1) } else setSp({}, { replace: true }) }
  const row = useApprovalPlay()
  const done = async (r: ApprovalRequest, line: string, play?: ApprovalPlay, sheet?: () => void) => {
    const at = by[tab].findIndex((x) => x.id === r.id)
    let plays = false
    setSaid(line); close(); await load(play && ((list) => { plays = row.start(tab, at, r, list, play, sheet) })); if (!plays) sheet?.(); window.scrollTo({ top: 0 })
  }

  // while an invoice fills the phone screen the page behind does not scroll
  const covers = phone && !!open
  useEffect(() => {
    if (!covers) return
    const was = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = was }
  }, [covers])

  const list = row.rowsOf(tab, by[tab])
  const empty: Record<Tab, [string, string]> = {
    you: ['Nothing needs you', 'An invoice shows here when it is your turn to approve it, or when one you sent comes back.'],
    waiting: ['Nothing is waiting for anyone else', 'Invoices with another approver show here until they decide.'],
    done: ['No decisions yet', 'Approved and rejected invoices are kept here with the comments.'],
  }
  return (
    <div className="space-y-4">
      <PageHeader title="Invoice approvals" subtitle={setup ? `Proformas only. ${setup.people.slice(0, -1).join(' and ')} check in any order, then ${setup.people[setup.people.length - 1]} decides.` : 'Proformas only.'} />
      {said && <p role="status" data-testid="approval-said" className="m-drop flex items-start gap-2 rounded-card border border-border bg-surface px-4 py-3 text-fs-body font-medium text-text shadow-card"><CheckCircle2 size={18} className="mt-px shrink-0 text-ok" aria-hidden="true" />{said}</p>}
      <KycRequestsCard />
      <CreditNotesForDoCard />
      <Tabs tabs={[{ key: 'you', label: 'Needs you', badge: by.you.length }, { key: 'waiting', label: 'With others', badge: by.waiting.length }, { key: 'done', label: 'Done' }]} active={tab} onChange={(k) => { setTab(k as Tab); if (openId) close() }} />
      {rows === null ? <div className="py-16"><Loading /></div>
        : err ? <Card className="p-5"><p role="alert" className="text-fs-body text-danger">{/could not find|does not exist|schema cache/i.test(err) ? 'Invoice approvals are not switched on yet.' : err}</p></Card>
          : (
            <div className={`grid grid-cols-1 gap-4 lg:items-start ${wide ? '' : 'lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]'}`}>
              <Card className={`overflow-hidden ${wide ? 'lg:hidden' : ''}`}>
                {list.length === 0 ? <EmptyState title={empty[tab][0]} hint={empty[tab][1]} /> : (
                  <ul ref={row.box} tabIndex={0} aria-label="Invoices" className="divide-y divide-[color:var(--row-line)] lg:max-h-[calc(100vh-13rem)] lg:overflow-y-auto" data-testid="approval-list">
                    {list.map(({ r, play }) => <ApprovalRow key={r.id} r={r} play={play} on={!play && !phone && beside?.id === r.id} onOpen={() => show(r)} />)}
                  </ul>
                )}
              </Card>
              {beside && <div ref={panel} className={`sticky top-4 hidden min-h-[520px] scroll-mt-2 lg:block ${wide ? 'h-[calc(100vh-1.5rem)]' : 'h-[calc(100vh-7rem)]'}`}><ApprovalReview key={beside.id} r={beside} wide={wide} onWide={onWide} full={false} onClose={close} onDone={(...a) => void done(beside, ...a)} /></div>}
            </div>
          )}
      {/* drawn on the page itself, not inside a card, so nothing around it can cut it off on a phone */}
      {covers && open && createPortal(<ApprovalReview key={open.id} r={open} full onClose={close} onDone={(...a) => void done(open, ...a)} />, document.body)}
    </div>
  )
}

/** The one place that says whose invoice it is, how much, who has checked it and what was said; the open row shows all of it (Siddharth, 23 Dec: "you
    dont have to mention details twice"). Also the list of Capt. Khurana's Invoicing (SimpleInvoicingPage). */
export function ApprovalRow({ r, on, play, onOpen }: { r: ApprovalRequest; on: boolean; /** just approved here: on its way out of the list */ play?: RowPlay; onOpen: () => void }) {
  const bad = r.status === 'Rejected' || (r.status === 'Changed' && r.latest) || !!r.final_error
  return (
    <li data-slide={r.id} className={on ? 'bg-accent-tint shadow-[inset_3px_0_0_var(--accent)]' : play?.leaving ? 'dm-leave' : ''}>
      <button type="button" onClick={onOpen} aria-current={on ? 'true' : undefined} data-testid="approval-row" className={`block w-full px-4 py-3.5 text-left transition-colors ${on ? 'pb-2.5' : 'hover:bg-surface-head'}`}>
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-[15px] font-semibold text-text">{r.party ?? 'Customer'}</span>
          <span className="shrink-0 text-[15px] font-semibold tabular-nums text-text"><span className="text-fs-caption text-text-muted">{r.currency}</span> {requestTotal(r)}</span>
        </span>
        <span className="mt-0.5 block truncate text-fs-table text-text-muted">{r.doc_kind} {r.ref}{r.booking ? ` · ${r.booking}` : ''}</span>
        <span className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <ApprovalSteps r={r} play={play} />
          <span className={`text-fs-caption font-semibold ${bad ? 'text-danger' : r.status === 'Approved' ? 'text-ok' : 'text-text-muted'}`}>{r.status !== 'Waiting' ? stateLine(r) : on ? '' : fmtDayTime(r.sent_at)}</span>
        </span>
      </button>
      {on && <div className="max-h-[30vh] overflow-y-auto px-4 pb-3.5" data-testid="approval-row-notes"><ApprovalNotes r={r} /></div>}
    </li>
  )
}
