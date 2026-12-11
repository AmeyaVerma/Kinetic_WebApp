import { useCallback, useEffect, useMemo, useState } from 'react'
import { Lock, Search, Copy, Save } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'

/* Redesign T4 (pages 37, 39, 41, 44): roles with See / Edit / Approve per line, for the active company.
   Reads and writes the new tables (access_items, roles, role_grants). Writes are Admin-only at the database. */

export interface AccItem { key: string; label: string; page: string | null; admin_only: boolean; money: boolean }
export interface AccRole { id: string; name: string; is_admin: boolean; sort: number }
export interface AccGrant { role_id: string; item_key: string; see: boolean; edit: boolean; approve: boolean }
type Lv = { see: boolean; edit: boolean; approve: boolean }

export function useAccessModel() {
  const company = useAuthStore((s) => s.activeCompanyId)
  const [items, setItems] = useState<AccItem[]>([])
  const [roles, setRoles] = useState<AccRole[]>([])
  const [grants, setGrants] = useState<AccGrant[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(async () => {
    if (!company) return
    setLoading(true)
    const [i, r, g] = await Promise.all([
      supabase.from('access_items').select('key,label,page,admin_only,money,sort').eq('company_id', company).order('page').order('sort').order('key').limit(2000),
      supabase.from('roles').select('id,name,is_admin,sort').eq('company_id', company).order('sort'),
      supabase.from('role_grants').select('role_id,item_key,see,edit,approve').eq('company_id', company).limit(20000),
    ])
    if (i.error || r.error || g.error) setErr((i.error ?? r.error ?? g.error)!.message)
    setItems((i.data ?? []) as AccItem[])
    setRoles((r.data ?? []) as AccRole[])
    setGrants((g.data ?? []) as AccGrant[])
    setLoading(false)
  }, [company])
  useEffect(() => { void load() }, [load])
  return { company, items, roles, grants, loading, err, reload: load }
}

const FILTERS = ['All', 'Money and Admin only', 'Changed'] as const

export function RolesEditor() {
  const { company, items, roles, grants, loading, err, reload } = useAccessModel()
  const [roleId, setRoleId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Record<string, Lv>>({})
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('All')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const role = roles.find((r) => r.id === roleId) ?? roles.find((r) => !r.is_admin) ?? roles[0]
  const saved = useMemo(() => {
    const m: Record<string, Lv> = {}
    for (const g of grants) if (g.role_id === role?.id) m[g.item_key] = { see: g.see, edit: g.edit, approve: g.approve }
    return m
  }, [grants, role?.id])
  useEffect(() => { setDraft(saved) }, [saved])

  const lv = (k: string): Lv => draft[k] ?? { see: false, edit: false, approve: false }
  const changed = (k: string) => JSON.stringify(lv(k)) !== JSON.stringify(saved[k] ?? { see: false, edit: false, approve: false })
  const seeCount = (rid: string) => grants.filter((g) => g.role_id === rid && g.see).length

  const set = (k: string, part: Partial<Lv>) => {
    setDraft((d) => {
      const cur = d[k] ?? { see: false, edit: false, approve: false }
      let n = { ...cur, ...part }
      if (!n.see) n = { see: false, edit: false, approve: false }
      else if ((part.edit || part.approve) && !n.see) n.see = true
      if ((part.edit || part.approve) && !cur.see) n.see = true
      return { ...d, [k]: n }
    })
  }

  const shown = items.filter((i) => {
    if (filter === 'Money and Admin only' && !(i.money || i.admin_only)) return false
    if (filter === 'Changed' && !changed(i.key)) return false
    if (q.trim() && !`${i.label} ${i.key} ${i.page ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())) return false
    return true
  })
  const pages = useMemo(() => {
    const m = new Map<string, AccItem[]>()
    for (const i of shown) { const p = i.page ?? 'Other'; m.set(p, [...(m.get(p) ?? []), i]) }
    return [...m.entries()]
  }, [shown])

  const togglePage = (list: AccItem[], on: boolean) => {
    setDraft((d) => {
      const n = { ...d }
      for (const i of list) if (!i.admin_only) n[i.key] = on ? { see: true, edit: n[i.key]?.edit ?? false, approve: n[i.key]?.approve ?? false } : { see: false, edit: false, approve: false }
      return n
    })
  }

  const dirty = items.some((i) => changed(i.key))
  const save = async () => {
    if (!role || !company) return
    setBusy(true); setMsg(null)
    const up: AccGrant[] = []; const del: string[] = []
    for (const i of items) {
      if (!changed(i.key)) continue
      const l = lv(i.key)
      if (!l.see) del.push(i.key)
      else up.push({ role_id: role.id, item_key: i.key, see: true, edit: l.edit, approve: l.approve })
    }
    let e: string | null = null
    if (up.length) {
      const r = await supabase.from('role_grants').upsert(up.map((u) => ({ ...u, company_id: company })), { onConflict: 'role_id,item_key' })
      if (r.error) e = r.error.message
    }
    if (!e && del.length) {
      const r = await supabase.from('role_grants').delete().eq('role_id', role.id).in('item_key', del)
      if (r.error) e = r.error.message
    }
    setBusy(false)
    setMsg(e ?? `Saved ${up.length + del.length} changes to ${role.name}.`)
    if (!e) await reload()
  }

  const duplicate = async () => {
    if (!role || !company) return
    const name = window.prompt(`Name for the copy of ${role.name}`)?.trim()
    if (!name) return
    setBusy(true)
    const r = await supabase.from('roles').insert({ company_id: company, name, sort: roles.length + 1 }).select('id').single()
    if (r.error || !r.data) { setBusy(false); setMsg(r.error?.message ?? 'Could not copy'); return }
    const copy = grants.filter((g) => g.role_id === role.id).map((g) => ({ ...g, role_id: r.data.id, company_id: company }))
    if (copy.length) await supabase.from('role_grants').insert(copy)
    setBusy(false); setMsg(`Created ${name}.`); await reload(); setRoleId(r.data.id)
  }

  if (loading) return <Card className="p-5 text-sm text-muted">Loading roles…</Card>
  if (err) return <Card className="p-5 text-sm text-danger">{err}</Card>
  const total = items.filter((i) => !i.admin_only).length

  return (
    <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
      <Card className="h-fit p-2">
        {roles.map((r) => (
          <button key={r.id} onClick={() => setRoleId(r.id)} className={`flex w-full items-center justify-between rounded px-3 py-2 text-left text-sm hover:bg-surface-2 ${r.id === role?.id ? 'bg-primary/10 font-semibold text-heading' : 'text-body'}`}>
            <span>{r.name}</span>
            <span className="text-[11px] text-muted">{r.is_admin ? 'all' : `${seeCount(r.id)} of ${total}`}</span>
          </button>
        ))}
      </Card>
      <div className="space-y-3">
        <Card className="flex flex-wrap items-center gap-3 p-3">
          <div className="flex items-center gap-1 rounded border border-line px-2 py-1"><Search size={14} className="text-muted" /><input className="w-52 bg-transparent text-sm outline-none" placeholder="Search a page, tab, field or button" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          {FILTERS.map((f) => <button key={f} onClick={() => setFilter(f)} className={`rounded px-2 py-1 text-xs ${filter === f ? 'bg-primary text-white' : 'border border-line text-muted'}`}>{f}</button>)}
          <div className="ml-auto flex gap-2">
            <Button size="sm" variant="secondary" onClick={duplicate} disabled={busy || !role}><Copy size={14} /> Duplicate</Button>
            <Button size="sm" onClick={save} disabled={busy || !dirty || !!role?.is_admin}><Save size={14} /> Save</Button>
          </div>
        </Card>
        {msg && <p className="text-xs text-muted">{msg}</p>}
        {role?.is_admin && <Card className="p-4 text-sm text-muted">Admin has every line, so there is nothing to tick.</Card>}
        {!role?.is_admin && pages.map(([page, list]) => {
          const open = list.filter((i) => !i.admin_only)
          const on = open.filter((i) => lv(i.key).see).length
          return (
            <Card key={page} className="overflow-hidden">
              <div className="flex items-center gap-3 border-b border-line bg-surface-2 px-4 py-2">
                <input type="checkbox" checked={open.length > 0 && on === open.length} ref={(el) => { if (el) el.indeterminate = on > 0 && on < open.length }} onChange={(e) => togglePage(list, e.target.checked)} />
                <p className="text-sm font-semibold text-heading">{page}</p>
                {on > 0 && on < open.length && <span className="text-[11px] text-muted">Some inside ({on} of {open.length})</span>}
                <div className="ml-auto grid grid-cols-3 gap-6 pr-2 text-[11px] font-semibold text-muted"><span>See</span><span>Edit</span><span>Approve</span></div>
              </div>
              {list.map((i) => {
                const l = lv(i.key)
                return (
                  <div key={i.key} className={`flex items-center gap-3 border-b border-line px-4 py-2 last:border-0 ${changed(i.key) ? 'bg-primary/5' : ''}`}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] text-heading">{i.label}</p>
                      <p className="font-mono text-[10px] text-muted">{i.key}</p>
                    </div>
                    {i.money && <Badge tone="warn" label="Money" />}
                    {i.admin_only ? <span className="flex items-center gap-1 text-[11px] text-warning"><Lock size={12} /> Admin only</span> : (
                      <div className="grid grid-cols-3 gap-6 pr-2">
                        <input type="checkbox" checked={l.see} onChange={(e) => set(i.key, { see: e.target.checked })} />
                        <input type="checkbox" checked={l.edit} onChange={(e) => set(i.key, { edit: e.target.checked })} />
                        <input type="checkbox" checked={l.approve} onChange={(e) => set(i.key, { approve: e.target.checked })} />
                      </div>
                    )}
                  </div>
                )
              })}
            </Card>
          )
        })}
      </div>
    </div>
  )
}

/* Page 39 / compare: every role side by side. Click a cell to cycle none > S > SE > SEA for that role. */
export function CompareRoles() {
  const { company, items, roles, grants, loading, reload } = useAccessModel()
  const [onlyDiff, setOnlyDiff] = useState(false)
  const [onlyMoney, setOnlyMoney] = useState(false)
  const [q, setQ] = useState('')
  const cell = (rid: string, k: string) => grants.find((g) => g.role_id === rid && g.item_key === k)
  const txt = (g?: AccGrant) => (!g || !g.see ? '--' : g.approve ? 'SEA' : g.edit ? 'SE' : 'S')
  const cols = roles.filter((r) => !r.is_admin)
  const rows = items.filter((i) => {
    if (onlyMoney && !(i.money || i.admin_only)) return false
    if (q.trim() && !`${i.label} ${i.key}`.toLowerCase().includes(q.trim().toLowerCase())) return false
    if (onlyDiff && new Set(cols.map((r) => txt(cell(r.id, i.key)))).size < 2) return false
    return true
  }).slice(0, 400)
  const cycle = async (rid: string, i: AccItem) => {
    if (i.admin_only || !company) return
    const cur = txt(cell(rid, i.key))
    const next = cur === '--' ? 'S' : cur === 'S' ? 'SE' : cur === 'SE' ? 'SEA' : '--'
    if (next === '--') await supabase.from('role_grants').delete().eq('role_id', rid).eq('item_key', i.key)
    else await supabase.from('role_grants').upsert({ role_id: rid, company_id: company, item_key: i.key, see: true, edit: next !== 'S', approve: next === 'SEA' }, { onConflict: 'role_id,item_key' })
    await reload()
  }
  if (loading) return <Card className="p-5 text-sm text-muted">Loading…</Card>
  return (
    <div className="space-y-3">
      <Card className="flex flex-wrap items-center gap-3 p-3 text-xs">
        <input className="rounded border border-line px-2 py-1 text-sm" placeholder="Search a line" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="flex items-center gap-1"><input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} /> Differences only</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={onlyMoney} onChange={(e) => setOnlyMoney(e.target.checked)} /> Money and Admin only</label>
        <span className="text-muted">S = See, E = Edit, A = Approve. Click a cell to change that role. First 400 matching lines shown.</span>
      </Card>
      <Card className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead><tr className="border-b border-line bg-surface-2"><th className="px-3 py-2">Line</th>{cols.map((r) => <th key={r.id} className="px-3 py-2">{r.name}</th>)}</tr></thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i.key} className="border-b border-line last:border-0">
                <td className="px-3 py-1.5"><p className="text-[13px] text-heading">{i.label}</p><p className="font-mono text-[10px] text-muted">{i.page} · {i.key}</p></td>
                {cols.map((r) => (
                  <td key={r.id} className={`px-3 py-1.5 ${i.admin_only ? 'text-warning' : 'cursor-pointer hover:bg-surface-2'}`} onClick={() => void cycle(r.id, i)}>
                    {i.admin_only ? <span className="flex items-center gap-1"><Lock size={11} /> Admin only</span> : txt(cell(r.id, i.key))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  )
}
