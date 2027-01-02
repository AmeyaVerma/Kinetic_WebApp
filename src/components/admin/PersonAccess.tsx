import { useMemo, useState } from 'react'
import { ArrowLeft, Eye, Lock } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import type { AppUser } from '../../store/useAuthStore'
import type { AccGrant, AccItem, AccRole } from './RolesEditor'
import { fmtDate } from '../../lib/dates'
import { firstName } from '../../lib/firstName'
import { useBackState } from '../../lib/backState'

/* Redesign W6 (pages 38, 42, 45): one person. Roles and companies, Add a role, single changes from the role with who and when,
   Reset to role, Preview as person (read only). Fedrex adds yards. Lines that come from a role are tagged "From <role>". */

export interface UserRoleRow { user_id: string; role_id: string }
export interface ChangeRow { user_id: string; item_key: string; see: boolean | null; edit: boolean | null; approve: boolean | null; reason: string | null; changed_by: string | null; changed_at: string }

export const FEDREX_ID = '20a3e5df-6695-4991-9d50-5f7cadbd57f8'
export const YARDS = ['MSWC', 'DRT']
const fmt = (s: string) => fmtDate(s)

export function PersonAccess({ person, company, items, roles, grants, userRoles, changes, yards, nameOf, onBack, reload }: {
  person: AppUser; company: string; items: AccItem[]; roles: AccRole[]; grants: AccGrant[]
  userRoles: UserRoleRow[]; changes: ChangeRow[]; yards: string[]; nameOf: (id: string | null) => string
  onBack: () => void; reload: () => Promise<void>
}) {
  const setPreviewAs = useAuthStore((s) => s.setPreviewAs)
  const [msg, setMsg] = useState<string | null>(null)
  const [q, setQ] = useBackState('person-access.q', '')
  const [pick, setPick] = useState<string>('')
  const [reason, setReason] = useState('')

  const mine = userRoles.filter((x) => x.user_id === person.id)
  const myRoles = mine.map((x) => roles.find((r) => r.id === x.role_id)).filter(Boolean) as AccRole[]
  const itemBy = useMemo(() => new Map(items.map((i) => [i.key, i])), [items])
  const label = (k: string) => itemBy.get(k)?.label ?? k
  const seeCount = (rid: string) => grants.filter((g) => g.role_id === rid && g.see).length
  const fromRole = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const r of myRoles) for (const g of grants) if (g.role_id === r.id && g.see) m.set(g.item_key, [...(m.get(g.item_key) ?? []), r.name])
    return m
  }, [myRoles, grants])
  const total = items.length
  const isAdminRole = myRoles.some((r) => r.is_admin)
  const added = changes.filter((c) => c.see !== false)
  const removed = changes.filter((c) => c.see === false)
  const needsReason = !!(pick && itemBy.get(pick)?.admin_only)
  const hits = q.trim().length < 2 ? [] : items.filter((i) => i.label.toLowerCase().includes(q.trim().toLowerCase()) && !changes.some((c) => c.item_key === i.key)).slice(0, 8)

  const run = async (p: PromiseLike<{ error: { message: string } | null }>, ok: string) => {
    const r = await p; setMsg(r.error ? r.error.message : ok); await reload()
  }
  const addRole = (rid: string) => rid ? run(supabase.from('user_roles').insert({ user_id: person.id, company_id: company, role_id: rid }), 'Role added.') : null
  const removeRole = (rid: string) => run(supabase.from('user_roles').delete().eq('user_id', person.id).eq('company_id', company).eq('role_id', rid), 'Role removed.')
  const reset = () => run(supabase.from('user_changes').delete().eq('user_id', person.id).eq('company_id', company), 'Back to the role.')
  const undo = (k: string) => run(supabase.from('user_changes').delete().eq('user_id', person.id).eq('company_id', company).eq('item_key', k), 'Change removed.')
  const change = async (see: boolean) => {
    if (!pick) return
    await run(supabase.from('user_changes').upsert({ user_id: person.id, company_id: company, item_key: pick, see, edit: see ? true : false, approve: false, reason: reason.trim() || null }, { onConflict: 'user_id,company_id,item_key' }), see ? 'Line added for this person.' : 'Line removed for this person.')
    setPick(''); setQ(''); setReason('')
  }
  const toggleYard = (y: string) => run(
    yards.includes(y) ? supabase.from('user_yards').delete().eq('user_id', person.id).eq('yard', y) : supabase.from('user_yards').insert({ user_id: person.id, yard: y }),
    yards.includes(y) ? `${y} removed.` : `${y} added.`)

  const companies = (person.memberships ?? []).map((m) => m.tenantName).join(', ') || '—'

  return (
    <div className="space-y-3">
      <button className="flex items-center gap-1 text-sm text-link hover:underline" onClick={onBack}><ArrowLeft size={14} /> All people</button>
      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0">
            <p className="text-lg font-semibold text-heading">{person.name}</p>
            <p className="text-xs text-muted">{person.email} · {myRoles.length ? myRoles.map((r) => r.name).join(' + ') : 'No role'} · {companies}</p>
          </div>
          {person.role !== 'admin' && (
            <Button size="sm" variant="secondary" className="ml-auto" onClick={() => setPreviewAs({ userId: person.id, name: person.name, role: person.role })}>
              <Eye size={14} /> Preview as {firstName(person.name)}
            </Button>
          )}
        </div>

        <section>
          <p className="mb-1.5 text-xs font-semibold text-muted">Roles in this company (added together)</p>
          {myRoles.length === 0 && (
            <div>
              <p className="mb-2 text-sm text-warning">No role yet. Pick a starting role, then adjust single lines.</p>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
                {roles.filter((r) => !r.is_admin).map((r) => (
                  <button key={r.id} onClick={() => void addRole(r.id)} className="rounded-card border border-line bg-surface p-3 text-left hover:border-primary">
                    <p className="text-sm font-semibold text-heading">{r.name}</p>
                    <p className="text-[11px] text-muted">{seeCount(r.id)} of {total} lines</p>
                  </button>
                ))}
              </div>
            </div>
          )}
          {myRoles.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {myRoles.map((r) => <span key={r.id} className="flex items-center gap-1 rounded bg-primary/10 px-2 py-1 text-xs">{r.name} <span className="text-muted">{seeCount(r.id)} of {total}</span><button aria-label={`Remove ${r.name}`} className="text-muted hover:text-danger" onClick={() => void removeRole(r.id)}>×</button></span>)}
              <select aria-label="Add a role" className="rounded border border-line px-2 py-1 text-xs" value="" onChange={(e) => void addRole(e.target.value)}>
                <option value="">Add a role…</option>
                {roles.filter((r) => !mine.some((x) => x.role_id === r.id)).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
          )}
          {isAdminRole && <p className="mt-2 text-xs text-muted">Admin has every line. Single changes do not apply.</p>}
        </section>

        {company === FEDREX_ID && (
          <section>
            <p className="mb-1.5 text-xs font-semibold text-muted">Yards</p>
            <div className="flex gap-2">
              {YARDS.map((y) => (
                <button key={y} onClick={() => void toggleYard(y)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${yards.includes(y) ? 'border-primary bg-primary/10 text-primary' : 'border-line bg-surface text-muted'}`}>{y}</button>
              ))}
            </div>
          </section>
        )}

        <section>
          <div className="mb-1.5 flex items-center gap-3">
            <p className="text-xs font-semibold text-muted">Changes from role ({changes.length})</p>
            {changes.length > 0 && <Button size="sm" variant="secondary" onClick={() => void reset()}>Reset to role</Button>}
          </div>
          {changes.length === 0 && <p className="text-sm text-muted">None. This person has exactly what the role gives.</p>}
          {[...added.map((c) => ({ c, add: true })), ...removed.map((c) => ({ c, add: false }))].map(({ c, add }) => {
            const it = itemBy.get(c.item_key)
            return (
              <p key={c.item_key} className={`flex flex-wrap items-center gap-2 border-b border-line py-1.5 text-sm last:border-0 ${it?.admin_only ? 'bg-warning/10' : ''}`}>
                <Badge tone={add ? 'success' : 'danger'} label={add ? 'Added' : 'Removed'} />
                <span>{label(c.item_key)}</span>
                {it?.admin_only && <span className="flex items-center gap-1 text-[11px] text-warning"><Lock size={11} /> Admin only line opened</span>}
                <span className="text-[11px] text-muted">{nameOf(c.changed_by)}, {fmt(c.changed_at)}{c.reason ? ` · ${c.reason}` : ''}</span>
                <button className="ml-auto text-[11px] text-muted hover:text-danger" onClick={() => void undo(c.item_key)}>Undo</button>
              </p>
            )
          })}
        </section>

        {!isAdminRole && (
          <section className="rounded-card border border-line bg-surface-2 p-3">
            <p className="mb-1.5 text-xs font-semibold text-muted">Add or remove one line for this person</p>
            <input value={q} onChange={(e) => { setQ(e.target.value); setPick('') }} placeholder="Search a page, tab, field or button" className="w-full rounded border border-line bg-surface px-3 py-1.5 text-sm" />
            {hits.length > 0 && !pick && (
              <ul className="mt-1 divide-y divide-line rounded border border-line bg-surface">
                {hits.map((i) => (
                  <li key={i.key}><button className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-surface-2" onClick={() => { setPick(i.key); setQ(i.label) }}>
                    <span className="flex-1">{i.label}</span>
                    {i.page && <span className="text-[11px] text-muted">{i.page}</span>}
                    {fromRole.has(i.key) ? <span className="text-[11px] text-success">From {fromRole.get(i.key)!.join(' + ')}</span> : <span className="text-[11px] text-muted">Not in role</span>}
                    {i.admin_only && <Lock size={11} className="text-warning" />}{i.money && <span className="text-[11px] text-warning">Money</span>}
                  </button></li>
                ))}
              </ul>
            )}
            {pick && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={needsReason ? 'Reason (required, Admin only line)' : 'Reason (optional)'} className="min-w-[14rem] flex-1 rounded border border-line bg-surface px-3 py-1.5 text-sm" />
                <Button size="sm" disabled={needsReason && !reason.trim()} onClick={() => void change(true)}>Add for {firstName(person.name)}</Button>
                <Button size="sm" variant="secondary" onClick={() => void change(false)}>Remove for {firstName(person.name)}</Button>
              </div>
            )}
          </section>
        )}
        {msg && <p className="text-xs text-muted">{msg}</p>}
      </Card>
    </div>
  )
}
