import { useCallback, useEffect, useState } from 'react'
import { UserPlus } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge, type BadgeTone } from '../ui/Badge'
import { Field, Select, TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import type { PortalIdentity } from '../../lib/portal'

interface Req {
  id: string
  name: string
  email: string
  portal_role: string
  status: 'Pending' | 'Approved' | 'Rejected'
  created_at: string
}

const TONE: Record<Req['status'], BadgeTone> = { Pending: 'attention', Approved: 'success', Rejected: 'danger' }

/**
 * Logins for people in the customer's own company (REQ-117). Only the
 * company's Admin sees this; the request lands in Kinetic's Approvals and a
 * login exists only once it is approved and created there. The database
 * refuses the request from anyone who is not that company's Admin.
 */
export function PortalUsers({ identity, userId }: { identity: PortalIdentity; userId: string }) {
  const [rows, setRows] = useState<Req[]>([])
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('Booker')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data } = await supabase.from('portal_login_requests').select('id, name, email, portal_role, status, created_at').order('created_at', { ascending: false })
    setRows((data as Req[]) ?? [])
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setInfo('')
    setBusy(true)
    const { error: err } = await supabase.from('portal_login_requests').insert({
      requested_by: userId,
      name: name.trim(),
      email: email.trim(),
      portal_role: role,
      ...(identity.kind === 'agent' ? { agent_id: identity.partyId } : { party_id: identity.partyId }),
    })
    setBusy(false)
    if (err) return setError(err.message)
    setInfo('Request sent. Kinetic will approve it and create the login.')
    setName('')
    setEmail('')
    await load()
  }

  return (
    <div className="mt-5 space-y-4">
      <Card className="p-5">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold"><UserPlus size={16} /> Ask for a new login</h3>
        <p className="mt-1 text-xs text-muted">
          Admin can manage logins and submit. Booker can submit requests and bookings but not manage logins. Viewer can only look.
        </p>
        <form onSubmit={submit} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
          <Field label="Name"><TextInput value={name} onChange={(e) => setName(e.target.value)} required /></Field>
          <Field label="Email"><TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          <Field label="Role">
            <Select value={role} onChange={(e) => setRole(e.target.value)}>
              <option>Admin</option>
              <option>Booker</option>
              <option>Viewer</option>
            </Select>
          </Field>
          <div className="flex items-end"><Button type="submit" disabled={busy} className="disabled:opacity-50">{busy ? 'Sending…' : 'Send request'}</Button></div>
        </form>
        {error && <p className="mt-2 text-xs text-accent-coral">{error}</p>}
        {info && <p className="mt-2 text-xs text-primary">{info}</p>}
      </Card>
      <Card className="p-5">
        <h3 className="text-[15px] font-semibold">Login requests</h3>
        <div className="mt-3 space-y-2">
          {rows.length === 0 && <p className="text-xs text-muted">No requests yet.</p>}
          {rows.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2 text-xs last:border-0">
              <span><span className="font-medium text-heading">{r.name}</span> <span className="text-muted">{r.email} · {r.portal_role}</span></span>
              <Badge tone={TONE[r.status]} label={r.status} />
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}
