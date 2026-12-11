import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Card } from '../ui/Card'
import { DataTable } from '../ui/DataTable'
import type { Column } from '../ui/DataTable'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import type { AppUser } from '../../store/useAuthStore'
import { useAccessModel } from './RolesEditor'
import { FedrexGoLive } from './FedrexGoLive'
import { PersonAccess, FEDREX_ID } from './PersonAccess'
import type { ChangeRow, UserRoleRow } from './PersonAccess'

/* Redesign (pages 36, 40, 43): the people of the active company. Person, role, changes from role, companies,
   two-step, last sign-in, status. Fedrex also shows yards. Cards for the things to fix before go-live. */

export function PeopleRoles() {
  const { company, items, roles, grants, loading } = useAccessModel()
  const users = useAuthStore((s) => s.users)
  const [ur, setUr] = useState<UserRoleRow[]>([])
  const [ch, setCh] = useState<ChangeRow[]>([])
  const [yards, setYards] = useState<{ user_id: string; yard: string }[]>([])
  const [last, setLast] = useState<Record<string, string>>({})
  const [open, setOpen] = useState<string | null>(null)
  const fedrex = company === FEDREX_ID

  const load = useCallback(async () => {
    if (!company) return
    const [a, b, c, d] = await Promise.all([
      supabase.from('user_roles').select('user_id,role_id').eq('company_id', company),
      supabase.from('user_changes').select('user_id,item_key,see,edit,approve,reason,changed_by,changed_at').eq('company_id', company),
      fedrex ? supabase.from('user_yards').select('user_id,yard') : Promise.resolve({ data: [] }),
      supabase.from('login_history').select('user_id,signed_in_at').eq('event', 'sign_in').order('signed_in_at', { ascending: false }).limit(500),
    ])
    setUr((a.data ?? []) as UserRoleRow[]); setCh((b.data ?? []) as ChangeRow[]); setYards((c.data ?? []) as { user_id: string; yard: string }[])
    const m: Record<string, string> = {}
    for (const r of (d.data ?? []) as { user_id: string | null; signed_in_at: string }[]) if (r.user_id && !m[r.user_id]) m[r.user_id] = r.signed_in_at
    setLast(m)
  }, [company, fedrex])
  useEffect(() => { void load() }, [load])

  const people = users.filter((u) => u.role !== 'customer' && u.role !== 'agent' && (u.memberships ?? []).some((m) => m.tenantId === company))
  const roleName = (id: string) => roles.find((r) => r.id === id)?.name ?? '?'
  const nameOf = (id: string | null) => users.find((u) => u.id === id)?.name ?? 'Someone'
  const adminNoMfa = people.filter((u) => u.role === 'admin' && !u.mfaEnabled)
  const noRole = people.filter((u) => !ur.some((x) => x.user_id === u.id))
  const fmt = (s?: string) => (s ? new Date(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Never')

  if (loading) return <Card className="p-5 text-sm text-muted">Loading…</Card>
  const person = people.find((u) => u.id === open)
  if (person && company) {
    return <PersonAccess person={person} company={company} items={items} roles={roles} grants={grants} userRoles={ur} changes={ch.filter((c) => c.user_id === person.id)}
      yards={yards.filter((y) => y.user_id === person.id).map((y) => y.yard)} nameOf={nameOf} onBack={() => setOpen(null)} reload={load} />
  }

  const cols: Column<AppUser>[] = [
    { key: 'p', header: 'Person', render: (u) => <><p className="text-[13px] font-medium text-link">{u.name}</p><p className="text-[11px] text-muted">{u.email}</p></> },
    { key: 'r', header: 'Role', render: (u) => { const m = ur.filter((x) => x.user_id === u.id); return m.length ? m.map((x) => roleName(x.role_id)).join(' + ') : <span className="text-warning">No role</span> } },
    { key: 'c', header: 'Changes from role', render: (u) => { const n = ch.filter((c) => c.user_id === u.id); return n.length ? `+${n.filter((c) => c.see !== false).length} -${n.filter((c) => c.see === false).length}` : '—' } },
    { key: 'co', optional: true, header: 'Companies', render: (u) => (u.memberships ?? []).map((m) => m.tenantName).join(', ') || '—' },
    ...(fedrex ? [{ key: 'y', optional: true, header: 'Yards', render: (u: AppUser) => yards.filter((y) => y.user_id === u.id).map((y) => y.yard).join(', ') || '—' }] : []),
    { key: 't', header: 'Two-step', render: (u) => (u.mfaEnabled ? 'On' : <span className="text-warning">Off</span>) },
    { key: 'l', optional: true, header: 'Last sign-in', render: (u) => fmt(last[u.id]) },
    { key: 's', header: 'Status', render: (u) => u.status },
  ]

  return (
    <div className="space-y-3">
      {adminNoMfa.length > 0 && (
        <Card className="flex items-center gap-2 border-warning/40 p-3 text-sm text-warning"><AlertTriangle size={16} /> Two-step sign-in is off for {adminNoMfa.map((u) => u.name).join(', ')}. Turn it on before money pages and Users and Roles are used.</Card>
      )}
      {fedrex && <FedrexGoLive />}
      {noRole.length > 0 && (
        <Card className="flex items-center gap-2 border-warning/40 p-3 text-sm text-warning"><AlertTriangle size={16} /> Fix before go-live: {noRole.map((u) => u.name).join(', ')} {noRole.length === 1 ? 'has' : 'have'} no role.</Card>
      )}
      <Card className="overflow-hidden">
        <DataTable screen="people-roles" columnsChooser columns={cols} rows={people} rowKey={(u) => u.id} onRowClick={(u) => setOpen(u.id)} empty={{ title: 'No people in this company yet' }} />
      </Card>
    </div>
  )
}
