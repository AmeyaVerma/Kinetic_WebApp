import { useCallback, useEffect, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { loadContainers, type ContainerRow } from '../../lib/ffDocs'
import { cleanContainerNo, containerNoFormatProblem, grossFromNet, netWeightProblem, netWeightWarning } from '../../lib/entryRules'
import type { FfShipment } from '../../lib/types'

type Draft = { container_no: string; packages: string; net: string }
const EMPTY: Draft = { container_no: '', packages: '', net: '' }
const toDraft = (c: ContainerRow): Draft => ({ container_no: c.container_no, packages: c.packages ?? '', net: c.net_weight_kg?.toString() ?? '' })

/**
 * The containers of a booking (spec A11): "Number of containers", then one row per container with Container no., Packages, Net kg and
 * Gross kg (net + 2,500 kg, calculated). Add container stops at the number typed. The Cargo Arrival Notice and the Freight Certificate
 * are built from this list. Operations, Sales, Documentation and Admin may change it; others read it. The database enforces the same rules.
 */
export function FfContainersEditor({ shipment }: { shipment: FfShipment }) {
  const user = useCurrentUser()
  const canEdit = ['admin', 'ops', 'sales', 'documentation'].includes(String(user?.role))
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)
  const [rows, setRows] = useState<ContainerRow[]>([])
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [msg, setMsg] = useState('')
  const [note, setNote] = useState('')
  const [count, setCount] = useState(String(shipment.numberOfContainers ?? ''))

  const load = useCallback(async () => { if (shipment.dbId) setRows(await loadContainers(shipment.dbId)) }, [shipment.dbId])
  useEffect(() => { void load() }, [load])
  useEffect(() => { setCount(String(shipment.numberOfContainers ?? '')) }, [shipment.numberOfContainers])

  const limit = Number(shipment.numberOfContainers) || 0
  const atLimit = limit > 0 && rows.length >= limit
  const typedNo = cleanContainerNo(draft.container_no)
  const formatProblem = draft.container_no ? containerNoFormatProblem(draft.container_no) : null

  const saveCount = async () => {
    const n = Number(count)
    if (!Number.isInteger(n) || n < 1) { setMsg('Enter a whole number of containers, 1 or more.'); return }
    if (n < rows.length) { setMsg(`${rows.length} containers are already added. Remove ${rows.length - n} first, then lower the number.`); return }
    const { error } = await supabase.from('ff_shipments').update({ number_of_containers: String(n) }).eq('id', shipment.dbId)
    if (error) { setMsg(error.message); return }
    setMsg('')
    await fetchFfShipments()
  }

  const startNew = () => {
    if (!limit) { setMsg('Type the number of containers first.'); return }
    if (atLimit) { setMsg(`This booking has ${limit} container${limit === 1 ? '' : 's'} and ${rows.length} ${rows.length === 1 ? 'is' : 'are'} added. Raise the number to add another.`); return }
    setDraft({ ...EMPTY }); setEditing('new'); setMsg(''); setNote('')
  }
  const startEdit = (c: ContainerRow) => { setDraft(toDraft(c)); setEditing(c.id); setMsg(''); setNote('') }

  // A container already on another open booking is a warning that names that booking (it is not refused: a box can be re-used after it is released).
  const checkElsewhere = async (no: string) => {
    const { data } = await supabase.from('ff_containers').select('ff_shipment_id, ff_shipments!inner(ref, lc_closed, deleted_at)').eq('container_no', no).neq('ff_shipment_id', shipment.dbId ?? '')
    const open = ((data ?? []) as unknown as { ff_shipments: { ref: string; lc_closed: boolean | null; deleted_at: string | null } }[]).filter((r) => !r.ff_shipments.lc_closed && !r.ff_shipments.deleted_at)
    setNote(open.length ? `${no} is also on the open booking ${open.map((r) => r.ff_shipments.ref).join(', ')}.` : '')
  }

  const save = async () => {
    if (!typedNo) { setMsg('A container number is required.'); return }
    if (formatProblem) { setMsg(formatProblem); return }
    if (rows.some((r) => r.container_no === typedNo && r.id !== editing)) { setMsg(`${typedNo} is already on this booking.`); return }
    const net = draft.net.trim() ? Number(draft.net) : null
    if (net != null) { const p = netWeightProblem(net); if (p) { setMsg(p); return } }
    const row = { container_no: typedNo, packages: draft.packages.trim() || null, net_weight_kg: net, gross_weight_kg: net != null ? grossFromNet(net) : null }
    const { error } = editing === 'new'
      ? await supabase.from('ff_containers').insert({ ff_shipment_id: shipment.dbId, ...row })
      : await supabase.from('ff_containers').update(row).eq('id', editing as string)
    if (error) { setMsg(error.message); return }
    await checkElsewhere(typedNo)
    setEditing(null)
    setMsg('')
    await load()
    await fetchFfShipments()
  }
  const remove = async (id: string) => {
    const { error } = await supabase.from('ff_containers').delete().eq('id', id)
    setMsg(error ? error.message : '')
    await load()
    await fetchFfShipments()
  }

  const totalPk = rows.reduce((a, c) => a + (parseFloat((c.packages ?? '').replace(/,/g, '')) || 0), 0)
  const totalNet = rows.reduce((a, c) => a + (Number(c.net_weight_kg) || 0), 0)
  const totalGross = rows.reduce((a, c) => a + (Number(c.gross_weight_kg) || 0), 0)
  const netWarn = draft.net ? netWeightWarning(Number(draft.net)) : null

  const form = (
    <tr className="bg-surface-2/40">
      <td className="px-2 py-2">
        <TextInput value={draft.container_no} onChange={(e) => setDraft((d) => ({ ...d, container_no: cleanContainerNo(e.target.value) }))} maxLength={11} placeholder="CSQU3054383" />
        {formatProblem && <p className="mt-1 text-[10px] text-accent-coral">{formatProblem}</p>}
      </td>
      <td className="px-2 py-2"><TextInput value={draft.packages} onChange={(e) => setDraft((d) => ({ ...d, packages: e.target.value }))} placeholder="1,515" /></td>
      <td className="px-2 py-2">
        <TextInput type="number" value={draft.net} onChange={(e) => setDraft((d) => ({ ...d, net: e.target.value }))} />
        {netWarn && <p className="mt-1 text-[10px] text-[#B45309]">{netWarn}</p>}
      </td>
      <td className="px-2 py-2 font-mono text-xs text-muted">{draft.net && Number(draft.net) > 0 ? grossFromNet(Number(draft.net)) : '—'}</td>
      <td className="px-2 py-2 text-right whitespace-nowrap">
        <Button size="sm" onClick={() => void save()}>Save</Button>
        <Button size="sm" variant="ghost" onClick={() => { setEditing(null); setMsg('') }}>Cancel</Button>
      </td>
    </tr>
  )

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-end gap-2">
          <label className="text-[11px] font-semibold uppercase tracking-wide text-muted">
            Number of containers
            <TextInput className="mt-1 w-28" type="number" min={1} value={count} disabled={!canEdit} onChange={(e) => setCount(e.target.value)} onBlur={() => { if (canEdit && count !== String(shipment.numberOfContainers ?? '') && count) void saveCount() }} />
          </label>
          <p className="pb-2 text-[11px] text-muted">{rows.length} added{limit ? ` of ${limit}` : ''}</p>
        </div>
        {canEdit && editing === null && <Button size="sm" variant="secondary" disabled={atLimit} onClick={startNew}><Plus size={13} /> Add container</Button>}
      </div>
      <div className="overflow-x-auto rounded-card border border-line">
        <table className="w-full min-w-[36rem] text-left text-sm">
          <thead>
            <tr className="border-b border-line bg-surface-2/60 text-[11px] uppercase tracking-wide text-muted">
              <th className="px-3 py-2 font-medium">Container no.</th><th className="px-3 py-2 font-medium">Packages</th><th className="px-3 py-2 font-medium">Net kg</th><th className="px-3 py-2 font-medium">Gross kg</th><th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => editing === c.id ? <FormRow key={c.id}>{form}</FormRow> : (
              <tr key={c.id} className="border-b border-line last:border-0">
                <td className="px-3 py-2 font-mono text-xs">{c.container_no}</td>
                <td className="px-3 py-2 text-xs">{c.packages ?? '—'}</td>
                <td className="px-3 py-2 font-mono text-xs">{c.net_weight_kg ?? '—'}</td>
                <td className="px-3 py-2 font-mono text-xs">{c.gross_weight_kg ?? '—'}</td>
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
            {rows.length === 0 && editing === null && <tr><td colSpan={5} className="px-4 py-6 text-center text-sm text-muted">Add the containers. The Cargo Arrival Notice and the Freight Certificate need them.</td></tr>}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="border-t border-line bg-surface-2/40 text-xs font-semibold">
                <td className="px-3 py-2">Total</td><td className="px-3 py-2">{totalPk ? totalPk.toLocaleString() : '—'}</td><td className="px-3 py-2 font-mono">{totalNet || '—'}</td><td className="px-3 py-2 font-mono">{totalGross || '—'}</td><td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {note && <p className="text-xs text-[#B45309]">{note}</p>}
      {msg && <p className="text-xs text-accent-coral">{msg}</p>}
    </div>
  )
}

// the edit form is one table row; keyed wrapper so React keeps its inputs while typing
function FormRow({ children }: { children: React.ReactNode }) { return <>{children}</> }
