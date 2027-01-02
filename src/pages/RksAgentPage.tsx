import { useCallback, useEffect, useState } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { supabase } from '../lib/supabaseClient'
import { AGENT_COLUMNS, type AgentRow } from '../lib/agents'
import { useAccess } from '../lib/access'
import { useFfKind } from '../lib/company'
import { RksAgentDetail } from '../components/agents/RksAgentDetail'
import { Loading, PageLoading } from '../components/ui/Loading'
import { EmptyState } from '../components/ui/EmptyState'
import { BackLink } from '../components/ui/BackLink'

/** 115: an agent opens as its own page (/agents/:id), with a link back to the list, instead of a panel under the list. */
export function RksAgentPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const access = useAccess()
  const [params] = useSearchParams()
  const rks = useFfKind() === 'rks'
  // Part E: opened from Master Data > Agents (the Agents menu item goes at RKS), so the way back is the master
  const fromMaster = params.get('from') === 'master' || (rks && access.can('master.agents.view'))
  const back = fromMaster ? '/master/agents' : '/agents?list=agents'
  const allowed = access.can('agents.list.view') || access.can('agents.invoices.view') || (fromMaster && access.can('master.agents.view'))
  const [agent, setAgent] = useState<AgentRow | null | undefined>(undefined)
  const load = useCallback(async () => {
    // default_currency comes with 1180; until it is applied the plain columns are read
    const r1 = await supabase.from('agents').select(`${AGENT_COLUMNS}, default_currency`).eq('id', id).maybeSingle()
    const r = r1.error ? await supabase.from('agents').select(AGENT_COLUMNS).eq('id', id).maybeSingle() : r1
    setAgent((r.data as AgentRow | null) ?? null)
  }, [id])
  useEffect(() => { void load() }, [load])
  if (!access.loaded) return <PageLoading /> // E7: the ticks load a moment later; without this a staff member was sent Home from every agent's page
  if (!allowed) return <Navigate to="/home" replace />
  const backLink = <BackLink to={back} className="inline-flex items-center gap-1.5 text-sm font-semibold text-link hover:underline"><ArrowLeft size={14} /> Agents</BackLink>
  return (
    <div className="space-y-4">
      {!agent && backLink}
      {agent === undefined && <Loading rows={4} what="agent" />}
      {agent === null && <EmptyState title="Agent not found" hint="It may have been deleted, or it belongs to another company." action={<Link to={back} className="text-xs font-semibold text-link hover:underline">Back to Agents</Link>} />}
      {agent && <RksAgentDetail backLink={backLink} agent={agent} initialTab={params.get('tab') ?? undefined} onChanged={() => void load()} onDeleted={() => navigate(back, { replace: true })} />}
    </div>
  )
}
