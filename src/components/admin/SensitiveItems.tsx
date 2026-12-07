import { useCallback, useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { Loading } from '../ui/Loading'
import { supabase } from '../../lib/supabaseClient'

interface Row { item: string; module: string; label: string; locked: boolean; can_view: boolean; can_edit: boolean; view_set?: boolean; is_set?: boolean }

/**
 * R1b (spec 12.2): the second level of the Access matrix. One row per Sensitive item with a View and an Edit tick, for one person or for one role.
 * A person's own tick beats the role's tick, which beats the item's default. Edit needs View. A change applies on the person's next request
 * (nothing is cached on the server) and is in the audit trail. The server refuses these calls for anyone but an Admin.
 */
export function SensitiveItems({ person, role, title }: { person?: { userId: string; name: string }; role?: string; title?: string }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const load = useCallback(async () => {
    const { data, error } = person ? await supabase.rpc('person_sensitive', { p_user: person.userId }) : await supabase.rpc('role_sensitive', { p_role: role })
    if (error) { setMsg({ ok: false, text: /could not find the function/i.test(error.message) ? 'Sensitive items are not switched on yet.' : error.message }); setRows([]); return }
    setRows((data as Row[]) ?? [])
  }, [person, role])
  useEffect(() => { void load() }, [load])

  const call = async (fn: string, args: Record<string, unknown>, ok: string) => {
    const { error } = await supabase.rpc(fn, args)
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: ok })
    await load()
  }
  const set = (r: Row, view: boolean, edit: boolean) => person
    ? call('set_sensitive_access', { p_user: person.userId, p_item: r.item, p_view: view, p_edit: view && edit }, `${r.label}: ${view ? (edit ? 'view and edit' : 'view only') : 'hidden'} for ${person.name}. It applies on their next request.`)
    : call('set_sensitive_role_default', { p_role: role, p_item: r.item, p_view: view, p_edit: view && edit }, `${r.label}: ${view ? (edit ? 'view and edit' : 'view only') : 'hidden'} for the role by default. It applies on their next request.`)
  const reset = (r: Row) => person
    ? call('clear_sensitive_access', { p_user: person.userId, p_item: r.item }, `${r.label}: back to the role default.`)
    : call('clear_sensitive_role_default', { p_role: role, p_item: r.item }, `${r.label}: back to the built-in default.`)

  if (!rows) return <Loading />
  if (!rows.length) return msg ? <p className="text-sm text-muted">{msg.text}</p> : null
  return (
    <Card className="overflow-hidden" data-testid="sensitive-items">
      <div className="border-b border-line px-5 py-3">
        <p className="text-sm font-semibold text-heading">{title ?? 'Sensitive items'}</p>
        <p className="text-xs text-muted">Below each module: the figures and settings that need their own permission. The server enforces every tick, also for direct requests, exports and printing. Admin always has all of them.</p>
      </div>
      {msg && <p className={`px-5 pt-2 text-xs ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}
      <table className="w-full text-left text-sm">
        <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted"><th className="px-5 py-2 font-medium">Item</th><th className="px-3 py-2 font-medium">View</th><th className="px-3 py-2 font-medium">Edit</th><th className="px-3 py-2 font-medium" /></tr></thead>
        <tbody>
          {rows.map((r) => {
            const own = person ? r.view_set : r.is_set
            return (
              <tr key={r.item} className="border-b border-line last:border-0">
                <td className="px-5 py-2.5"><p className="text-[13px] text-heading">{r.label}</p><p className="text-[11px] text-muted">{r.module}</p></td>
                {r.locked ? <td colSpan={2} className="px-3 py-2.5 text-xs text-muted">Admin only for now</td> : (
                  <>
                    <td className="px-3 py-2.5"><input type="checkbox" className="accent-primary" checked={r.can_view} aria-label={`View ${r.label}`} onChange={(e) => void set(r, e.target.checked, e.target.checked && r.can_edit)} /></td>
                    <td className="px-3 py-2.5"><input type="checkbox" className="accent-primary" checked={r.can_edit} disabled={!r.can_view} aria-label={`Edit ${r.label}`} onChange={(e) => void set(r, true, e.target.checked)} /></td>
                  </>
                )}
                <td className="px-3 py-2.5 text-[11px] text-muted">{r.locked ? '' : own ? <button className="text-link hover:underline" onClick={() => void reset(r)}>{person ? 'set for this person · reset' : 'set for this role · reset'}</button> : person ? 'role default' : 'built-in default'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </Card>
  )
}
