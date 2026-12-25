import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader } from '../components/ui/PageHeader'
import { Card } from '../components/ui/Card'
import { Badge } from '../components/ui/Badge'
import { EmptyState } from '../components/ui/EmptyState'
import { Loading } from '../components/ui/Loading'
import { supabase } from '../lib/supabaseClient'
import { fmtDateTime } from '../lib/dates'
import { useAuthStore } from '../store/useAuthStore'
import { useChangeClass } from '../components/ui/motionKit'
import { motionOn } from '../lib/motionKit'

interface CloseRequest {
  id: string
  entity_ref: string | null
  summary: string
  status: 'Pending' | 'Approved' | 'Rejected'
  reject_reason: string | null
  decided_by: string | null
  decided_at: string | null
  requested_at: string
}

const COLS = 'id, entity_ref, summary, status, reject_reason, decided_by, decided_at, requested_at'

/**
 * Siddharth 174: a staff member's own booking-close requests and where each stands. It reads the existing approvals
 * (entity type booking_close, filed by request_booking_close), only the ones this person sent. Staff read the
 * money-cut copy (approvals_staff, SQL 0656); before that view exists it falls back to the table, which the database
 * already limits to the person's own requests and the types they may see. No new table and no new SQL.
 */
/** RKS animation 59: the status chip pops when it turns Approved or Rejected: while the page is open, or since the last visit
 *  (the statuses last seen are kept on this device). */
const SEEN_KEY = 'rks-myreq-seen'
function decidedSinceLastVisit(rows: CloseRequest[], me: string): Set<string> {
  let seen: Record<string, string> = {}
  try { seen = (JSON.parse(localStorage.getItem(`${SEEN_KEY}:${me}`) ?? '{}') as Record<string, string>) ?? {} } catch { seen = {} }
  try { localStorage.setItem(`${SEEN_KEY}:${me}`, JSON.stringify(Object.fromEntries(rows.map((r) => [r.id, r.status])))) } catch { /* storage full or off */ }
  if (!motionOn()) return new Set()
  return new Set(rows.filter((r) => r.status !== 'Pending' && seen[r.id] === 'Pending').map((r) => r.id))
}
function StatusBadge({ status, fresh }: { status: CloseRequest['status']; fresh: boolean }) {
  const pop = useChangeClass(status)
  return (
    <span className={`inline-block ${pop || (fresh ? 'm-pop' : '')}`}>
      <Badge tone={status === 'Approved' ? 'success' : status === 'Rejected' ? 'danger' : 'warn'} label={status === 'Pending' ? 'Waiting for an Admin' : status} />
    </span>
  )
}

export function MyRequestsPage() {
  const me = useAuthStore((s) => s.session?.user.id ?? null)
  const companyId = useAuthStore((s) => s.activeCompanyId)
  const isAdmin = useAuthStore((s) => s.profile?.role === 'admin')
  const [rows, setRows] = useState<CloseRequest[] | null>(null)
  const [err, setErr] = useState('')
  const [fresh, setFresh] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (!me || !companyId) return
    let live = true
    const read = (t: string) => supabase.from(t).select(COLS).eq('entity_type', 'booking_close').eq('requested_by_user', me).eq('tenant_id', companyId).order('requested_at', { ascending: false }).limit(200)
    void (async () => {
      let { data, error } = await read(isAdmin ? 'approvals' : 'approvals_staff')
      if (error && !isAdmin) ({ data, error } = await read('approvals'))
      if (!live) return
      if (error) { setErr(error.message); setRows([]); return }
      const list = (data as unknown as CloseRequest[]) ?? []
      setFresh(decidedSinceLastVisit(list, me))
      setRows(list)
    })()
    return () => { live = false }
  }, [me, companyId, isAdmin])

  return (
    <div className="space-y-5">
      <PageHeader title="My requests" subtitle="Your requests to close a booking, and what an Admin decided." />
      {err && <p className="text-sm text-danger">{err}</p>}
      {rows === null ? <Loading rows={3} /> : rows.length === 0 ? (
        <Card><EmptyState title="No close requests yet" hint="When you ask to close a booking, it shows here with its status." /></Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id} className={`flex flex-wrap items-start justify-between gap-3 px-5 py-3 ${r.status === 'Rejected' ? 'border-l-4 border-l-[color:var(--er)]' : ''}`}>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-heading">
                    {r.entity_ref ? <Link to={`/freight/${encodeURIComponent(r.entity_ref)}`} className="text-link hover:underline">Close booking {r.entity_ref}</Link> : r.summary}
                  </p>
                  {/* Siddharth 175: a rejected request shows in red with the Admin's reason */}
                  {r.status === 'Rejected' && <p className="mt-1 text-sm font-medium text-danger">Rejected{r.reject_reason ? `: ${r.reject_reason}` : ' (no reason given)'}</p>}
                  <p className="mt-0.5 text-xs text-muted">Asked {fmtDateTime(r.requested_at)}{r.decided_at ? ` · decided ${fmtDateTime(r.decided_at)}${r.decided_by ? ` by ${r.decided_by}` : ''}` : ''}</p>
                </div>
                <StatusBadge status={r.status} fresh={fresh.has(r.id)} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
