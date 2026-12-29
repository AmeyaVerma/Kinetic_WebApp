import { containerCount, groupInOrder, mixSummary } from '../../lib/containerLabel'
import { useCallback, useEffect, useRef, useState } from 'react'
import { motionOn } from '../../lib/motionKit'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { askWhy, hideRecord, hidingOn, RemovedFold } from '../../lib/removed'
import { supabase } from '../../lib/supabaseClient'
import { bookingLockedFor } from '../../lib/bookingLock'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { loadContainers, type ContainerRow } from '../../lib/ffDocs'
import { ContainerNoTick } from '../ui/ContainerNoTick'
import { cleanContainerNo, containerNoFormatProblem, netOverGross, netWeightProblem, netWeightWarning } from '../../lib/entryRules'
import type { FfShipment } from '../../lib/types'
import { ContainerDateColumns } from './ContainerDateColumns'
import { clearContainerNo, insertBlankContainers, NOT_SAVED, saveContainer, shownNo } from '../../lib/containerSlots'
import { useContainerRights } from '../../lib/containerRights'
import { useFfKind } from '../../lib/company'
import { ContainerExtras } from './ContainerExtras'
import { BoxPasteReview } from './BoxPasteReview'
import { numbersOnly, planPaste, readBoxList, type PastedBox, type PastePlan } from '../../lib/containerPaste'
import { packagesProblem, sealElsewhere, vgmProblem, weightDoubts, weightProblem } from '../../lib/boxChecks'
import { DeleteButton } from '../ui/DeleteButton'

type Draft = { container_no: string; type: string; seal: string; custom: string; packages: string; net: string; gross: string; vgm: string; tare: string }
const EMPTY: Draft = { container_no: '', type: '', seal: '', custom: '', packages: '', net: '', gross: '', vgm: '', tare: '' }
const toDraft = (c: ContainerRow): Draft => ({ container_no: c.container_no ?? '', type: c.size_type ?? '', seal: c.seal_no ?? '', custom: c.custom_seal_no ?? '', packages: c.packages ?? '', net: c.net_weight_kg?.toString() ?? '', gross: c.gross_weight_kg?.toString() ?? '', vgm: c.vgm_kg?.toString() ?? '', tare: c.tare_kg?.toString() ?? '' })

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
  const rights = useContainerRights(), role = String(useCurrentUser()?.role ?? '')
  // a closed booking is changed by an Admin only: no typing first and a refusal on Save
  const shut = bookingLockedFor(shipment, role === 'admin'), canEdit = rights.edit && !shut, canRemove = rights.remove && !shut, canDates = rights.dates
  const rks = useFfKind() === 'rks'
  const [allCards, setAllCards] = useState(false)
  const refreshFfShipment = useDataStore((s) => s.refreshFfShipment)
  const [rows, setRows] = useState<ContainerRow[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [msg, setMsg] = useState('')
  const [note, setNote] = useState('')
  const [addQty, setAddQty] = useState('1')
  const [addType, setAddType] = useState('')
  const [busy, setBusy] = useState(false)
  const imp = shipment.bookingType === 'Import'

  // RKS motion 39: a container row added here slides in, a removed one slides out (only when motionOn: RKS, no reduce motion)
  const known = useRef<Set<string> | null>(null)
  const [fresh, setFresh] = useState<Set<string>>(() => new Set())
  const [leaving, setLeaving] = useState<string | null>(null)
  const load = useCallback(async () => {
    if (!shipment.dbId) return
    const next = await loadContainers(shipment.dbId)
    const before = known.current
    known.current = new Set(next.map((r) => r.id))
    setFresh(before && motionOn() ? new Set(next.filter((r) => !before.has(r.id)).slice(0, 15).map((r) => r.id)) : new Set())
    setRows(next)
  }, [shipment.dbId])
  useEffect(() => { void load() }, [load])
  useEffect(() => { setMsg('') }, [draft]) // a "Not saved" of before the correction does not stay

  const limit = containerCount(shipment.numberOfContainers)
  const typedNo = cleanContainerNo(draft.container_no)
  const formatProblem = draft.container_no ? containerNoFormatProblem(draft.container_no) : null

  // the type a new blank row starts with: the last row's type, else the booking's own type when it is in the master (else left to pick)
  const defaultType = (() => {
    const last = [...rows].reverse().find((r) => (r.size_type ?? '').trim())?.size_type?.trim()
    if (last) return last
    // the booking keeps its type in one of two fields, depending on how it was made (package 069: "Size of container" was not read)
    const fits = (own: string) => !!own && (!types.length || types.some((t) => t.name === own))
    return [shipment.containerType, shipment.sizeOfContainer].map((v) => (v ?? '').trim()).find(fits) ?? null
  })()

  /**
   * Final decisions (15 Dec): containers are added as quantity × type ("10 × 20GP", then "3 × 40HC") and removed with the bin on each row.
   * The booking's number of containers goes up first (the database refuses rows beyond it), then the blank rows are added.
   */
  const addContainers = async (): Promise<void> => {
    if (!shipment.dbId) { setMsg('Save the booking first.'); return }
    const n = Number(addQty)
    const type = (addType || defaultType || '').trim()
    if (!Number.isInteger(n) || n < 1 || n > 99) { setMsg('Enter how many containers to add, 1 to 99.'); return }
    if (!type) { setMsg('Pick the container type to add.'); return }
    setBusy(true)
    try {
      const total = rows.length + n
      if (total > limit) {
        const { error } = await supabase.from('ff_shipments').update({ number_of_containers: String(total) }).eq('id', shipment.dbId)
        if (error) { setMsg(error.message); return }
      }
      const err = await insertBlankContainers(shipment.dbId, Array.from({ length: n }, () => type))
      if (err) { setMsg(err); return }
      setMsg(''); setAddQty('1')
    } finally {
      setBusy(false)
      await load()
      await refreshFfShipment(shipment.dbId)
    }
  }
  /** The booked number is above the rows on the booking (older bookings): add the missing blank rows. */
  const addMissing = async (): Promise<void> => {
    if (!shipment.dbId || missing < 1) return
    setBusy(true)
    const err = await insertBlankContainers(shipment.dbId, Array.from({ length: missing }, () => addType || defaultType))
    setBusy(false)
    setMsg(err ?? '')
    await load()
    await refreshFfShipment(shipment.dbId)
  }

  /**
   * Final decisions (15 Dec): paste a column of container numbers (from Excel or a mail) into a Container no. cell and the numbers fill the rows in order from
   * that row. 28 Dec (package 069): the seal, type, packages and weights beside the numbers come along, and before a number that is there is replaced, a row is
   * added or a line is left out, the list is shown first. Numbers that fail the format or the ISO 6346 check digit are never saved.
   */
  const [review, setReview] = useState<{ list: PastedBox[]; from: number } | null>(null)
  const savePlan = async (plan: PastePlan[]): Promise<void> => {
    if (!shipment.dbId) return
    setBusy(true); setMsg(''); setNote('')
    const problems: string[] = [], failed = new Set<string>()
    let saved = 0
    const patch = (b: PastedBox) => ({ container_no: b.no, ...(b.type ? { size_type: b.type } : {}), ...(b.seal ? { seal_no: b.seal } : {}), ...(b.custom ? { custom_seal_no: b.custom } : {}),
      ...(b.packages ? { packages: b.packages } : {}), ...(b.net ? { net_weight_kg: Number(b.net) } : {}), ...(b.gross ? { gross_weight_kg: Number(b.gross) } : {}) })
    try {
      const fresh = plan.filter((p) => !p.id), total = rows.length + fresh.length
      if (fresh.length && total > limit) {
        const { error } = await supabase.from('ff_shipments').update({ number_of_containers: String(total) }).eq('id', shipment.dbId)
        if (error) { setMsg(error.message); return }
      }
      for (const p of plan) {
        const bad = p.id ? await saveContainer(p.id, patch(p.box)) : (await supabase.from('ff_containers').insert({ ff_shipment_id: shipment.dbId, ...(defaultType ? { size_type: defaultType } : {}), ...patch(p.box) })).error?.message
        if (bad) { problems.push(`${p.box.no}: ${bad}`); failed.add(p.box.no) } else saved++
      }
    } finally {
      setBusy(false)
      setEditing(null)
      setMsg(problems.length ? `Not saved: ${problems.join(' ')}` : '')
      setNote(saved ? `${saved} container${saved === 1 ? '' : 's'} saved from the list.` : '')
      setReview((r) => (r && failed.size ? { ...r, list: r.list.filter((b) => failed.has(b.no)) } : null))
      await load()
      await refreshFfShipment(shipment.dbId)
    }
  }
  const pasteList = (fromId: string, text: string): void => {
    const list = readBoxList(text), from = Math.max(0, rows.findIndex((r) => r.id === fromId))
    if (!list.length) { setMsg('No container number was found in what you pasted.'); return }
    const plan = planPaste(list, rows.map((r) => ({ id: r.id, no: shownNo(r.container_no), type: r.size_type })), from)
    // numbers alone that simply fill the rows below, as before: saved straight away
    const plain = numbersOnly(list) && list.every((b) => !b.problem) && plan.every((p, k) => p.id !== null && p.id === rows[from + k]?.id)
    setMsg(''); setNote('')
    if (plain) void savePlan(plan)
    else { setEditing(null); setReview({ list, from }) }
  }
  const onPasteCell = (id: string) => (e: React.ClipboardEvent) => {
    if (!canEdit || busy) return
    const text = e.clipboardData.getData('text')
    // one number pasted into the edit box is ordinary typing; more than that is a list
    if (text.split(/[\s,;]+/).filter(Boolean).length < 2 && editing === id) return
    e.preventDefault()
    pasteList(id, text)
  }

  const setType = async (c: ContainerRow, type: string) => {
    setMsg(await saveContainer(c.id, { size_type: type || null }) ?? '')
    await load()
    await refreshFfShipment(shipment.dbId)
  }

  const startEdit = (c: ContainerRow) => { setDraft(toDraft(c)); setEditing(c.id); setMsg(''); setNote('') }

  // A container already on another open booking is a warning that names that booking (it is not refused: a box can be re-used after it is released).
  const checkElsewhere = async (no: string) => {
    const { data } = await supabase.from('ff_containers').select('ff_shipment_id, ff_shipments!inner(ref, lc_closed, closed_at, deleted_at)').eq('container_no', no).neq('ff_shipment_id', shipment.dbId ?? '')
    const open = ((data ?? []) as unknown as { ff_shipments: { ref: string; lc_closed: boolean | null; closed_at: string | null; deleted_at: string | null } }[]).filter((r) => !r.ff_shipments.lc_closed && !r.ff_shipments.closed_at && !r.ff_shipments.deleted_at)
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
      const { data: other } = await supabase.from('ff_containers').select('ff_shipment_id, ff_shipments!inner(ref, lc_closed, closed_at, deleted_at, is_test, workflow_status)').eq('container_no', typedNo).neq('ff_shipment_id', shipment.dbId ?? '')
      const hit = ((other ?? []) as unknown as { ff_shipments: { ref: string; lc_closed: boolean | null; closed_at: string | null; deleted_at: string | null; is_test: boolean | null; workflow_status: string | null } }[])
        .find((r) => !r.ff_shipments.lc_closed && !r.ff_shipments.closed_at && !r.ff_shipments.deleted_at && !r.ff_shipments.is_test && !['Closed', 'Cancelled'].includes(r.ff_shipments.workflow_status ?? ''))
      if (hit) { setMsg(`${typedNo} is already on the ongoing booking ${hit.ff_shipments.ref}. A container can be on one ongoing booking at a time.`); return }
    }
    const wrong = draftProblems[0]; if (wrong) { setMsg(`Not saved. ${wrong}`); return }
    const net = draft.net.trim() ? Number(draft.net) : null
    if (net != null) { const p = netWeightProblem(net); if (p) { setMsg(p); return } }
    const gross = draft.gross.trim() ? Number(draft.gross) : null
    if (gross != null && (!Number.isFinite(gross) || gross <= 0)) { setMsg('Gross weight must be a number above 0.'); return }
    if (rks) { const over = netOverGross(net, gross); if (over) { setMsg(`Not saved: ${over}`); return } } // F64
    const tareKg = draft.tare.trim() ? Number(draft.tare) : null
    if (tareKg != null && (!Number.isFinite(tareKg) || tareKg <= 0)) { setMsg('Tare weight must be a number above 0.'); return }
    // 7 Dec (Phase 11): VGM is gross + tare for 20' and 40' (the server computes it); any other size is typed.
    const tare = tareFor(draft.type)
    const vgm = tare != null ? (gross != null ? gross + tare : null) : (draft.vgm.trim() ? Number(draft.vgm) : null)
    if (vgm != null && (!Number.isFinite(vgm) || vgm <= 0)) { setMsg('VGM must be a number above 0.'); return }
    const before = rows.find((r) => r.id === editing)
    // a blank number is left as it is stored (blank, or the stand-in until 0902); a number that is cleared goes back to blank below
    const row = { ...(typedNo ? { container_no: typedNo } : {}), size_type: draft.type.trim() || null, seal_no: draft.seal.trim() || null, custom_seal_no: draft.custom.trim() || null, packages: draft.packages.trim() || null, net_weight_kg: net, gross_weight_kg: gross, vgm_kg: vgm, ...(rks ? { tare_kg: tareKg } : {}) }
    const bad = await saveContainer(editing, row)
    if (bad) { setMsg(bad); return }
    if (!typedNo && before?.container_no) { const e = await clearContainerNo(editing); if (e) { setMsg(e); return } }
    if (typedNo) await checkElsewhere(typedNo); else setNote('')
    setEditing(null)
    setMsg('')
    await load()
    await refreshFfShipment(shipment.dbId)
  }
  // removing a container lowers the number of containers by one, so the two stay equal (the number never drops below 1)
  const remove = async (id: string) => {
    const hide = hidingOn(), why = hide ? await askWhy(shownNo(rows.find((r) => r.id === id)?.container_no ?? null) || 'this container') : ''
    if (why === null) return
    if (motionOn()) { setLeaving(id); await new Promise((r) => window.setTimeout(r, 200)) }
    let error: { message: string } | null
    if (hide) { const bad = await hideRecord('container', id, why); error = bad ? { message: bad } : null }
    else { const { data: gone, error: delErr } = await supabase.from('ff_containers').delete().eq('id', id).select('id'); error = delErr ?? (gone?.length ? null : { message: NOT_SAVED }) }
    if (!error && shipment.dbId && rows.length - 1 >= 1 && limit === rows.length) {
      const r = await supabase.from('ff_shipments').update({ number_of_containers: String(rows.length - 1) }).eq('id', shipment.dbId)
      setMsg(r.error ? r.error.message : '')
    } else setMsg(error ? error.message : '')
    setLeaving(null)
    await load()
    await refreshFfShipment(shipment.dbId)
  }

  const totalPk = rows.reduce((a, c) => a + (parseFloat((c.packages ?? '').replace(/,/g, '')) || 0), 0)
  const totalNet = rows.reduce((a, c) => a + (Number(c.net_weight_kg) || 0), 0)
  const totalGross = rows.reduce((a, c) => a + (Number(c.gross_weight_kg) || 0), 0)
  const totalVgm = rows.reduce((a, c) => a + (Number(c.vgm_kg) || 0), 0)
  const draftTare = tareFor(draft.type)
  const missing = limit > rows.length ? limit - rows.length : 0

  const cur = rows.find((r) => r.id === editing)
  const changed = (now: unknown, typed: string) => typed.trim() !== '' && String(now ?? '') !== typed.trim()
  // what cannot be true is not saved (only what is typed now: an older figure does not stop another field); the rest is an amber line
  const draftProblems = [changed(cur?.packages, draft.packages) ? packagesProblem(draft.packages) : null, changed(cur?.net_weight_kg, draft.net) ? weightProblem(draft.net, 'A net weight') : null, changed(cur?.gross_weight_kg, draft.gross) ? weightProblem(draft.gross, 'A gross weight') : null,
    draftTare == null && changed(cur?.vgm_kg, draft.vgm) ? vgmProblem(draft.vgm) : null, changed(cur?.tare_kg, draft.tare) ? weightProblem(draft.tare, 'A tare weight') : null].filter((p): p is string => !!p)
  const sealBoxes = rows.map((r, i) => ({ id: r.id, name: shownNo(r.container_no) ?? `row ${i + 1}`, seal: r.seal_no, custom: r.custom_seal_no }))
  const draftDoubts = editing && !draftProblems.length ? [sealElsewhere(sealBoxes, editing, 'seal', draft.seal), sealElsewhere(sealBoxes, editing, 'custom', draft.custom),
    ...weightDoubts({ type: draft.type, gross: draft.gross, vgm: draftTare == null ? draft.vgm : null })].filter((p): p is string => !!p) : []
  const checks = [...draftProblems.map((t) => <span key={t} className="block text-accent-coral" role="alert">{t}</span>), ...draftDoubts.map((t) => <span key={t} className="block text-amber-700 dark:text-amber-300" role="note">{t}</span>)]
  const rowDoubts = rows.flatMap((r, i) => [sealElsewhere(sealBoxes.slice(0, i), r.id, 'seal', r.seal_no), sealElsewhere(sealBoxes.slice(0, i), r.id, 'custom', r.custom_seal_no), ...weightDoubts({ type: r.size_type, gross: r.gross_weight_kg, vgm: tareFor(r.size_type ?? '') == null ? r.vgm_kg : null })]
    .filter((t): t is string => !!t).map((t) => `${shownNo(r.container_no) ?? `Row ${i + 1}`}: ${t}`))
  const netWarn = draft.net ? netWeightWarning(Number(draft.net)) : null

  const cols = imp ? 7 : 9
  const form = (
    <>
    <tr className="bg-surface-2/40">
      <td className="px-2 py-2">
        <div className="relative">
          <TextInput autoFocus value={draft.container_no} onPaste={editing ? onPasteCell(editing) : undefined} onChange={(e) => setDraft((d) => ({ ...d, container_no: cleanContainerNo(e.target.value) }))} maxLength={11} placeholder="Blank, or paste a column" />
          <ContainerNoTick value={draft.container_no} />
        </div>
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
      {!imp && <td className="px-2 py-2"><TextInput value={draft.custom} onChange={(e) => setDraft((d) => ({ ...d, custom: e.target.value }))} /></td>}
      <td className="px-2 py-2"><TextInput value={draft.packages} onChange={(e) => setDraft((d) => ({ ...d, packages: e.target.value }))} placeholder="1,515" /></td>
      <td className="px-2 py-2">
        <TextInput type="number" aria-label="Net kg" value={draft.net} onChange={(e) => setDraft((d) => ({ ...d, net: e.target.value }))} />
        {rks && <label className="mt-1 block text-[11px] text-muted">Tare kg (empty container)<TextInput type="number" value={draft.tare} onChange={(e) => setDraft((d) => ({ ...d, tare: e.target.value }))} /></label>}
        {netWarn && <p className="mt-1 text-[10px] text-wa">{netWarn}</p>}
      </td>
      <td className="px-2 py-2"><TextInput type="number" value={draft.gross} onChange={(e) => setDraft((d) => ({ ...d, gross: e.target.value }))} />
        {rks && Number(draft.net) > 0 && Number(draft.tare) > 0 && Number(draft.gross) !== Number(draft.net) + Number(draft.tare) && <p className="mt-1 text-[11px] text-muted">Net + tare = {(Number(draft.net) + Number(draft.tare)).toLocaleString()} kg</p>}</td>
      {!imp && <td className="px-2 py-2">
        {draftTare != null
          ? <p className="px-1 font-mono text-xs" title={`Gross + ${draftTare.toLocaleString()} kg`}>{draft.gross ? (Number(draft.gross) + draftTare).toLocaleString() : '—'}</p>
          : <TextInput type="number" value={draft.vgm} placeholder={draft.type ? 'Type it' : ''} onChange={(e) => setDraft((d) => ({ ...d, vgm: e.target.value }))} />}
      </td>}
      <td className="px-2 py-2 text-right whitespace-nowrap">
        <Button size="sm" onClick={() => void save()}>Save</Button>
        <Button size="sm" variant="ghost" onClick={() => { setEditing(null); setMsg('') }}>Cancel</Button>
      </td>
    </tr>
    {checks.length > 0 && <tr className="bg-surface-2/40"><td colSpan={cols} className="px-3 pb-2 text-[12px]" data-testid="box-checks">{checks}</td></tr>}
    </>
  )

  // totals against the booking's own figures (Shipment tab): packages and gross kg
  const num = (v: unknown) => parseFloat(String(v ?? '').replace(/,/g, '')) || 0
  const bookedPk = num(shipment.packages)
  const bookedGross = num(shipment.grossWeightKg)
  const bookedNet = num(shipment.netWeightKg)
  const totalWarn: string[] = []
  if (rows.length && bookedPk && totalPk && Math.abs(totalPk - bookedPk) > 0.001) totalWarn.push(`packages ${totalPk.toLocaleString()} against ${bookedPk.toLocaleString()} on the booking`)
  if (rows.length && bookedNet && totalNet && Math.abs(totalNet - bookedNet) > 0.5) totalWarn.push(`net ${totalNet.toLocaleString()} kg against ${bookedNet.toLocaleString()} kg on the booking`)
  if (rows.length && bookedGross && totalGross && Math.abs(totalGross - bookedGross) > 0.5) totalWarn.push(`gross ${totalGross.toLocaleString()} kg against ${bookedGross.toLocaleString()} kg on the booking`)

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-2">
          <p className="pb-1 text-[12px]">
            <span className="font-semibold">{rows.length} container{rows.length === 1 ? '' : 's'}</span>
            {rows.length > 0 && <span className="text-muted"> · {mixSummary(groupInOrder(rows.map((r) => r.size_type ?? '')))}</span>}
            {limit > rows.length && <span className="text-muted"> · {limit} booked</span>}
          </p>
        </div>
        {canEdit && editing === null && shipment.dbId && (
          <div className="flex flex-wrap items-end gap-2">
            <label className={`text-[11px] font-semibold uppercase tracking-wide text-muted ${rks ? 'max-md:w-16' : ''}`}>
              Add
              <TextInput aria-label="How many containers to add" className="mt-1 w-16" type="number" min={1} max={99} value={addQty} disabled={busy} onChange={(e) => setAddQty(e.target.value)} />
            </label>
            <span className="pb-2 text-xs text-muted">×</span>
            <label className={`text-[11px] font-semibold uppercase tracking-wide text-muted ${rks ? 'max-md:flex-1' : ''}`}>
              Type
              <Select aria-label="Type of the containers to add" className="mt-1 min-w-[7rem]" value={addType || defaultType || ''} disabled={busy} onChange={(e) => setAddType(e.target.value)}>
                <option value="">Pick…</option>
                {types.map((t) => <option key={t.name}>{t.name}</option>)}
              </Select>
            </label>
            <Button size="sm" variant="secondary" className={rks ? 'max-md:w-full' : undefined} disabled={busy} onClick={() => void addContainers()}><Plus size={13} /> Add containers</Button>
            {missing > 0 && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void addMissing()}>Add the {missing} booked blank{missing === 1 ? '' : 's'}</Button>}
          </div>
        )}
      </div>
      {canEdit && <p className="text-[11px] text-muted">Add containers as quantity × type{canRemove ? ' and remove one with its bin' : ''}.<span className={rks ? 'max-md:hidden' : ''}> To fill the numbers in one go, click the first Container no. cell and paste a column copied from Excel or a mail. Type, seal, packages and weights beside the numbers come along.</span></p>}
      {review && <BoxPasteReview key={review.list.map((b) => b.no).join()} list={review.list} from={review.from} rows={rows} types={types.map((t) => t.name)} booked={limit} busy={busy} onSave={(p) => void savePlan(p)} onClose={() => { setReview(null); setMsg('') }} />}
      {rks && rows.length > 0 && (
        <ul className="space-y-2 md:hidden" data-testid="container-cards">
          {rows.map((c, i) => (!allCards && i >= 4 && editing !== c.id ? null :
            <li key={c.id} className="!block rounded-card border border-line px-3 py-2">
              {editing === c.id ? (
                <div className="keep-grid grid grid-cols-2 gap-x-3 gap-y-2 text-[13px]">
                  <label className="col-span-2 text-muted">Container no.<TextInput className="mt-0.5" value={draft.container_no} maxLength={11} placeholder="Blank until it is known" onChange={(e) => setDraft((d) => ({ ...d, container_no: cleanContainerNo(e.target.value) }))} />{formatProblem && <span className="mt-0.5 block text-accent-coral">{formatProblem}</span>}</label>
                  <label className="text-muted">Type<Select className="mt-0.5" value={draft.type} onChange={(e) => setDraft((d) => ({ ...d, type: e.target.value }))}><option value="">Pick…</option>{draft.type && !types.some((t) => t.name === draft.type) && <option value={draft.type}>{draft.type}</option>}{types.map((t) => <option key={t.name}>{t.name}</option>)}</Select></label>
                  <label className="text-muted">Seal no.<TextInput className="mt-0.5" value={draft.seal} onChange={(e) => setDraft((d) => ({ ...d, seal: e.target.value }))} /></label>
                  {!imp && <label className="text-muted">Custom seal<TextInput className="mt-0.5" value={draft.custom} onChange={(e) => setDraft((d) => ({ ...d, custom: e.target.value }))} /></label>}
                  <label className="text-muted">Packages<TextInput className="mt-0.5" inputMode="numeric" value={draft.packages} onChange={(e) => setDraft((d) => ({ ...d, packages: e.target.value }))} /></label>
                  <label className="text-muted">Net kg<TextInput className="mt-0.5" type="number" inputMode="decimal" value={draft.net} onChange={(e) => setDraft((d) => ({ ...d, net: e.target.value }))} /></label>
                  <label className="text-muted">Gross kg<TextInput className="mt-0.5" type="number" inputMode="decimal" value={draft.gross} onChange={(e) => setDraft((d) => ({ ...d, gross: e.target.value }))} /></label>
                  <label className="text-muted">Tare kg<TextInput className="mt-0.5" type="number" inputMode="decimal" value={draft.tare} onChange={(e) => setDraft((d) => ({ ...d, tare: e.target.value }))} /></label>
                  {netWarn && <p className="col-span-2 text-wa">{netWarn}</p>}
                  {checks.length > 0 && <div className="col-span-2">{checks}</div>}
                  <div className="col-span-2 flex justify-end gap-2">
                    {canRemove && <Button size="sm" variant="ghost" className="mr-auto" onClick={() => { if (hidingOn() || window.confirm(`Remove ${shownNo(c.container_no) || `container ${i + 1}`} from this booking?`)) { setEditing(null); void remove(c.id) } }}><Trash2 size={13} /> Remove</Button>}
                    <Button size="sm" variant="ghost" onClick={() => { setEditing(null); setMsg('') }}>Cancel</Button><Button size="sm" onClick={() => void save()}>Save</Button></div>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-mono text-[14px] font-semibold text-heading">{shownNo(c.container_no) || <span className="font-sans font-normal text-muted">Container {i + 1}, no number yet</span>}<span className="ml-2 font-sans text-[13px] font-normal text-muted">{c.size_type ?? 'Type not set'}</span></p>
                    {canEdit && editing === null && <button type="button" className="min-h-10 px-2 text-[13px] font-semibold text-link" onClick={() => startEdit(c)}>Edit</button>}
                  </div>
                  <p className="text-[13px] text-muted">{[c.seal_no ? `Seal ${c.seal_no}` : '', c.packages ? `${c.packages} packages` : '', c.gross_weight_kg ? `Gross ${Number(c.gross_weight_kg).toLocaleString('en-IN')} kg` : '', c.net_weight_kg ? `Net ${Number(c.net_weight_kg).toLocaleString('en-IN')} kg` : ''].filter(Boolean).join(' · ') || 'No seal or weight yet'}</p>
                </>
              )}
            </li>
          ))}
          {rows.length > 4 && <li className="!block"><button type="button" className="min-h-10 text-[13px] font-semibold text-link" onClick={() => setAllCards((v) => !v)}>{allCards ? 'Show fewer' : `Show all ${rows.length} containers`}</button></li>}
        </ul>
      )}
      <div className={`overflow-x-auto rounded-card border border-line ${rks && rows.length > 0 ? 'max-md:hidden' : ''}`}>
        <table className="w-full min-w-[48rem] text-left text-sm">
          <thead>
            <tr className="border-b border-line bg-surface-2/60 text-[11px] uppercase tracking-wide text-muted">
              <th className="px-3 py-2 font-medium">Container no.</th><th className="px-3 py-2 font-medium">Type</th><th className="px-3 py-2 font-medium">Seal no.</th>{!imp && <th className="px-3 py-2 font-medium">Custom seal</th>}<th className="px-3 py-2 font-medium">Packages</th><th className="px-3 py-2 font-medium">Net kg</th><th className="px-3 py-2 font-medium">Gross kg</th>{!imp && <th className="px-3 py-2 font-medium" title="20': gross + 2,500 kg. 40': gross + 4,000 kg. Other sizes are typed.">VGM kg</th>}<th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => editing === c.id ? <FormRow key={c.id}>{form}</FormRow> : (
              <tr key={c.id} className={`border-b border-line last:border-0 ${leaving === c.id ? 'm-out-l' : fresh.has(c.id) ? 'm-slide-r' : ''}`}>
                <td className="px-3 py-2 font-mono text-xs" tabIndex={canEdit ? 0 : undefined} onPaste={onPasteCell(c.id)} title={canEdit ? 'Paste container numbers here, alone or with their type, seal, packages and weights' : undefined}>
                  {shownNo(c.container_no) || (canEdit && editing === null
                    ? <button type="button" onClick={() => startEdit(c)} className="font-sans text-muted underline decoration-dotted hover:text-heading" title="Type the container number">No number yet</button>
                    : <span className="font-sans text-muted">No number yet</span>)}
                  {shownNo(c.container_no) && containerNoFormatProblem(c.container_no as string) && <p className="mt-0.5 font-sans text-[10px] text-accent-coral">Fails the check digit. Check the number.</p>}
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
                {!imp && <td className="px-3 py-2 font-mono text-xs">{c.custom_seal_no ?? '—'}</td>}
                <td className="px-3 py-2 text-xs">{c.packages ?? '—'}</td>
                <td className="px-3 py-2 font-mono text-xs">{c.net_weight_kg ?? '—'}</td>
                <td className="px-3 py-2 font-mono text-xs">{c.gross_weight_kg ?? '—'}</td>
                {!imp && <td className="px-3 py-2 font-mono text-xs">{c.vgm_kg ?? '—'}</td>}
                <td className="px-2 py-2 text-right whitespace-nowrap">
                  {canEdit && editing === null && (
                    <>
                      <button type="button" onClick={() => startEdit(c)} className="-m-1.5 mr-0.5 p-1.5 text-muted hover:text-heading" title="Edit" aria-label="Edit container"><Pencil size={13} /></button>
                      {canRemove && <DeleteButton asks={!hidingOn()} className="-m-1.5" verb="Remove" what={shownNo(c.container_no) || 'this container'} onConfirm={() => remove(c.id)} />}
                    </>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 && editing === null && <tr><td colSpan={cols} className="px-4 py-6 text-center text-sm text-muted">Add containers above as quantity × type: one row is made for each, and the numbers can be typed or pasted later. The Cargo Arrival Notice and the Freight Certificate need them.</td></tr>}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="border-t border-line bg-surface-2/40 text-xs font-semibold">
                <td className="px-3 py-2">Total</td><td /><td />{!imp && <td />}<td className="px-3 py-2">{totalPk ? totalPk.toLocaleString() : '—'}</td><td className="px-3 py-2 font-mono">{totalNet ? totalNet.toLocaleString() : '—'}</td><td className="px-3 py-2 font-mono">{totalGross ? totalGross.toLocaleString() : '—'}</td>{!imp && <td className="px-3 py-2 font-mono">{totalVgm ? totalVgm.toLocaleString() : '—'}</td>}<td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {totalWarn.length > 0 && <p className="text-xs text-wa" role="alert">The container totals don't match the booking: {totalWarn.join('; ')}.</p>}
      {rowDoubts.length > 0 && editing === null && <div className="text-xs text-amber-700 dark:text-amber-300" role="note" data-testid="row-doubts">{rowDoubts.slice(0, 4).map((t) => <p key={t}>{t}</p>)}{rowDoubts.length > 4 && <p>And {rowDoubts.length - 4} more to check.</p>}</div>}
      {note && <p className="text-xs text-wa">{note}</p>}
      {msg && <p className="text-xs text-accent-coral">{msg}</p>}
      <RemovedFold kinds={['container']} parent={shipment.dbId} version={rows} onBack={() => { void load(); void refreshFfShipment(shipment.dbId) }} />
      {rows.length > 0 && !hideDates && <ContainerDateColumns shipment={shipment} canEdit={canDates} />}
      {rows.length > 0 && <ContainerExtras shipment={shipment} rows={rows} canEdit={canEdit} special={rks} />}
    </div>
  )
}

// the edit form is one table row; keyed wrapper so React keeps its inputs while typing
function FormRow({ children }: { children: React.ReactNode }) { return <>{children}</> }
