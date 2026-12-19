import { useCallback, useEffect, useState } from 'react'
import { Button } from '../ui/Button'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { roleOptions } from '../../lib/portalRoles'

/**
 * Staff add a Kinetic agent portal login from the agent's page (Siddharth 19 Dec 2026, portals section 4). The agent twin
 * of the customer card (src/components/customers/PortalLoginsCard.tsx, SQL 1620): same rule on who may (an Admin, or staff
 * with the customer portal tick), same queued invite mail, same "not counted in the account cap". SQL 1650 and the edge
 * function portal-agent-login-create. No password is set here; the agent sets one with Forgot password on
 * kinetic.shippingdesk.in/agent.
 */
interface Login { id: string; name: string | null; email: string | null; portal_role: string | null; created_at: string; created_by: string | null; last_sign_in_at: string | null; invite_status: string | null; is_test: boolean }

const INPUT = 'w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text focus:border-accent focus:outline-none'
const HOST = 'kinetic.shippingdesk.in/agent'

export function AgentPortalLoginsCard({ agentId, ownerName }: { agentId: string; ownerName: string }) {
  const [logins, setLogins] = useState<Login[] | null>(null)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('Admin')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('portal_staff_agent_logins', { p_agent: agentId })
    setLogins(error ? [] : ((data ?? []) as Login[]))
  }, [agentId])
  useEffect(() => { void load() }, [load])

  const add = async () => {
    setMsg(null)
    if (!name.trim() || !email.trim()) { setMsg({ ok: false, text: 'Type the person\'s name and email.' }); return }
    const { data, error } = await supabase.functions.invoke('portal-agent-login-create', { body: { agent_id: agentId, name: name.trim(), email: email.trim(), role } })
    if (error) {
      let text = error.message
      try { const b = await (error as unknown as { context?: Response }).context?.json(); if (b?.error) text = b.error } catch { /* keep the generic text */ }
      setMsg({ ok: false, text: /not found|failed to send|404/i.test(text) ? 'Adding agent portal logins is not switched on yet. Nothing was saved.' : text })
      return
    }
    setMsg({ ok: true, text: (data as { message?: string })?.message ?? 'Portal login added.' })
    setName(''); setEmail(''); setRole('Admin'); setAdding(false)
    void load()
  }

  return (
    <div className="space-y-3" data-testid="agent-portal-logins">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-text">Portal logins</h4>
          <p className="text-xs text-text-muted">People at {ownerName || 'this agent'} who sign in at {HOST}. They see only bookings on their lanes, boxes at their port, BL requests, their agreement and their statements.</p>
        </div>
        {!adding && <Button size="sm" onClick={() => { setAdding(true); setMsg(null) }}>Add portal login</Button>}
      </div>
      {adding && (
        <div className="grid gap-3 rounded-card border border-border p-3 sm:grid-cols-[1fr_1fr_220px_auto] sm:items-end">
          <label className="text-xs font-medium text-text-2">Name<input className={`${INPUT} mt-1`} value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="text-xs font-medium text-text-2">Email<input className={`${INPUT} mt-1`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label className="text-xs font-medium text-text-2">Role
            <select className={`${INPUT} mt-1`} value={role} onChange={(e) => setRole(e.target.value)}>
              {roleOptions('agent').map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <div className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => setAdding(false)}>Cancel</Button><Button size="sm" onClick={add}>Add</Button></div>
          <p className="text-xs text-text-muted sm:col-span-4">No password is set here. The invite mail is queued and goes out once company mail is on; until then, ask them to open {HOST}, choose Forgot password and enter this email.</p>
        </div>
      )}
      {msg && <p role="status" className={`text-xs ${msg.ok ? 'text-chip-delivered-fg' : 'text-chip-hold-fg'}`}>{msg.text}</p>}
      {logins === null ? <p className="text-xs text-text-muted">Loading…</p> : logins.length === 0 ? <p className="text-xs text-text-muted">No portal login yet.</p> : (
        <ul className="divide-y divide-border rounded-card border border-border">
          {logins.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
              <span><span className="font-medium text-text">{l.name || l.email || 'Login'}</span> <span className="text-text-muted">{l.email && l.email !== l.name ? l.email : ''}</span></span>
              <span className="text-text-muted">{l.portal_role ?? 'Admin'}{l.is_test ? ' · test' : ''} · added {fmtDate(l.created_at)}{l.created_by ? ` by ${l.created_by}` : ''} · last sign-in {l.last_sign_in_at ? fmtDate(l.last_sign_in_at) : 'never'}{l.invite_status ? ` · invite ${l.invite_status.toLowerCase()}` : ''}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
