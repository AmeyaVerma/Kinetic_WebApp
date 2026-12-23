import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { APPROVALS_PATH, approvalList, requestTotal, stateLine, toRedo, waitingLine, type ApprovalRequest } from '../../lib/invoiceApprovals'
import { useOpsRole } from './role'
import { Card } from './ui'
import { plural } from './format'

/**
 * Invoices awaiting approval, for the person who makes them (Siddharth, 22 Dec: "invoices that are awaiting approval need a tab for Sudarshan sir to
 * know, make a card and put it in his home screen"). The invoices that were sent for approval and are still Waiting on someone else, oldest first,
 * with who each one waits for. Reading only; the invoice itself opens on Invoicing > Invoice approvals. A login that may not open the approvals
 * (the database refuses) or a company without them gets no card at all.
 */
export function useAwaitingApprovals(on: boolean): ApprovalRequest[] | null | undefined {
  // staff also keep their own invoices that came back (rejected or changed) until they send them again
  const staff = !useOpsRole().admin
  const [rows, setRows] = useState<ApprovalRequest[] | null | undefined>(undefined)
  useEffect(() => {
    if (!on) return
    let live = true
    const read = () => {
      if (document.visibilityState !== 'visible') return
      void approvalList().then((r) => { if (live) setRows(r.error ? null : r.rows.filter((x) => (x.status === 'Waiting' || (staff && x.sent_by_me && toRedo(x))) && x.latest && !x.for_me)) }, () => { if (live) setRows(null) })
    }
    read()
    const t = setInterval(read, 60_000)
    document.addEventListener('visibilitychange', read)
    return () => { live = false; clearInterval(t); document.removeEventListener('visibilitychange', read) }
  }, [on, staff])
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
              <span className="min-w-0"><b className="block truncate text-text">{r.ref || r.doc_kind}</b><span className="block truncate text-text-muted">{r.party || 'No customer'} · {r.status === 'Waiting' ? waitingLine(r) : <span className="text-danger">{stateLine(r)}, send it again</span>}</span></span>
              <span className="shrink-0 tabular-nums text-text"><span className="text-text-muted">{r.currency}</span> {requestTotal(r)}</span>
            </Link>
          </li>)}
        </ul>}
        {rows && rows.length > shown.length && <p className="pt-2 text-[12.5px] text-text-muted">and {plural(rows.length - shown.length, 'more invoice')}</p>}
      </div>
    </Card>
  )
}
