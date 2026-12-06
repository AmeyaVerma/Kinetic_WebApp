import { useCallback, useEffect, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { loadContainers, type ContainerRow } from '../../lib/ffDocs'
import { cleanContainerNo, containerNoFormatProblem, netWeightProblem, netWeightWarning } from '../../lib/entryRules'
import type { FfShipment } from '../../lib/types'

type Draft = { container_no: string; type: string; seal: string; custom: string; packages: string; net: string; gross: string; vgm: string }
const EMPTY: Draft = { container_no: '', type: '', seal: '', custom: '', packages: '', net: '', gross: '', vgm: '' }
const toDraft = (c: ContainerRow): Draft => ({ container_no: c.container_no, type: c.size_type ?? '', seal: c.seal_no ?? '', custom: c.custom_seal_no ?? '', packages: c.packages ?? '', net: c.net_weight_kg?.toString() ?? '', gross: c.gross_weight_kg?.toString() ?? '', vgm: c.vgm_kg?.toString() ?? '' })

/**
 * The containers of a booking (spec A11): "Number of containers", then one row per container with Container no., Packages, Net kg and
 * Gross kg (typed; 7 Dec: no automatic +2,500 kg). Add container stops at the number typed. The Cargo Arrival Notice and the Freight Certificate
 * are built from this list. Operations, Sales, Documentation and Admin may change it; others read it. The database enforces the same rules.
 */
/** The company's own container types (7 Dec, Phase 12): a pick, never free text. `size` is the box length in feet (VGM uses it). */
export function useContainerTypes(): { name: string; size: number | null }[] {
  const tenant = useAuthStore((s) => s.activeCompanyId)
  const [list, setList] = useState<{ name: string; size: number | null }[]>([])
  useEffect(() => {
    if (!tenant) return
    let live = true
    void supabase.from('container_types').select('name, size_ft').eq('tenant_id', tenant).eq('active', true).order('size_ft').order('name')
      .then(({ data }) => { if (live) setList(((data as { name: string; size_ft: number | null }[] | null) ?? []).map((r) => ({ name: r.name, size: r.size_ft }))) })
    return () => { live = false }
  }, [tenant])
  return list
}

export function FfContainersEditor({ shipment }: { shipment: FfShipment }) {
  const types = useContainerTypes()
  // 20' adds 2,500 kg and 40' adds 4,000 kg; the size comes from the container-type master, else the code's first two digits.
  const tareFor = (type: string): number | null => {
    const size = types.find((t) => t.name === type)?.size ?? (Number(type.trim().slice(0, 2)) || null)
    return size === 20 ? 2500 : size === 40 ? 4000 : null
  }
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
    if (!draft.type.trim()) { setMsg('Pick the container type.'); return }
    if (types.length && !types.some((t) => t.name === draft.type.trim())) { setMsg(`"${draft.type}" is not a container type in the master. Pick one from the list.`); return }
    if (!typedNo) { setMsg('A container number is required.'); return }
    if (formatProblem) { setMsg(formatProblem); return }
    if (rows.some((r) => r.container_no === typedNo && r.id !== editing)) { setMsg(`${typedNo} is already on this booking.`); return }
    const net = draft.net.trim() ? Number(draft.net) : null
    if (net != null) { const p = netWeightProblem(net); if (p) { setMsg(p); return } }
    const gross = draft.gross.trim() ? Number(draft.gross) : null
    if (gross != null && (!Number.isFinite(gross) || gross <= 0)) { setMsg('Gross weight must be a number above 0.'); return }
    // 7 Dec (Phase 11): VGM is gross + tare for 20' and 40' (the server computes it); any other size is typed.
    const tare = tareFor(draft.type)
    const vgm = tare != null ? (gross != null ? gross + tare : null) : (draft.vgm.trim() ? Number(draft.vgm) : null)
    if (vgm != null && (!Number.isFinite(vgm) || vgm <= 0)) { setMsg('VGM must be a number above 0.'); return }
    const row = { container_no: typedNo, size_type: draft.type.trim() || null, seal_no: draft.seal.trim() || null, custom_seal_no: draft.custom.trim() || null, packages: draft.packages.trim() || null, net_weight_kg: net, gross_weight_kg: gross, vgm_kg: vgm }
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
  const totalVgm = rows.reduce((a, c) => a + (Number(c.vgm_kg) || 0), 0)
  const draftTare = tareFor(draft.type)
  const netWarn = draft.net ? netWeightWarning(Number(draft.net)) : null

  const form = (
    <tr className="bg-surface-2/40">
      <td className="px-2 py-2">
        <TextInput value={draft.container_no} onChange={(e) => setDraft((d) => ({ ...d, container_no: cleanContainerNo(e.target.value) }))} maxLength={11} placeholder="CSQU3054383" />
        {formatProblem && <p className="mt-1 text-[10px] text-accent-coral">{formatProblem}</p>}
      </td>
      <td className="px-2 py-2">
        <Select value={draft.type} onChange={(e) => setDraft((d) => ({ ...d, type: e.target.value }))}>
          <option value="">Pick…</option>
          {draft.type && !types.some((t) => t.name === draft.type) && <option value={draft.type}>{draft.type} (old, not in the master)</option>}
          {types.map((t) => <option key={t.name}>{t.name}</option>)}
        </Select>
      </td>
      <td className="px-2 py-2"><TextInput value={draft.seal} onChange={(e) => setDraft((d) => ({ ...d, seal: e.target.value }))} /></td>
      <td className="px-2 py-2"><TextInput value={draft.custom} onChange={(e) => setDraft((d) => ({ ...d, custom: e.target.value }))} /></td>
      <td className="px-2 py-2"><TextInput value={draft.packages} onChange={(e) => setDraft((d) => ({ ...d, packages: e.target.value }))} placeholder="1,515" /></td>
      <td className="px-2 py-2">
        <TextInput type="number" value={draft.net} onChange={(e) => setDraft((d) => ({ ...d, net: e.target.value }))} />
        {netWarn && <p className="mt-1 text-[10px] text-wa">{netWarn}</p>}
      </td>
      <td className="px-2 py-2"><TextInput type="number" value={draft.gross} onChange={(e) => setDraft((d) => ({ ...d, gross: e.target.value }))} /></td>
      <td className="px-2 py-2">
        {draftTare != null
          ? <p className="px-1 font-mono text-xs" title={`Gross + ${draftTare.toLocaleString()} kg`}>{draft.gross ? (Number(draft.gross) + draftTare).toLocaleString() : '—'}</p>
          : <TextInput type="number" value={draft.vgm} placeholder={draft.type ? 'Type it' : ''} onChange={(e) => setDraft((d) => ({ ...d, vgm: e.target.value }))} />}
      </td>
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
        <table className="w-full min-w-[48rem] text-left text-sm">
          <thead>
            <tr className="border-b border-line bg-surface-2/60 text-[11px] uppercase tracking-wide text-muted">
              <th className="px-3 py-2 font-medium">Container no.</th><th className="px-3 py-2 font-medium">Type</th><th className="px-3 py-2 font-medium">Seal no.</th><th className="px-3 py-2 font-medium">Custom seal</th><th className="px-3 py-2 font-medium">Packages</th><th className="px-3 py-2 font-medium">Net kg</th><th className="px-3 py-2 font-medium">Gross kg</th><th className="px-3 py-2 font-medium" title="20': gross + 2,500 kg. 40': gross + 4,000 kg. Other sizes are typed.">VGM kg</th><th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => editing === c.id ? <FormRow key={c.id}>{form}</FormRow> : (
              <tr key={c.id} className="border-b border-line last:border-0">
                <td className="px-3 py-2 font-mono text-xs">{c.container_no}</td>
                <td className="px-3 py-2 text-xs">{c.size_type ?? '—'}</td>
                <td className="px-3 py-2 font-mono text-xs">{c.seal_no ?? '—'}</td>
                <td className="px-3 py-2 font-mono text-xs">{c.custom_seal_no ?? '—'}</td>
                <td className="px-3 py-2 text-xs">{c.packages ?? '—'}</td>
                <td className="px-3 py-2 font-mono text-xs">{c.net_weight_kg ?? '—'}</td>
                <td className="px-3 py-2 font-mono text-xs">{c.gross_weight_kg ?? '—'}</td>
                <td className="px-3 py-2 font-mono text-xs">{c.vgm_kg ?? '—'}</td>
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
            {rows.length === 0 && editing === null && <tr><td colSpan={9} className="px-4 py-6 text-center text-sm text-muted">Add the containers. The Cargo Arrival Notice and the Freight Certificate need them.</td></tr>}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="border-t border-line bg-surface-2/40 text-xs font-semibold">
                <td className="px-3 py-2">Total</td><td /><td /><td /><td className="px-3 py-2">{totalPk ? totalPk.toLocaleString() : '—'}</td><td className="px-3 py-2 font-mono">{totalNet || '—'}</td><td className="px-3 py-2 font-mono">{totalGross || '—'}</td><td className="px-3 py-2 font-mono">{totalVgm || '—'}</td><td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {note && <p className="text-xs text-wa">{note}</p>}
      {msg && <p className="text-xs text-accent-coral">{msg}</p>}
      {rows.length > 0 && <ContainerDates shipment={shipment} rows={rows} canEdit={canEdit} />}
    </div>
  )
}

/** 7 Dec (Phase 14): container activities by direction. Imports: Port in, Port out, CFS in, CFS out, Empty return.
 *  Exports: Empty picked up, Port in (gated in), Loaded. No discharge and no empty yard any more. */
const IMPORT_STEPS: { key: string; label: string }[] = [
  { key: 'port_in', label: 'Port in' }, { key: 'port_out', label: 'Port out' }, { key: 'cfs_in', label: 'CFS in' }, { key: 'cfs_out', label: 'CFS out' }, { key: 'empty_return', label: 'Empty return' },
]
const EXPORT_STEPS: { key: string; label: string }[] = [
  { key: 'empty_pickup', label: 'Empty picked up' }, { key: 'port_in', label: 'Port in (gated in)' }, { key: 'loaded', label: 'Loaded' },
]

/** The activity dates of every container on one grid (the same marks table as before), and free days for an import. */
function ContainerDates({ shipment, rows, canEdit }: { shipment: FfShipment; rows: ContainerRow[]; canEdit: boolean }) {
  const user = useCurrentUser()
  const [marks, setMarks] = useState<{ container_no: string; step_key: string; done_on: string | null }[]>([])
  const [msg, setMsg] = useState('')
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  const dir = shipment.bookingType
  const steps = dir === 'Export' ? EXPORT_STEPS : dir === 'Import' ? IMPORT_STEPS : []
  const load = useCallback(async () => {
    if (!shipment.dbId) return
    const { data } = await supabase.from('ff_container_activity_marks').select('container_no, step_key, done_on').eq('ff_shipment_id', shipment.dbId)
    setMarks((data as typeof marks) ?? [])
  }, [shipment.dbId])
  useEffect(() => { void load() }, [load])
  const dateOf = (no: string, key: string) => marks.find((m) => m.container_no === no && m.step_key === key)?.done_on ?? ''
  const write = async (nos: string[], key: string, date: string) => {
    if (!shipment.dbId) return
    setMsg('')
    if (date > today) { setMsg('A date cannot be in the future.'); return }
    const res = date
      ? await supabase.from('ff_container_activity_marks').upsert(nos.map((no) => ({ ff_shipment_id: shipment.dbId, container_no: no, step_key: key, done_on: date, skipped: false, marked_by_name: user?.name ?? null, marked_at: new Date().toISOString() })), { onConflict: 'ff_shipment_id,container_no,step_key' })
      : await supabase.from('ff_container_activity_marks').delete().eq('ff_shipment_id', shipment.dbId).in('container_no', nos).eq('step_key', key)
    if (res.error) setMsg(res.error.message)
    await load()
  }
  // Import free days are counted from the earliest Port in date (7 Dec).
  const start = dir === 'Import' ? marks.filter((m) => m.step_key === 'port_in' && m.done_on).map((m) => m.done_on as string).sort()[0] : undefined
  const free = Number(shipment.freeDays)
  let freeLine = ''
  if (start && Number.isFinite(free) && free > 0) {
    const used = Math.round((new Date(today).getTime() - new Date(start).getTime()) / 86_400_000)
    const left = free - used
    freeLine = left >= 0 ? `${left} free day${left === 1 ? '' : 's'} left (${free} from port in on ${start}).` : `Free days ended ${-left} day${left === -1 ? '' : 's'} ago. Detention so far: ${-left} day${left === -1 ? '' : 's'} (calculated only, never billed automatically).`
  }
  return (
    <div className="space-y-2 pt-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Container activities{dir ? ` (${dir})` : ''}</p>
      {steps.length === 0 ? <p className="text-xs text-muted">Set Import or Export on the booking to record container activities.</p> : (
        <div className="overflow-x-auto rounded-card border border-line">
          <table className="w-full min-w-[40rem] text-left text-xs">
            <thead><tr className="border-b border-line bg-surface-2/60 text-[11px] uppercase tracking-wide text-muted"><th className="px-3 py-2 font-medium">Container</th>{steps.map((s) => <th key={s.key} className="px-2 py-2 font-medium">{s.label}</th>)}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-line last:border-0">
                  <td className="px-3 py-2 font-mono">{r.container_no}</td>
                  {steps.map((s) => <td key={s.key} className="px-2 py-1.5"><input type="date" disabled={!canEdit} max={today} className="w-32 rounded-btn border border-line bg-card px-1.5 py-1 text-xs" value={dateOf(r.container_no, s.key)} onChange={(e) => void write([r.container_no], s.key, e.target.value)} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {freeLine && <p className="text-xs text-heading">{freeLine}</p>}
      {msg && <p className="text-xs text-accent-coral">{msg}</p>}
    </div>
  )
}

// the edit form is one table row; keyed wrapper so React keeps its inputs while typing
function FormRow({ children }: { children: React.ReactNode }) { return <>{children}</> }
