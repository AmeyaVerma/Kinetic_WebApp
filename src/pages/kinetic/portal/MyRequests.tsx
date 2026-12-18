import { useCallback, useEffect, useState } from 'react'
import { Card } from '../../../components/ui/Card'
import { Chip } from '../../../components/ui/Chip'
import { fmtDateTime } from '../../../lib/dates'
import { REQUEST_LABEL, rows } from './klPortal'
import { Msg, TD, TH, Title } from './PortalBits'

/** What the portal user asked Kinetic for, and Kinetic's answer (approvals the user raised, SQL 1010). */
export interface PortalRequestRow { id: string; type: string; booking_ref: string | null; summary: string | null; status: string; reject_reason: string | null; requested_at: string; decided_at: string | null; payload: Record<string, unknown> | null }

export function MyRequests({ only, title = 'My requests', refreshKey = 0 }: { only?: string[]; title?: string; refreshKey?: number }) {
  const [list, setList] = useState<PortalRequestRow[] | null>(null)
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    const r = await rows<PortalRequestRow>('kl_portal_my_requests')
    setList(r.rows); setErr(r.error ?? '')
  }, [])
  useEffect(() => { void load() }, [load, refreshKey])
  const shown = (list ?? []).filter((r) => !only || only.includes(r.type))
  return (
    <Card className="overflow-hidden">
      <div className="p-4 pb-2"><Title note="Kinetic answers each one; you see the answer here">{title}</Title></div>
      <Msg text={err} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px]">
          <thead><tr className="border-b border-border bg-surface-head"><th className={TH}>Sent</th><th className={TH}>Request</th><th className={TH}>Booking</th><th className={TH}>Status</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className="border-b border-border last:border-0">
                <td className={`${TD} whitespace-nowrap font-mono`}>{fmtDateTime(r.requested_at)}</td>
                <td className={TD}>{REQUEST_LABEL[r.type] ?? r.type}{r.summary && <span className="block text-fs-caption text-text-muted">{r.summary}</span>}</td>
                <td className={`${TD} font-mono`}>{r.booking_ref ?? ''}</td>
                <td className={TD}>
                  <Chip variant={r.status === 'Approved' ? 'delivered' : r.status === 'Rejected' ? 'hold' : 'customs'}>{r.status === 'Approved' ? 'Accepted' : r.status === 'Rejected' ? 'Not accepted' : 'With Kinetic'}</Chip>
                  {r.reject_reason && <span className="mt-1 block text-fs-caption text-text-muted">{r.reject_reason}</span>}
                </td>
              </tr>
            ))}
            {list !== null && shown.length === 0 && <tr><td colSpan={4} className="px-5 py-8 text-center text-fs-body text-text-muted">Nothing sent yet.</td></tr>}
            {list === null && <tr><td colSpan={4} className="px-5 py-8 text-center text-fs-body text-text-muted">Loading…</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
