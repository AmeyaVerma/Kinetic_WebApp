import { useCallback, useEffect, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { loadContainers, type ContainerRow } from '../../lib/ffDocs'
import { containerNumberProblem } from '../../lib/ffDocMath'
import type { FfShipment } from '../../lib/types'

const SIZES = ["20' GP", "40' GP", "40' HC", "20' HD", "20' RF", "40' RF", "20' OT", "40' OT"]
type Draft = { container_no: string; size_type: string; seal_no: string; packages: string; gross: string; net: string; description: string }
const EMPTY: Draft = { container_no: '', size_type: '', seal_no: '', packages: '', gross: '', net: '', description: '' }
const toDraft = (c: ContainerRow): Draft => ({ container_no: c.container_no, size_type: c.size_type ?? '', seal_no: c.seal_no ?? '', packages: c.packages ?? '', gross: c.gross_weight_kg?.toString() ?? '', net: c.net_weight_kg?.toString() ?? '', description: c.description ?? '' })

/**
 * The containers of a booking: number, size / type, seal, packages, gross and net weight, description. The Cargo Arrival Notice and
 * the Freight Certificate are built from this list. Operations, Sales, Documentation and Admin may change it; others read it.
 */
export function FfContainersEditor({ shipment }: { shipment: FfShipment }) {
  const user = useCurrentUser()
  const canEdit = ['admin', 'ops', 'sales', 'documentation'].includes(String(user?.role))
  const [rows, setRows] = useState<ContainerRow[]>([])
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [msg, setMsg] = useState('')
  const [confirmed, setConfirmed] = useState(false)

  const load = useCallback(async () => { if (shipment.dbId) setRows(await loadContainers(shipment.dbId)) }, [shipment.dbId])
  useEffect(() => { void load() }, [load])

  const set = (k: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement>) => setDraft((d) => ({ ...d, [k]: e.target.value }))
  const startNew = () => { setDraft({ ...EMPTY, packages: rows.length === 0 ? (shipment.packages ?? '') : '', description: shipment.commodity ?? '' }); setEditing('new'); setMsg('') }
  const startEdit = (c: ContainerRow) => { setDraft(toDraft(c)); setEditing(c.id); setMsg('') }

  const save = async () => {
    if (!draft.container_no.trim()) { setMsg('A container number is required.'); return }
    // ISO 6346: 4 letters and 7 digits with a check digit. A wrong one is refused unless the person confirms it is as written on the box.
    const problem = containerNumberProblem(draft.container_no)
    if (problem && !confirmed) { setMsg(problem + ' Tick “Number is correct as written” to save it anyway.'); return }
    const row = {
      container_no: draft.container_no.trim().toUpperCase(), size_type: draft.size_type.trim() || null, seal_no: draft.seal_no.trim() || null,
      packages: draft.packages.trim() || null, gross_weight_kg: draft.gross.trim() ? Number(draft.gross) : null, net_weight_kg: draft.net.trim() ? Number(draft.net) : null,
      description: draft.description.trim() || null,
    }
    const { error } = editing === 'new'
      ? await supabase.from('ff_containers').insert({ ff_shipment_id: shipment.dbId, ...row })
      : await supabase.from('ff_containers').update(row).eq('id', editing as string)
    if (error) { setMsg(error.message); return }
    setEditing(null)
    setConfirmed(false)
    await load()
  }
  const remove = async (id: string) => {
    const { error } = await supabase.from('ff_containers').delete().eq('id', id)
    setMsg(error ? error.message : '')
    await load()
  }

  const form = (
    <tr className="bg-surface-2/40">
      <td className="px-2 py-2"><TextInput value={draft.container_no} onChange={set('container_no')} placeholder="ABCU1234567" /></td>
      <td className="px-2 py-2"><TextInput list="ff-size-list" value={draft.size_type} onChange={set('size_type')} placeholder="20' GP" /></td>
      <td className="px-2 py-2"><TextInput value={draft.seal_no} onChange={set('seal_no')} /></td>
      <td className="px-2 py-2"><TextInput value={draft.description} onChange={set('description')} /></td>
      <td className="px-2 py-2"><TextInput value={draft.packages} onChange={set('packages')} placeholder="1,515 CTN" /></td>
      <td className="px-2 py-2"><TextInput type="number" value={draft.gross} onChange={set('gross')} /></td>
      <td className="px-2 py-2"><TextInput type="number" value={draft.net} onChange={set('net')} /></td>
      <td className="px-2 py-2 text-right whitespace-nowrap">
        <label className="mb-1 flex items-center justify-end gap-1 text-[10px] text-muted"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />Number is correct as written</label>
        <Button size="sm" onClick={() => void save()}>Save</Button>
        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
      </td>
    </tr>
  )

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Containers ({rows.length})</p>
        {canEdit && editing === null && <Button size="sm" variant="secondary" onClick={startNew}><Plus size={13} /> Add container</Button>}
      </div>
      <div className="overflow-x-auto rounded-card border border-line">
        <table className="w-full min-w-[56rem] text-left text-sm">
          <thead>
            <tr className="border-b border-line bg-surface-2/60 text-[11px] uppercase tracking-wide text-muted">
              <th className="px-3 py-2 font-medium">Container no.</th><th className="px-3 py-2 font-medium">Size / type</th><th className="px-3 py-2 font-medium">Seal no.</th>
              <th className="px-3 py-2 font-medium">Description</th><th className="px-3 py-2 font-medium">Packages</th><th className="px-3 py-2 font-medium">Gross kg</th><th className="px-3 py-2 font-medium">Net kg</th><th className="w-24 px-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => editing === c.id ? <FormRow key={c.id}>{form}</FormRow> : (
              <tr key={c.id} className="border-b border-line last:border-0">
                <td className="px-3 py-2 font-mono text-xs">{c.container_no}</td><td className="px-3 py-2 text-xs">{c.size_type ?? '—'}</td><td className="px-3 py-2 text-xs">{c.seal_no ?? '—'}</td>
                <td className="px-3 py-2 text-xs">{c.description ?? '—'}</td><td className="px-3 py-2 text-xs">{c.packages ?? '—'}</td>
                <td className="px-3 py-2 font-mono text-xs">{c.gross_weight_kg ?? '—'}</td><td className="px-3 py-2 font-mono text-xs">{c.net_weight_kg ?? '—'}</td>
                <td className="px-2 py-2 text-right whitespace-nowrap">
                  {canEdit && editing === null && (
                    <>
                      <button type="button" onClick={() => startEdit(c)} className="mr-2 text-muted hover:text-heading" title="Edit"><Pencil size={13} /></button>
                      <button type="button" onClick={() => void remove(c.id)} className="text-muted hover:text-accent-coral" title="Remove"><Trash2 size={13} /></button>
                    </>
                  )}
                </td>
              </tr>
            ))}
            {editing === 'new' && form}
            {rows.length === 0 && editing === null && <tr><td colSpan={8} className="px-4 py-6 text-center text-sm text-muted">No containers yet. The Cargo Arrival Notice and the Freight Certificate need at least one.</td></tr>}
          </tbody>
        </table>
      </div>
      <datalist id="ff-size-list">{SIZES.map((s) => <option key={s} value={s} />)}</datalist>
      {msg && <p className="text-xs text-accent-coral">{msg}</p>}
    </div>
  )
}

// the edit form is one table row; keyed wrapper so React keeps its inputs while typing
function FormRow({ children }: { children: React.ReactNode }) { return <>{children}</> }
