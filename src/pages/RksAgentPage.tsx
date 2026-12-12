import { useCallback, useEffect, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { supabase } from '../lib/supabaseClient'
import { AGENT_COLUMNS, type AgentRow } from '../lib/agents'
import { useAccess } from '../lib/access'
import { RksAgentDetail } from '../components/agents/RksAgentDetail'
import { Loading } from '../components/ui/Loading'
import { EmptyState } from '../components/ui/EmptyState'

/** 115: an agent opens as its own page (/agents/:id), with a link back to the list, instead of a panel under the list. */
export function RksAgentPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const access = useAccess()
  const allowed = access.can('agents.list.view') || access.can('agents.invoices.view')
  const [agent, setAgent] = useState<AgentRow | null | undefined>(undefined)
  const load = useCallback(async () => {
    const { data } = await supabase.from('agents').select(AGENT_COLUMNS).eq('id', id).maybeSingle()
    setAgent((data as AgentRow | null) ?? null)
  }, [id])
  useEffect(() => { void load() }, [load])
  if (!allowed) return <Navigate to="/home" replace />
  return (
    <div className="space-y-4">
      <Link to="/agents" className="inline-flex items-center gap-1.5 text-sm font-semibold text-link hover:underline"><ArrowLeft size={14} /> Agents</Link>
      {agent === undefined && <Loading rows={4} what="agent" />}
      {agent === null && <EmptyState title="Agent not found" hint="It may have been deleted, or it belongs to another company." action={<Link to="/agents" className="text-xs font-semibold text-link hover:underline">Back to Agents</Link>} />}
      {agent && <RksAgentDetail agent={agent} onChanged={() => void load()} onDeleted={() => navigate('/agents', { replace: true })} />}
    </div>
  )
}
