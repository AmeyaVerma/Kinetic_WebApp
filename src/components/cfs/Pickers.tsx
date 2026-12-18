import { useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { toast } from '../ui/Toast'
import { useCfsTenant, useRows } from '../../lib/cfs/core'
import { ErrorLine, Input, Lab } from './ui'

/** Fedrex FJ1: master pickers for the job order. Type to search the master; "+ Add new" saves a new master row without leaving the screen. Text that matches no master is kept (old job orders) and flagged. */
export interface Opt { id: string; name: string; sub?: string | null }

export function MasterPick({ label, value, opts, disabled, wide, onPick, onAdd, hint }: { label: string; value: string; opts: Opt[]; disabled?: boolean; wide?: boolean; onPick: (id: string, name: string) => void; onAdd?: () => void; hint?: string | null }) {
  const lid = `mp-${label.replace(/\W+/g, '')}`
  const hit = opts.find((o) => o.name.toLowerCase() === value.trim().toLowerCase())
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <div className="mb-1 flex items-center justify-between"><span className="text-[12px] font-medium text-mut">{label}</span>{onAdd && !disabled && <button type="button" className="text-[12px] font-semibold text-acc hover:underline" onClick={onAdd}>+ Add new</button>}</div>
      <Input list={lid} disabled={disabled} value={value} placeholder="Start typing" onChange={(e) => { const v = e.target.value; const m = opts.find((o) => o.name.toLowerCase() === v.trim().toLowerCase()); onPick(m?.id ?? '', m?.name ?? v) }} />
      <datalist id={lid}>{opts.slice(0, 1500).map((o) => <option key={o.id} value={o.name} />)}</datalist>
      {value.trim() && !hit && <p className="mt-1 text-[12px] text-wa">Not in the master list. Pick one or use + Add new.</p>}
      {hint && hit && <p className="mt-1 text-[12px] text-mut">{hint}</p>}
    </div>
  )
}

export function usePartyOpts(kind: 'cha' | 'shipper' | 'consignee') {
  const r = useRows<{ id: string; name: string; address: string | null; kind: string; active: boolean }>('cfs_parties', { order: 'name', asc: true, limit: 3000 })
  return { ...r, opts: r.rows.filter((x) => x.kind === kind && x.active).map((x): Opt => ({ id: x.id, name: x.name, sub: x.address })) }
}

export function AddPartyModal({ kind, label, onClose, onDone }: { kind: 'cha' | 'shipper' | 'consignee'; label: string; onClose: () => void; onDone: (id: string, name: string) => void }) {
  const tenant = useCfsTenant()
  const [f, setF] = useState({ name: '', address: '', gstin: '' })
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    if (!f.name.trim()) { setErr('Type the name.'); return }
    const { data, error } = await supabase.from('cfs_parties').insert({ tenant_id: tenant, kind, name: f.name.trim(), address: f.address.trim() || null, gstin: f.gstin.trim() || null }).select('id, name').single()
    if (error) { setErr(error.message.includes('duplicate') ? 'That name is already in the list.' : error.message); return }
    toast(`${label} added`); onDone(data.id as string, data.name as string)
  }
  return (
    <Modal open onClose={onClose} title={`Add ${label}`} subtitle="Saved to the Fedrex masters. Everyone picks it from the list from now on." footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4"><Lab label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Lab><Lab label="Address"><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Lab><Lab label="GSTIN (optional)"><Input value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} /></Lab></div>
    </Modal>
  )
}

export function AddNameModal({ table, label, onClose, onDone }: { table: 'cfs_lines' | 'cfs_vessels'; label: string; onClose: () => void; onDone: (id: string, name: string) => void }) {
  const tenant = useCfsTenant()
  const [name, setName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    if (!name.trim()) { setErr('Type the name.'); return }
    const { data, error } = await supabase.from(table).insert({ tenant_id: tenant, name: name.trim() }).select('id, name').single()
    if (error) { setErr(error.message.includes('duplicate') ? 'That name is already in the list.' : error.message); return }
    toast(`${label} added`); onDone(data.id as string, data.name as string)
  }
  return (
    <Modal open onClose={onClose} title={`Add ${label}`} footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></div>}>
      <ErrorLine msg={err} /><Lab label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Lab>
    </Modal>
  )
}

export interface Voyage { id: string; vessel_id: string; voyage: string; eta: string | null; igm_no: string | null; igm_date: string | null }
export function AddVoyageModal({ vesselId, vesselName, onClose, onDone }: { vesselId: string; vesselName: string; onClose: () => void; onDone: (v: Voyage) => void }) {
  const tenant = useCfsTenant()
  const [f, setF] = useState({ voyage: '', eta: '', igm_no: '', igm_date: '' })
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    if (!f.voyage.trim()) { setErr('Type the voyage.'); return }
    const { data, error } = await supabase.from('cfs_voyages').insert({ tenant_id: tenant, vessel_id: vesselId, voyage: f.voyage.trim(), eta: f.eta || null, igm_no: f.igm_no.trim() || null, igm_date: f.igm_date || null }).select('*').single()
    if (error) { setErr(error.message.includes('duplicate') ? 'That voyage already exists for this vessel.' : error.message); return }
    toast('Voyage added'); onDone(data as Voyage)
  }
  return (
    <Modal open onClose={onClose} title={`Add voyage for ${vesselName}`} subtitle="ETA, IGM number and IGM date are filled into the job order when this voyage is picked." footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4"><Lab label="Voyage"><Input value={f.voyage} onChange={(e) => setF({ ...f, voyage: e.target.value })} /></Lab><Lab label="ETA"><Input type="date" value={f.eta} onChange={(e) => setF({ ...f, eta: e.target.value })} /></Lab><Lab label="IGM number"><Input value={f.igm_no} onChange={(e) => setF({ ...f, igm_no: e.target.value })} /></Lab><Lab label="IGM date"><Input type="date" value={f.igm_date} onChange={(e) => setF({ ...f, igm_date: e.target.value })} /></Lab></div>
    </Modal>
  )
}
