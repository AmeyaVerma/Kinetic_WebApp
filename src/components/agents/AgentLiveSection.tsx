import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { IdentityChangeRequest } from '../master/IdentityChangeRequest'
import { Card } from '../ui/Card'
import { Badge } from '../ui/Badge'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { useAgentPortalOn } from '../../lib/klAgentPortal'
import { useIsAdminView } from '../ui/AdminOnlyTag'

interface AgentRow {
  id: string
  name: string
  code: string | null
  country: string | null
  pays_via_other_bank: boolean | null
}

/**
 * The agents master as it really is, with each agent's own records (REQ-133):
 * bookings where it is the POD agent, booking requests it raised, portal logins
 * linked to it, documents on file, and the latest changes to the agent record.
 * Everything here is read from the database under the person's own access.
 */
export function AgentLiveSection() {
  const [agents, setAgents] = useState<AgentRow[]>([])
  const [openId, setOpenId] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      const { data } = await supabase.from('agents').select('id, name, code, country, pays_via_other_bank').order('name')
      setAgents((data as AgentRow[]) ?? [])
    })()
  }, [])

  return (
    <Card className="space-y-3 p-5">
      <div>
        <h2 className="text-[15px] font-semibold">Agents master (live data)</h2>
        <p className="text-xs text-muted">Select an agent to see its real bookings, requests, logins, documents and activity.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {agents.map((a) => (
          <button
            key={a.id}
            onClick={() => setOpenId(openId === a.id ? null : a.id)}
            className={`rounded-badge border px-2.5 py-1 text-xs font-medium ${openId === a.id ? 'border-primary bg-primary text-white' : 'border-line text-body hover:bg-surface-2'}`}
          >
            {a.code ? `${a.code} · ` : ''}{a.name}
          </button>
        ))}
        {agents.length === 0 && <p className="text-xs text-muted">No agents in the master yet.</p>}
      </div>
      {openId && <AgentRecords agent={agents.find((a) => a.id === openId)!} />}
      {openId && <IdentityChangeRequest subject="agent" id={openId} />}
    </Card>
  )
}

function AgentRecords({ agent }: { agent: AgentRow }) {
  const [bookings, setBookings] = useState<{ id: string; booking_ref: string; direction: string; pol: string | null; pod: string | null; etd: string | null }[]>([])
  const [requests, setRequests] = useState<{ id: string; status: string; created_at: string }[]>([])
  const [logins, setLogins] = useState<{ id: string; user_id: string; portal_role: string }[]>([])
  const [docs, setDocs] = useState<{ id: string; doc_type?: string; expires_on?: string | null }[]>([])
  const portal = useAgentPortalOn(), admin = useIsAdminView()
  const [activity, setActivity] = useState<{ changed_at: string; action: string }[]>([])

  useEffect(() => {
    void (async () => {
      const [b, r, l, d, a] = await Promise.all([
        supabase.from('bookings').select('id, booking_ref, direction, pol, pod, etd').eq('pod_agent_id', agent.id).order('created_at', { ascending: false }).limit(50),
        supabase.from('booking_requests').select('id, status, created_at').eq('agent_id', agent.id).order('created_at', { ascending: false }).limit(50),
        supabase.from('portal_accounts').select('id, user_id, portal_role').eq('agent_id', agent.id),
        supabase.from('agent_documents').select('*').eq('agent_id', agent.id),
        supabase.rpc('last_update_of', { p_record: agent.id }),
      ])
      setBookings((b.data as typeof bookings) ?? [])
      setRequests((r.data as typeof requests) ?? [])
      setLogins((l.data as typeof logins) ?? [])
      setDocs((d.data as typeof docs) ?? [])
      setActivity(((a.data as { changed_at: string }[]) ?? []).map((x) => ({ changed_at: x.changed_at, action: 'Record changed' })))
    })()
  }, [agent.id])

  const box = 'rounded-btn border border-line p-3'
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      <div className={box}>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Bookings as POD agent ({bookings.length})</p>
        {bookings.map((x) => (
          <p key={x.id} className="flex justify-between text-xs"><Link to={`/nvocc/${x.booking_ref}`} className="font-mono text-link hover:underline">{x.booking_ref}</Link><span className="text-muted">{x.direction} · {x.pol ?? '—'} → {x.pod ?? '—'} · {fmtDate(x.etd) || '—'}</span></p>
        ))}
        {bookings.length === 0 && <p className="text-xs text-muted">None.</p>}
      </div>
      <div className={box}>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Booking requests ({requests.length})</p>
        {requests.map((x) => <p key={x.id} className="flex justify-between text-xs"><span>{fmtDateTime(x.created_at)}</span><Badge tone="info" label={x.status} /></p>)}
        {requests.length === 0 && <p className="text-xs text-muted">None.</p>}
      </div>
      <div className={box}>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Portal logins ({logins.length})</p>
        {logins.map((x) => <p key={x.id} className="text-xs">{x.portal_role} · <span className="font-mono text-muted">{x.user_id.slice(0, 8)}</span></p>)}
        {logins.length === 0 && <p className="text-xs text-muted">None linked.</p>}
        {portal && admin && <Link to={`/agents/${agent.id}?tab=portal`} className="mt-1 inline-block text-xs font-semibold text-link hover:underline">Add or change logins</Link>}
      </div>
      <div className={box}>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Documents on file ({docs.length}) and activity</p>
        {docs.map((x) => <p key={x.id} className="text-xs">{x.doc_type ?? 'Document'}{x.expires_on ? ` · expires ${fmtDate(x.expires_on)}` : ''}</p>)}
        {activity.map((x, i) => <p key={i} className="text-xs text-muted">{x.action}: {fmtDateTime(x.changed_at)}</p>)}
        {docs.length === 0 && activity.length === 0 && <p className="text-xs text-muted">None.</p>}
      </div>
    </div>
  )
}
