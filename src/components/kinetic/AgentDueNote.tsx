import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { useCompanyKind } from '../../lib/company'
import { loadUnsettled, type Unsettled } from '../../pages/kinetic/klAgency'
import { amt, monthName, owes } from '../../pages/kinetic/klSoa'

const STATE: Record<Unsettled['state'], string> = { 'not started': 'not started', draft: 'still a draft, not sent', sent: 'sent, not finalised', finalised: 'not settled', 'no agreement': 'bookings but no agreement, so nothing was sent' }

/**
 * Red note for Admins only (D6): an agent whose last month's SOA, or an earlier one, is not settled. Nothing is stopped. The database gives no rows to
 * anyone who is not an Admin. `agentId`: only that agent. `compact`: one line, for Home.
 */
export function AgentDueNote({ agentId, except, compact = false, tick = 0 }: { agentId?: string; /** the statement that is open: it does not warn about itself */ except?: string; compact?: boolean; /** change it to read again */ tick?: number }) {
  const adminView = useIsAdminView(), kind = useCompanyKind()
  const on = adminView && kind === 'kinetic'
  const [rows, setRows] = useState<Unsettled[]>([])
  const [all, setAll] = useState(false)
  useEffect(() => { let live = true; if (on) void loadUnsettled(agentId).then((r) => { if (live) setRows(except ? r.filter((x) => x.settlement_id !== except) : r) }); return () => { live = false } }, [on, agentId, except, tick])
  if (!on || !rows.length) return null
  const agents = new Set(rows.map((r) => r.agent_id)).size
  const head = agentId ? `The SOA of ${rows.length === 1 ? monthName(rows[0].month) : `${rows.length} months`} is not settled with ${rows[0].agent_name}.` : `${agents} agent${agents === 1 ? ' has' : 's have'} an SOA of last month or earlier that is not settled.`
  const shown = compact ? [] : all ? rows : rows.slice(0, 4)
  return (
    <section aria-label="Agent SOA not settled" data-testid="agent-due" className="rounded-card border border-border bg-chip-hold-bg px-4 py-3 text-fs-body text-chip-hold-fg">
      <p className="flex items-start gap-2 font-semibold"><AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" /><span>{head}{compact && <> <Link to="/soa/nvocc" className="underline">Open the agent SOAs</Link></>}</span></p>
      {shown.length > 0 && <ul className="mt-1.5 space-y-0.5 pl-6">{shown.map((r) => (
        <li key={`${r.agent_id}${r.month}`} className="py-0.5">{!agentId && <b className="font-semibold">{r.agent_name}: </b>}{monthName(r.month)}, {STATE[r.state]}{r.open ? `. ${owes(Number(r.open), r.agent_name)} ${r.currency} ${amt(Math.abs(Number(r.open)))}` : ''}
          {' '}<Link className="font-semibold underline" to={r.settlement_id ? `/soa/nvocc/${r.settlement_id}` : r.state === 'no agreement' ? `/agents/${r.agent_id}` : `/soa/nvocc?start=${r.agent_id}&month=${r.month.slice(0, 7)}`}>{r.settlement_id ? 'Open' : r.state === 'no agreement' ? 'Open the agent' : 'Start it'}<span className="sr-only"> {r.agent_name} {monthName(r.month)}</span></Link></li>))}
        {rows.length > 4 && <li><button type="button" className="py-1 font-semibold underline" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `${rows.length - 4} more`}</button></li>}</ul>}
    </section>
  )
}
