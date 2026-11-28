import { createContext, useContext, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Pencil, Trash2 } from 'lucide-react'
import { Button } from '../ui/Button'
import { FieldPill, Select, TextInput } from '../ui/Field'
import { MasterPicker } from '../masters/MasterPicker'
import { PartySearchField } from '../nvocc/PartySearchField'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { fmtDate } from '../../lib/dates'
import { laneKindOf } from './LanePortField'
import type { MasterKey } from '../../lib/masterPickers'
import type { FfShipment } from '../../lib/types'

/**
 * RKS booking edit mode (Phase 3). The booking's details are read-only until Documentation or an Admin presses Edit; every
 * field then opens at once, Save writes ONE change (one audit row with old and new values) and Cancel discards. Everyone else
 * sees the booking read-only, and the database refuses their change even by a direct request.
 */
interface Ctx {
  shipment: FfShipment
  editing: boolean
  canEdit: boolean
  /** The value shown: the draft's while editing, the saved one otherwise. */
  val: <K extends keyof FfShipment>(k: K) => FfShipment[K]
  set: (patch: Partial<FfShipment>) => void
  busy: boolean
  msg: string
  startEdit: () => void
  cancel: () => void
  save: () => void
}
const EditCtx = createContext<Ctx | null>(null)
export const useRksEdit = () => {
  const c = useContext(EditCtx)
  if (!c) throw new Error('useRksEdit outside RksEditProvider')
  return c
}

const toColumn = (k: string) => k.replace(/([A-Z])/g, '_$1').toLowerCase()
const DATE_FIELDS = new Set(['polEta', 'polEtd', 'podEta'])

export function RksEditProvider({ shipment, children }: { shipment: FfShipment; children: ReactNode }) {
  const user = useCurrentUser()
  const canEdit = user?.role === 'admin' || user?.role === 'documentation'
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Partial<FfShipment>>({})
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)

  const val = <K extends keyof FfShipment>(k: K): FfShipment[K] => (editing && k in draft ? (draft[k] as FfShipment[K]) : shipment[k])
  const set = (patch: Partial<FfShipment>) => setDraft((d) => ({ ...d, ...patch }))

  const save = async () => {
    if (!shipment.dbId) return
    const patch: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(draft)) {
      const before = (shipment as unknown as Record<string, unknown>)[k] ?? null
      const after = v === '' ? null : v
      if ((before ?? null) === (after ?? null)) continue
      patch[toColumn(k)] = DATE_FIELDS.has(k) && after ? after : after
    }
    if (Object.keys(patch).length === 0) { setEditing(false); setDraft({}); return }
    // Switching Import/Export changes which lifecycle list the booking follows: ask first. Ticks that do not exist in the other list
    // stay as history and no longer count.
    if ('booking_type' in patch && shipment.bookingType && patch.booking_type !== shipment.bookingType) {
      const ok = window.confirm(`Change this booking from ${shipment.bookingType} to ${String(patch.booking_type ?? 'nothing')}?

It will follow the ${String(patch.booking_type ?? '')} lifecycle list. Steps already ticked on the ${shipment.bookingType} list are kept as history but no longer count.`)
      if (!ok) return
    }
    // A booking keeps its cargo: the cargo block cannot be emptied by an edit.
    for (const k of ['commodity', 'packages', 'package_type', 'gross_weight_kg']) {
      if (k in patch && !patch[k] && !shipment.isConsolParent) { setMsg('Cargo is required: commodity, packages, package type and gross weight cannot be left empty.'); return }
    }
    setBusy(true)
    setMsg('')
    const { error } = await supabase.from('ff_shipments').update(patch).eq('id', shipment.dbId)
    setBusy(false)
    if (error) { setMsg(error.message); return }
    await fetchFfShipments()
    setEditing(false)
    setDraft({})
    setMsg('Saved.')
  }

  const value: Ctx = {
    shipment, editing, canEdit, val, set, busy, msg,
    startEdit: () => { setDraft({}); setMsg(''); setEditing(true) },
    cancel: () => { setEditing(false); setDraft({}); setMsg('') },
    save: () => void save(),
  }
  return <EditCtx.Provider value={value}>{children}</EditCtx.Provider>
}

/** The Edit / Save / Cancel / Delete controls, drawn in the page header. */
export function RksEditBar({ shipment }: { shipment: FfShipment }) {
  const c = useRksEdit()
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const isAdmin = (viewAs ?? user?.role) === 'admin'
  const navigate = useNavigate()
  const [confirming, setConfirming] = useState(false)
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)
  const remove = async () => {
    if (!shipment.dbId) return
    setErr('')
    const { error } = await supabase.rpc('delete_ff_booking', { p_id: shipment.dbId, p_reason: reason })
    if (error) { setErr(error.message); return }
    await fetchFfShipments()
    navigate('/freight')
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {c.canEdit && !c.editing && <Button size="sm" variant="secondary" onClick={c.startEdit}><Pencil size={13} /> Edit</Button>}
        {c.editing && (
          <>
            <Button size="sm" disabled={c.busy} onClick={c.save}>{c.busy ? 'Saving…' : 'Save'}</Button>
            <Button size="sm" variant="ghost" onClick={c.cancel}>Cancel</Button>
          </>
        )}
        {isAdmin && !c.editing && <Button size="sm" variant="ghost" className="text-accent-coral" onClick={() => setConfirming((v) => !v)}><Trash2 size={13} /> Delete</Button>}
      </div>
      {!c.canEdit && <p className="text-[11px] text-muted">Read-only: only Documentation and Admin can edit a booking.</p>}
      {c.msg && <p className="max-w-xs text-right text-[11px] text-muted">{c.msg}</p>}
      {confirming && (
        <div className="w-72 space-y-2 rounded-btn border border-accent-coral/40 bg-surface p-3 text-left">
          <p className="text-xs text-heading">Delete {shipment.ref}? It is hidden everywhere and kept in the audit log. A booking with a Tax Invoice cannot be deleted.</p>
          <TextInput placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
          {err && <p className="text-[11px] text-accent-coral">{err}</p>}
          <div className="flex gap-2">
            <Button size="sm" disabled={!reason.trim()} className="disabled:opacity-50" onClick={() => void remove()}>Delete booking</Button>
            <Button size="sm" variant="ghost" onClick={() => { setConfirming(false); setErr('') }}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  )
}

/* ── field helpers: read-only pill, or an input while editing ── */

function Box({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-btn border border-line bg-surface-2/60 px-3 py-2">
      <p className="mb-1 font-mono text-[10px] uppercase tracking-wide text-muted">{label}</p>
      {children}
    </div>
  )
}

function TextF({ label, k, type }: { label: string; k: keyof FfShipment; type?: 'text' | 'date' | 'number' }) {
  const c = useRksEdit()
  const raw = c.val(k)
  const value = raw == null ? '' : String(raw)
  if (!c.editing) return <FieldPill label={label} value={type === 'date' ? fmtDate(value) : value} />
  return <Box label={label}><TextInput type={type ?? 'text'} value={type === 'date' ? value.slice(0, 10) : value} onChange={(e) => c.set({ [k]: e.target.value } as Partial<FfShipment>)} /></Box>
}

function SelectF({ label, k, options, blank }: { label: string; k: keyof FfShipment; options: string[]; blank?: string }) {
  const c = useRksEdit()
  const value = String(c.val(k) ?? '')
  if (!c.editing) return <FieldPill label={label} value={value} />
  return (
    <Box label={label}>
      <Select value={value} onChange={(e) => c.set({ [k]: e.target.value || null } as Partial<FfShipment>)}>
        {blank !== undefined && <option value="">{blank}</option>}
        {options.map((o) => <option key={o}>{o}</option>)}
      </Select>
    </Box>
  )
}

/** A master-backed field. `nameKey` holds the name, `idKey` the master row's id (null while pending approval). */
function MasterF({ label, master, nameKey, idKey }: { label: string; master: MasterKey; nameKey: keyof FfShipment; idKey?: keyof FfShipment }) {
  const c = useRksEdit()
  const name = String(c.val(nameKey) ?? '')
  if (!c.editing) return <FieldPill label={label} value={name} />
  return (
    <Box label={label}>
      <MasterPicker
        master={master}
        value={name}
        onPick={(p) => c.set({ [nameKey]: p.name, ...(idKey ? { [idKey]: p.id } : {}) } as Partial<FfShipment>)}
      />
    </Box>
  )
}

function PartyF({ label, nameKey, idKey, roles }: { label: string; nameKey: keyof FfShipment; idKey: keyof FfShipment; roles: string[] }) {
  const c = useRksEdit()
  const name = String(c.val(nameKey) ?? '')
  if (!c.editing) return <FieldPill label={label} value={name} />
  return (
    <Box label={label}>
      <PartySearchField value={name} roles={roles as never} commercialRole="Customer" placeholder={`Search ${label.toLowerCase()}...`} onSelect={(p) => c.set({ [nameKey]: p.name, [idKey]: p.id } as Partial<FfShipment>)} />
    </Box>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">{title}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">{children}</div>
    </div>
  )
}

/** Product info: the cargo block. Freight terms are NOT here any more; they sit in Shipment details. */
export function RksCargoSection() {
  const c = useRksEdit()
  return (
    <Group title="Cargo">
      <TextF label="Commodity" k="commodity" />
      <TextF label="HS code" k="hsCode" />
      <TextF label="Packages" k="packages" />
      <MasterF label="Package type" master="package_type" nameKey="packageType" />
      <TextF label="Gross weight (kg)" k="grossWeightKg" />
      <TextF label="Volume (cbm)" k="volumeM3" type="number" />
      <TextF label="Net weight (kg)" k="netWeightKg" type="number" />
      {c.editing && <p className="col-span-full text-[11px] text-muted">Commodity, packages, package type and gross weight are required.</p>}
    </Group>
  )
}

/** Shipment details: everything about the move itself. */
export function RksShipmentSections() {
  const c = useRksEdit()
  const kind = laneKindOf(c.shipment.mode)
  const portMaster: MasterKey = kind === 'air' ? 'air_port' : kind === 'road' ? 'icd' : 'sea_port'
  const isSea = kind === 'sea'
  return (
    <div className="space-y-6">
      <Group title="Booking">
        <SelectF label="Import / Export" k="bookingType" options={['Import', 'Export']} blank="Not set" />
        <FieldPill label="Mode" value={c.shipment.mode} />
        <TextF label="Incoterm" k="incoterm" />
      </Group>
      <Group title="Parties">
        <PartyF label="Booking party" nameKey="customerName" idKey="bookingPartyId" roles={['Importer', 'Exporter']} />
        <PartyF label="Shipper" nameKey="shipper" idKey="shipperPartyId" roles={['Exporter']} />
        <PartyF label="Consignee" nameKey="consignee" idKey="consigneePartyId" roles={['Importer']} />
        <PartyF label="Notify party" nameKey="notifyParty" idKey="notifyPartyId" roles={['Importer', 'Exporter']} />
      </Group>
      <Group title="Lane">
        <MasterF label="Port of Receipt" master={portMaster} nameKey="origin" idKey="originPortId" />
        <MasterF label="Port of Loading" master={portMaster} nameKey="portOfLoading" idKey="portOfLoadingId" />
        <MasterF label="Port of Destination" master={portMaster} nameKey="destination" idKey="destinationPortId" />
      </Group>
      {isSea && (
        <Group title="Vessel">
          <MasterF label="Vessel name" master="vessel" nameKey="vesselName" />
          <TextF label="Voyage" k="voyageNo" />
          <span />
          <TextF label="POL ETA" k="polEta" type="date" />
          <TextF label="POL ETD" k="polEtd" type="date" />
          <TextF label="POD ETA" k="podEta" type="date" />
        </Group>
      )}
      {isSea && (
        <Group title="Line">
          <MasterF label="Shipping line" master="line" nameKey="lineName" idKey="lineId" />
          <TextF label="Line's booking number" k="lineBookingNo" />
          <TextF label="MBL No." k="mblNo" />
          <TextF label="HBL No." k="hblNo" />
          <TextF label="B/L date (shipped on board)" k="blDate" type="date" />
        </Group>
      )}
      {isSea && c.val('bookingType') === 'Import' && (
        <Group title="Arrival (Import)">
          <TextF label="IGM no." k="igmNo" />
          <TextF label="IGM date" k="igmDate" type="date" />
          <TextF label="IGM item no." k="igmItemNo" />
          <TextF label="Free days (detention)" k="freeDays" type="number" />
        </Group>
      )}
      <Group title="Agent">
        <MasterF label="Agent" master="agent" nameKey="agentName" idKey="agentRef" />
        <TextF label="Agent contact" k="agentContact" />
      </Group>
      <Group title="Freight terms">
        <SelectF label="HBL freight terms" k="hblFreightTerms" options={['Prepaid', 'Collect']} blank="Not set" />
        <SelectF label="MBL freight terms" k="mblFreightTerms" options={['Prepaid', 'Collect']} blank="Not set" />
      </Group>
      <Group title="Surveyor and container yard">
        <MasterF label="Surveyor" master="surveyor" nameKey="surveyorName" />
        <MasterF label="Empty container yard (origin)" master="empty_yard" nameKey="emptyContainerYardOrigin" />
      </Group>
    </div>
  )
}
