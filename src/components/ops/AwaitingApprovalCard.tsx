import { useShowAll } from '../../lib/exportAll'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Chip } from '../rks-booking/ui'
import { fmtDayTime } from '../ui/format'
import { ApprovalSteps } from '../invoicing/ApprovalSteps'
import { APPROVALS_PATH, approvalList, requestTotal, stateLine, toRedo, waitingLine, type ApprovalRequest } from '../../lib/invoiceApprovals'
import { useOpsRole } from './role'
import { Card } from './ui'
import { plural } from './format'

/**
 * Invoices awaiting approval, for the person who makes them (Siddharth, 22 Dec: "invoices that are awaiting approval need a tab for Sudarshan sir to
 * know, make a card and put it in his home screen"). The invoices that were sent for approval and are still Waiting on someone else, oldest first,
 * with who each one waits for. Reading only; the invoice itself opens on Invoicing > Invoice approvals. A login that may not open the approvals
 * (the database refuses) or a company without them gets no card at all.
 * Siddharth, 23 Dec: "when it is rejected, approved or commented on, show it": the maker's card also keeps what
 * came back, with each checker's decision and the comments. 24 Dec: "remove invoices from this list once approved by all 3", so an approved one leaves.
 */

/** `own`: also what waits for this person's own yes, for a Home whose card would else say that none is waiting (Kinetic, 26 Dec). */
export function useAwaitingApprovals(on: boolean, own = false): ApprovalRequest[] | null | undefined {
  // staff also keep their own invoices that came back (rejected or changed) until they send them again
  const staff = !useOpsRole().admin
  const [rows, setRows] = useState<ApprovalRequest[] | null | undefined>(undefined)
  useEffect(() => {
    if (!on) return
    let live = true
    // F202: a login that may not see the approvals was refused every minute all day; one refusal is enough
    let refused = false
    const read = () => {
      if (refused || document.visibilityState !== 'visible') return
      void approvalList().then((r) => { if (r.error && /cannot open/i.test(r.error)) refused = true; if (live) setRows((was) => (r.error ? (/cannot open|does not exist|schema cache|could not find/i.test(r.error) ? null : was) : r.rows.filter((x) => (x.status === 'Waiting' || (staff && x.sent_by_me && toRedo(x))) && x.latest && (own || !x.for_me)))) }, () => undefined)
    }
    read()
    const t = setInterval(read, 60_000)
    document.addEventListener('visibilitychange', read)
    return () => { live = false; clearInterval(t); document.removeEventListener('visibilitychange', read) }
  }, [on, staff, own])
  return on ? rows : null
}

export function AwaitingApprovalCard({ rows, className = '' }: { rows: ApprovalRequest[] | undefined; className?: string }) {
  const shown = (rows ?? []).slice(0, 6)
  // Siddharth, 22 Dec: staff get "Invoices yet to be approved"; each opens the invoice itself, as they have no approvals list
  const { admin } = useOpsRole()
  const to = (r: ApprovalRequest) => admin || (!r.ff_id && r.booking) ? `${APPROVALS_PATH}?open=${r.id}` : !r.ff_id ? `/accounts?invoice=${r.invoice_id}` : `/freight/${r.ff_id}?tab=invoicing&invoice=${r.invoice_id}`
  return (
    <Card title={admin ? 'Invoices awaiting approval' : 'Invoices yet to be approved'} className={className} right={admin ? <Link className="ops-link" to={APPROVALS_PATH}>Open</Link> : undefined}>
      <div className="rkc-pad" data-testid="home-awaiting-approval">
        <p className="text-[28px] font-bold leading-tight tabular-nums text-text">{rows === undefined ? '–' : rows.length}</p>
        {rows && rows.length === 0 && <p className="text-[12.5px] text-text-muted">No invoice is waiting for approval.</p>}
        {rows && rows.length > 0 && <ul className="mt-2 divide-y divide-border">
          {shown.map((r) => <li key={r.id}>
            <Link to={to(r)} className="flex items-baseline justify-between gap-3 py-2 text-[13px]">
              <span className="min-w-0"><b className="block truncate text-text">{r.ref || r.doc_kind}</b><span className="block truncate text-text-muted">{r.party || 'No customer'} · {r.status === 'Waiting' ? (r.for_me ? stateLine(r) : waitingLine(r)) : <span className="text-danger">{stateLine(r)}, send it again</span>}</span></span>
              <span className="shrink-0 tabular-nums text-text"><span className="text-text-muted">{r.currency}</span> {requestTotal(r)}</span>
            </Link>
          </li>)}
        </ul>}
        {rows && rows.length > shown.length && <p className="pt-2 text-[12.5px] text-text-muted">and {plural(rows.length - shown.length, 'more invoice')}</p>}
      </div>
    </Card>
  )
}

/** The maker's own card, at the top of their Home: every invoice they sent that is not approved yet, what each checker decided and every comment. */
export function MyApprovalsCard({ rows }: { rows: ApprovalRequest[] }) {
  const back = rows.filter((r) => r.status !== 'Waiting' && r.status !== 'Approved'), waiting = rows.filter((r) => r.status === 'Waiting')
  const list = [...back, ...waiting]
  const [all, setAll] = useShowAll()
  const count = [back.length && `${back.length} came back`, waiting.length && `${waiting.length} pending`].filter(Boolean).join(' · ')
  const open = (r: ApprovalRequest) => (r.ff_id ? `/freight/${r.ff_id}?tab=invoicing&invoice=${r.invoice_id}` : `/accounts?invoice=${r.invoice_id}`)
  return (
    <Card title="Invoices pending for approval" right={<span className="text-[12.5px] text-text-muted">{count}</span>}>
      <ul className="divide-y divide-border" data-testid="home-my-approvals">
        {(all ? list : list.slice(0, 5)).map((r) => {
          const state = r.status === 'Waiting' ? 'Pending' : r.status === 'Changed' ? 'Changed, send again' : 'Rejected, send again'
          const said = [...r.people.filter((p) => p.comment).map((p) => ({ name: p.name, what: p.decision === 'Rejected' ? 'rejected' : 'approved', comment: p.comment!, at: p.at ?? '' })),
            ...(r.comments ?? []).map((c) => ({ ...c, what: 'commented' }))].sort((a, b) => a.at.localeCompare(b.at))
          return (
            <li key={r.id}>
              <Link to={open(r)} className="block px-4 py-2.5 text-[13px] text-inherit no-underline hover:bg-accent-tint">
                <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0"><b className="text-text">{r.ref || r.doc_kind}</b> <span className="text-text-muted">{[r.party || 'No customer', r.booking].filter(Boolean).join(' · ')}</span></span>
                  <span className="flex shrink-0 items-center gap-2.5"><span className="tabular-nums text-text"><span className="text-text-muted">{r.currency}</span> {requestTotal(r)}</span>
                    <Chip kind={r.status === 'Waiting' ? 'customs' : 'hold'}>{state}</Chip></span>
                </span>
                <span className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1"><ApprovalSteps r={r} /><span className="text-[12px] text-text-muted">{r.closed_at && r.status !== 'Waiting' ? fmtDayTime(r.closed_at) : `sent ${fmtDayTime(r.sent_at)}`}</span></span>
                {said.map((c, i) => <span key={i} className="mt-1 block text-text-2"><b className={`font-semibold ${c.what === 'rejected' ? 'text-danger' : 'text-text'}`}>{c.name} {c.what}:</b> “{c.comment}”</span>)}
              </Link>
            </li>
          )
        })}
      </ul>
      {list.length > 5 && <button type="button" onClick={() => setAll((v) => !v)} className="min-h-10 px-4 text-[13px] font-semibold text-link hover:underline">{all ? 'Show fewer' : `Show all ${list.length}`}</button>}
    </Card>
  )
}
