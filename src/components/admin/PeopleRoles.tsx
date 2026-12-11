import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { useAccessModel } from './RolesEditor'

/* Redesign T4 (pages 36, 38, 40, 42, 43, 45): people of the active company, their roles added together,
   single changes from the role with who and when, Reset to role, Preview as person. */

interface UserRole { user_id: string; role_id: string }
interface Change { user_id: string; item_key: string; see: boolean | null; edit: boolean | null; approve: boolean | null; reason: string | null; changed_by: string | null; changed_at: string }

export function PeopleRoles() {
  const { company, items, roles, loading } = useAccessModel()
  const { users, setPreviewAs } = useAuthStore()
  const [ur, setUr] = useState<UserRole[]>([])
  const [ch, setCh] = useState<Change[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!company) return
    const [a, b] = await Promise.all([
      supabase.from('user_roles').select('user_id,role_id').eq('company_id', company),
      supabase.from('user_changes').select('user_id,item_key,see,edit,approve,reason,changed_by,changed_at').eq('company_id', company),
    ])
    setUr((a.data ?? []) as UserRole[]); setCh((b.data ?? []) as Change[])
  }, [company])
  useEffect(() => { void load() }, [load])

  const people = users.filter((u) => u.role !== 'customer' && u.role !== 'agent' && (u.memberships ?? []).some((m) => m.tenantId === company))
  const roleName = (id: string) => roles.find((r) => r.id === id)?.name ?? '?'
  const nameOf = (id: string | null) => users.find((u) => u.id === id)?.name ?? 'Someone'
  const label = (k: string) => items.find((i) => i.key === k)?.label ?? k
  const adminNoMfa = people.filter((u) => u.role === 'admin' && !u.mfaEnabled)

  const addRole = async (uid: string, rid: string) => {
    if (!company || !rid) return
    const r = await supabase.from('user_roles').insert({ user_id: uid, company_id: company, role_id: rid })
    setMsg(r.error ? r.error.message : 'Role added.'); await load()
  }
  const removeRole = async (uid: string, rid: string) => {
    const r = await supabase.from('user_roles').delete().eq('user_id', uid).eq('role_id', rid)
    setMsg(r.error ? r.error.message : 'Role removed.'); await load()
  }
  const reset = async (uid: string) => {
    if (!company) return
    const r = await supabase.from('user_changes').delete().eq('user_id', uid).eq('company_id', company)
    setMsg(r.error ? r.error.message : 'Back to the role.'); await load()
  }

  if (loading) return <Card className="p-5 text-sm text-muted">Loading…</Card>
  const person = people.find((u) => u.id === open)

  if (person) {
    const mine = ur.filter((x) => x.user_id === person.id)
    const changes = ch.filter((c) => c.user_id === person.id)
    return (
      <div className="space-y-3">
        <button className="text-sm text-link hover:underline" onClick={() => setOpen(null)}>All people</button>
        <Card className="space-y-3 p-5">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-lg font-semibold text-heading">{person.name}</p>
            <span className="text-xs text-muted">{person.email}</span>
            {person.role !== 'admin' && <Button size="sm" variant="secondary" onClick={() => setPreviewAs({ userId: person.id, name: person.name, role: person.role })}>Preview as {person.name}</Button>}
          </div>
          <div>
            <p className="mb-1 text-xs font-semibold text-muted">Roles in this company (added together)</p>
            <div className="flex flex-wrap items-center gap-2">
              {mine.length === 0 && <span className="text-sm text-muted">No role yet. Pick a starting role.</span>}
              {mine.map((x) => <span key={x.role_id} className="flex items-center gap-1 rounded bg-primary/10 px-2 py-1 text-xs">{roleName(x.role_id)}<button className="text-muted hover:text-danger" onClick={() => void removeRole(person.id, x.role_id)}>×</button></span>)}
              <select className="rounded border border-line px-2 py-1 text-xs" value="" onChange={(e) => void addRole(person.id, e.target.value)}>
                <option value="">Add a role…</option>
                {roles.filter((r) => !mine.some((x) => x.role_id === r.id)).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
          </div>
          <div>
            <div className="mb-1 flex items-center gap-3"><p className="text-xs font-semibold text-muted">Changes from role ({changes.length})</p>{changes.length > 0 && <Button size="sm" variant="secondary" onClick={() => void reset(person.id)}>Reset to role</Button>}</div>
            {changes.length === 0 && <p className="text-sm text-muted">None. This person has exactly what the role gives.</p>}
            {changes.map((c) => (
              <p key={c.item_key} className="border-b border-line py-1 text-sm last:border-0">
                <Badge tone={c.see === false ? 'danger' : 'success'} label={c.see === false ? 'Removed' : 'Added'} /> <span className="ml-1">{label(c.item_key)}</span>
                <span className="ml-2 text-[11px] text-muted">{nameOf(c.changed_by)}, {new Date(c.changed_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}{c.reason ? ` · ${c.reason}` : ''}</span>
              </p>
            ))}
          </div>
          {msg && <p className="text-xs text-muted">{msg}</p>}
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {adminNoMfa.length > 0 && (
        <Card className="flex items-center gap-2 border-warning/40 p-3 text-sm text-warning"><AlertTriangle size={16} /> Two-step sign-in is off for {adminNoMfa.map((u) => u.name).join(', ')}. Turn it on before money pages and Users and Roles are used.</Card>
      )}
      <Card className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead><tr className="border-b border-line bg-surface-2 text-xs text-muted"><th className="px-4 py-2">Person</th><th className="px-3 py-2">Role</th><th className="px-3 py-2">Changes from role</th><th className="px-3 py-2">Two-step</th><th className="px-3 py-2">Status</th></tr></thead>
          <tbody>
            {people.map((u) => {
              const mine = ur.filter((x) => x.user_id === u.id)
              const n = ch.filter((c) => c.user_id === u.id)
              return (
                <tr key={u.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-surface-2" onClick={() => setOpen(u.id)}>
                  <td className="px-4 py-2.5"><p className="text-[13px] font-medium text-link">{u.name}</p><p className="text-[11px] text-muted">{u.email}</p></td>
                  <td className="px-3 py-2.5 text-xs">{mine.length ? mine.map((x) => roleName(x.role_id)).join(' + ') : <span className="text-warning">No role</span>}</td>
                  <td className="px-3 py-2.5 text-xs">{n.length ? `${n.filter((c) => c.see !== false).length} added, ${n.filter((c) => c.see === false).length} removed` : '—'}</td>
                  <td className="px-3 py-2.5 text-xs">{u.mfaEnabled ? 'On' : 'Off'}</td>
                  <td className="px-3 py-2.5 text-xs">{u.status}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Card>
    </div>
  )
}
