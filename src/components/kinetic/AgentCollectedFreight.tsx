import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { AgentCollected, type AgentConfirmation } from './AgentCollected'

/** Kinetic freight import on a Prepaid House BL (SQL 3522): the agent's confirmation, under the DO step of the Lifecycle. */
export function AgentCollectedFreight({ ffId, bookingRef }: { ffId: string; bookingRef: string }) {
  const [list, setList] = useState<AgentConfirmation[] | null>(null)
  const [may, setMay] = useState(false)
  const [said, setSaid] = useState('')
  const load = useCallback(async () => {
    const [l, m] = await Promise.all([supabase.rpc('kl_agent_collection_list', { p_booking: null, p_ff: ffId }), supabase.rpc('_kl_may_agent_collect')])
    setList(l.error ? null : (l.data as AgentConfirmation[])); setMay(m.data === true)
  }, [ffId])
  useEffect(() => { void load() }, [load])
  if (!list) return null
  return (
    <div className="mt-2" data-testid="agent-collected-freight">
      {!list.some((x) => !x.undone_at) && <p className="mb-1.5 text-[12px] text-text-2">The House BL is Prepaid, so the agent collects the freight. The DO waits for the agent's confirmation.</p>}
      <AgentCollected ffId={ffId} bookingRef={bookingRef} list={list} mayConfirm={may} onChanged={(t) => { setSaid(t); void load() }} />
      {said && <p role="status" className="mt-1 text-[12px] font-medium text-ok">{said}</p>}
    </div>
  )
}
