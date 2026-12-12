import { containerCount } from '../../lib/containerLabel'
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
import { ContainerDateColumns } from './ContainerDateColumns'
import { clearContainerNo, insertBlankContainers, shownNo } from '../../lib/containerSlots'
import { ContainerExtras } from './ContainerExtras'

type Draft = { container_no: string; type: string; seal: string; custom: string; packages: string; net: string; gross: string; vgm: string }
const EMPTY: Draft = { container_no: '', type: '', seal: '', custom: '', packages: '', net: '', gross: '', vgm: '' }
const toDraft = (c: ContainerRow): Draft => ({ container_no: c.container_no ?? '', type: c.size_type ?? '', seal: c.seal_no ?? '', custom: c.custom_seal_no ?? '', packages: c.packages ?? '', net: c.net_weight_kg?.toString() ?? '', gross: c.gross_weight_kg?.toString() ?? '', vgm: c.vgm_kg?.toString() ?? '' })

/**
 * The containers of a booking (spec A11): "Number of containers", then one row per container with Container no., Packages, Net kg and
 * Gross kg (typed; 7 Dec: no automatic +2,500 kg). The Cargo Arrival Notice and the Freight Certificate are built from this list.
 * 12 Dec (second pass, Siddharth's pick): one way to add. "Number of containers" makes that many rows, each blank with its own type picker;
 * the booking's container types are read from those rows. Numbers are typed later with Edit on each row. Quick add is gone. Until SQL 0902
 * lets the database keep a blank number, a blank row carries a stand-in number that every screen shows as blank (see containerSlots).
 * Operations, Sales, Documentation and Admin may change it; others read it. The database enforces the same rules.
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

export function FfContainersEditor({ shipment, hideDates }: { shipment: FfShipment; /** The redesigned RKS page shows the dates in a card of its own. */ hideDates?: boolean }) {
  const types = useContainerTypes()
  // 20' adds 2,500 kg and 40' adds 4,000 kg; the size comes from the container-type master, else the code's first two digits.
  const tareFor = (type: string): number | null => {
    const size = types.find((t) => t.name === type)?.size ?? (Number(type.trim().slice(0, 2)) || null)
    return size === 20 ? 2500 : size === 40 ? 4000 : null
  }
  const user = useCurrentUser()
  const canEdit = ['admin', 'staff', 'ops', 'sales', 'documentation'].includes(String(user?.role))
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)
  const [rows, setRows] = useState<ContainerRow[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [msg, setMsg] = useState('')
  const [note, setNote] = useState('')
  const [count, setCount] = useState(String(shipment.numberOfContainers ?? ''))
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => { if (shipment.dbId) setRows(await loadContainers(shipment.dbId)) }, [shipment.dbId])
  useEffect(() => { void load() }, [load])
  useEffect(() => { setCount(String(shipment.numberOfContainers ?? '')) }, [shipment.numberOfContainers])

  const limit = containerCount(shipment.numberOfContainers)
  const typedNo = cleanContainerNo(draft.container_no)
  const formatProblem = draft.container_no ? containerNoFormatProblem(draft.container_no) : null

  // the type a new blank row starts with: the last row's type, else the booking's own type when it is in the master (else left to pick)
  const defaultType = (() => {
    const last = [...rows].reverse().find((r) => (r.size_type ?? '').trim())?.size_type?.trim()
    if (last) return last
    const own = (shipment.containerType ?? '').trim()
    return own && (!types.length || types.some((t) => t.name === own)) ? own : null
  })()

  /** Make the rows match the number: add blank rows, or remove blank rows (the newest first). Rows with a number are never removed here. */
  const applyCount = async (n: number): Promise<void> => {
    if (!shipment.dbId) { setMsg('Save the booking first.'); return }
    if (!Number.isInteger(n) || n < 1) { setMsg('Enter a whole number of containers, 1 or more.'); return }
    setBusy(true)
    try {
      if (n > rows.length) {
        // the number goes up first: the database refuses rows beyond it
        if (n !== limit) {
          const { error } = await supabase.from('ff_shipments').update({ number_of_containers: String(n) }).eq('id', shipment.dbId)
          if (error) { setMsg(error.message); return }
        }
        const err = await insertBlankContainers(shipment.dbId, Array.from({ length: n - rows.length }, () => defaultType))
        if (err) { setMsg(err); return }
      } else if (n < rows.length) {
        const blanks = rows.filter((r) => !shownNo(r.container_no)).reverse()
        const drop = rows.length - n
        if (blanks.length < drop) {
          setMsg(`${rows.length - blanks.length} container${rows.length - blanks.length === 1 ? ' has' : 's have'} a number already. Remove ${drop - blanks.length} of them with the bin first, then lower the number.`)
          setCount(String(limit || rows.length)); return
        }
        const { error: delErr } = await supabase.from('ff_containers').delete().in('id', blanks.slice(0, drop).map((r) => r.id))
        if (delErr) { setMsg(delErr.message); return }
        const { error } = await supabase.from('ff_shipments').update({ number_of_containers: String(n) }).eq('id', shipment.dbId)
        if (error) { setMsg(error.message); return }
      } else if (n !== limit) {
        const { error } = await supabase.from('ff_shipments').update({ number_of_containers: String(n) }).eq('id', shipment.dbId)
        if (error) { setMsg(error.message); return }
      }
      setMsg('')
    } finally {
      setBusy(false)
      await load()
      await fetchFfShipments()
    }
  }
  const saveCount = () => void applyCount(Number(count))

  const setType = async (c: ContainerRow, type: string) => {
    const { error } = await supabase.from('ff_containers').update({ size_type: type || null }).eq('id', c.id)
    setMsg(error ? error.message : '')
    await load()
    await fetchFfShipments()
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
    if (!editing) return
    // 12 Dec: the number may stay blank until it is known
    if (typedNo && formatProblem) { setMsg(formatProblem); return }
    if (typedNo && rows.some((r) => r.container_no === typedNo && r.id !== editing)) { setMsg(`${typedNo} is already on this booking.`); return }
    // 12 Dec: one ongoing booking at a time (the server refuses it too). Say which booking has it before saving.
    if (typedNo && rows.some((r) => r.id === editing && r.container_no !== typedNo)) {
      const { data: other } = await supabase.from('ff_containers').select('ff_shipment_id, ff_shipments!inner(ref, lc_closed, deleted_at, is_test, workflow_status)').eq('container_no', typedNo).neq('ff_shipment_id', shipment.dbId ?? '')
      const hit = ((other ?? []) as unknown as { ff_shipments: { ref: string; lc_closed: boolean | null; deleted_at: string | null; is_test: boolean | null; workflow_status: string | null } }[])
        .find((r) => !r.ff_shipments.lc_closed && !r.ff_shipments.deleted_at && !r.ff_shipments.is_test && !['Closed', 'Cancelled'].includes(r.ff_shipments.workflow_status ?? ''))
      if (hit) { setMsg(`${typedNo} is already on the ongoing booking ${hit.ff_shipments.ref}. A container can be on one ongoing booking at a time.`); return }
    }
    const net = draft.net.trim() ? Number(draft.net) : null
    if (net != null) { const p = netWeightProblem(net); if (p) { setMsg(p); return } }
    const gross = draft.gross.trim() ? Number(draft.gross) : null
    if (gross != null && (!Number.isFinite(gross) || gross <= 0)) { setMsg('Gross weight must be a number above 0.'); return }
    // 7 Dec (Phase 11): VGM is gross + tare for 20' and 40' (the server computes it); any other size is typed.
    const tare = tareFor(draft.type)
    const vgm = tare != null ? (gross != null ? gross + tare : null) : (draft.vgm.trim() ? Number(draft.vgm) : null)
    if (vgm != null && (!Number.isFinite(vgm) || vgm <= 0)) { setMsg('VGM must be a number above 0.'); return }
    const before = rows.find((r) => r.id === editing)
    // a blank number is left as it is stored (blank, or the stand-in until 0902); a number that is cleared goes back to blank below
    const row = { ...(typedNo ? { container_no: typedNo } : {}), size_type: draft.type.trim() || null, seal_no: draft.seal.trim() || null, custom_seal_no: draft.custom.trim() || null, packages: draft.packages.trim() || null, net_weight_kg: net, gross_weight_kg: gross, vgm_kg: vgm }
    const { error } = await supabase.from('ff_containers').update(row).eq('id', editing)
    if (error) { setMsg(error.message); return }
    if (!typedNo && before?.container_no) { const e = await clearContainerNo(editing); if (e) { setMsg(e); return } }
    if (typedNo) await checkElsewhere(typedNo); else setNote('')
    setEditing(null)
    setMsg('')
    await load()
    await fetchFfShipments()
  }
  // removing a container lowers the number of containers by one, so the two stay equal (the number never drops below 1)
  const remove = async (id: string) => {
    const { error } = await supabase.from('ff_containers').delete().eq('id', id)
    if (!error && shipment.dbId && rows.length - 1 >= 1 && limit === rows.length) {
      const r = await supabase.from('ff_shipments').update({ number_of_containers: String(rows.length - 1) }).eq('id', shipment.dbId)
      setMsg(r.error ? r.error.message : '')
    } else setMsg(error ? error.message : '')
    await load()
    await fetchFfShipments()
  }

  const totalPk = rows.reduce((a, c) => a + (parseFloat((c.packages ?? '').replace(/,/g, '')) || 0), 0)
  const totalNet = rows.reduce((a, c) => a + (Number(c.net_weight_kg) || 0), 0)
  const totalGross = rows.reduce((a, c) => a + (Number(c.gross_weight_kg) || 0), 0)
  const totalVgm = rows.reduce((a, c) => a + (Number(c.vgm_kg) || 0), 0)
  const draftTare = tareFor(draft.type)
  const missing = limit > rows.length ? limit - rows.length : 0

  const netWarn = draft.net ? netWeightWarning(Number(draft.net)) : null

  const form = (
    <tr className="bg-surface-2/40">
      <td className="px-2 py-2">
        <TextInput value={draft.container_no} onChange={(e) => setDraft((d) => ({ ...d, container_no: cleanContainerNo(e.target.value) }))} maxLength={11} placeholder="Blank until known" />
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
            <TextInput className="mt-1 w-28" type="number" min={1} value={count} disabled={!canEdit || busy || editing !== null} onChange={(e) => setCount(e.target.value)}
              onBlur={() => { if (canEdit && count && (count !== String(shipment.numberOfContainers ?? '') || Number(count) !== rows.length)) saveCount() }}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
          </label>
          <p className="pb-2 text-[11px] text-muted">{rows.length} added{limit ? ` of ${limit}` : ''}</p>
        </div>
        {canEdit && editing === null && missing > 0 && shipment.dbId && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void applyCount(limit)}><Plus size={13} /> Add {missing} blank container{missing === 1 ? '' : 's'}</Button>
        )}
      </div>
      {canEdit && <p className="text-[11px] text-muted">The number of containers makes one row each. Pick each row's type; type the container number later with the pencil.</p>}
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
                <td className="px-3 py-2 font-mono text-xs">
                  {shownNo(c.container_no) || (canEdit && editing === null
                    ? <button type="button" onClick={() => startEdit(c)} className="font-sans text-muted underline decoration-dotted hover:text-heading" title="Type the container number">No number yet</button>
                    : <span className="font-sans text-muted">No number yet</span>)}
                </td>
                <td className="px-3 py-1.5 text-xs">
                  {canEdit && editing === null
                    ? (
                      <Select aria-label="Container type" className="min-w-[7rem] py-1 text-xs" value={c.size_type ?? ''} onChange={(e) => void setType(c, e.target.value)}>
                        <option value="">Pick…</option>
                        {c.size_type && !types.some((t) => t.name === c.size_type) && <option value={c.size_type}>{c.size_type} (old, not in the master)</option>}
                        {types.map((t) => <option key={t.name}>{t.name}</option>)}
                      </Select>
                    )
                    : (c.size_type ?? '—')}
                </td>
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
            {rows.length === 0 && editing === null && <tr><td colSpan={9} className="px-4 py-6 text-center text-sm text-muted">Type the number of containers above: one row is made for each, and the numbers can be typed later. The Cargo Arrival Notice and the Freight Certificate need them.</td></tr>}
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
      {rows.length > 0 && !hideDates && <ContainerDateColumns shipment={shipment} canEdit={canEdit} />}
      {rows.length > 0 && <ContainerExtras shipment={shipment} rows={rows} canEdit={canEdit} />}
    </div>
  )
}

// the edit form is one table row; keyed wrapper so React keeps its inputs while typing
function FormRow({ children }: { children: React.ReactNode }) { return <>{children}</> }
