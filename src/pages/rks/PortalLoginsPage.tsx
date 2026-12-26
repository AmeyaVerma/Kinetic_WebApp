import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Loading } from '../../components/ui/Loading'

/** Rule 7: every customer portal login in one list, those not used for 90 days first. They stay on; an Admin decides. SQL 3803. */
interface Row { id: string; party_id: string; customer: string; name: string | null; email: string | null; portal_role: string; last_sign_in_at: string | null; unused: boolean; /** agents too, since SQL 3840 */ kind?: string }
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Never')

export function PortalLoginsPage() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [only, setOnly] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { void supabase.rpc('portal_staff_all_logins').then(({ data, error }) => { setRows((data ?? []) as Row[]); if (error) setErr(error.code === 'PGRST202' ? 'Not switched on yet (SQL 3803).' : error.message) }) }, [])
  if (!rows) return <Loading />
  const unused = rows.filter((r) => r.unused).length
  const shown = only ? rows.filter((r) => r.unused) : rows
  return (
    <Card className="overflow-hidden" data-testid="all-portal-logins">
      <div className="flex flex-wrap items-center gap-2 p-4">
        <Button size="sm" variant={only ? 'secondary' : 'primary'} onClick={() => setOnly(false)}>All ({rows.length})</Button>
        <Button size="sm" variant={only ? 'primary' : 'secondary'} onClick={() => setOnly(true)}>Unused for 90 days ({unused})</Button>
        <span className="text-xs text-muted">{rows.some((r) => r.kind === 'agent') ? "Add or remove a login on the customer's or the agent's page, under Portal." : "Add or remove a login on the customer's page, under Portal."}</span>
      </div>
      {err ? <p className="px-4 pb-4 text-sm text-danger" role="alert">{err}</p> : shown.length === 0 ? <p className="px-4 pb-8 pt-4 text-center text-sm text-muted">{only ? 'Every login is in use.' : 'No customer has a portal login yet.'}</p> : (
        <div className="overflow-x-auto"><table className="w-full min-w-[680px] text-sm">
          <thead><tr className="border-b border-line text-left text-xs text-muted">{[rows.some((r) => r.kind === 'agent') ? 'Customer or agent' : 'Customer', 'Person', 'Role', 'Last sign-in'].map((h) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}</tr></thead>
          <tbody>{shown.map((r) => (
            <tr key={r.id} className="border-b border-line last:border-0"><td className="px-4 py-2 font-medium">{r.customer}{r.kind === 'agent' && <span className="ml-2 rounded-badge bg-surface-2 px-2 py-0.5 text-[10px] font-semibold text-heading">Agent</span>}</td><td className="px-4 py-2">{r.name} <span className="text-muted">{r.email}</span></td><td className="px-4 py-2">{r.portal_role}</td>
              <td className={`px-4 py-2 ${r.unused ? 'font-medium text-warning' : ''}`}>{when(r.last_sign_in_at)}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </Card>
  )
}
