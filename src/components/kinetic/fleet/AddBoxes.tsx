import { useMemo, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { containerNoProblem } from '../../../lib/containerNo'
import { displayContainerNo } from '../../../lib/klDomain'
import { useAuthStore } from '../../../store/useAuthStore'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { MasterPicker } from '../../masters/MasterPicker'
import { portShown } from '../../../lib/portDisplay'
import type { KlBox } from '../../../pages/kinetic/klFleet'
import { resolvePlace } from './fleetPlaces'
import { boxesToAdd } from './addBoxesList'

/** The sizes of the fleet list, written as the boxes already in it are. */
const SIZES = [
  { key: '20GP', label: "20' standard (20GP)", size: '20 FT', container_type: 'HD', iso_type: '2210' },
  { key: '40GP', label: "40' standard (40GP)", size: '40 FT', container_type: 'HD', iso_type: '4310' },
  { key: '40HC', label: "40' high cube (40HC)", size: '40 FT', container_type: 'HC', iso_type: '4510' },
  { key: '20RF', label: "20' reefer (20RF)", size: '20 FT', container_type: 'REF', iso_type: '2230' },
  { key: '40RF', label: "40' reefer (40RF)", size: '40 FT', container_type: 'REF', iso_type: '4330' },
]
const top = (v: (string | null)[]) => { const m = new Map<string, number>(); for (const x of v) if (x?.trim()) m.set(x, (m.get(x) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]).map(([k]) => k) }

/** Admin: add one container to the fleet, or paste a list. All are saved together or none. They start as Available at the depot given. */
export function AddBoxes({ boxes, onClose, onAdded }: { boxes: KlBox[]; onClose: () => void; onAdded: (n: number) => void }) {
  const tenant = useAuthStore((s) => s.activeCompanyId)
  const have = useMemo(() => new Set(boxes.map((b) => b.containerNo.toUpperCase())), [boxes])
  const ports = useMemo(() => top(boxes.map((b) => b.port)), [boxes]), owners = useMemo(() => top(boxes.map((b) => b.owner)), [boxes])
  const [text, setText] = useState(''), [size, setSize] = useState('20GP'), [owner, setOwner] = useState(owners[0] ?? '')
  const [depot, setDepot] = useState<{ id: string; name: string } | null>(null), [port, setPort] = useState('')
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const list = useMemo(() => boxesToAdd(text, have, containerNoProblem), [text, have]), bad = list.filter((x) => x.problem), good = list.filter((x) => !x.problem)
  const wrong = !list.length ? 'Type or paste the container numbers.' : bad.length ? 'Correct or take out the numbers marked below.' : !depot ? 'Pick the depot the containers stand at.' : !port ? 'Pick the port.' : ''

  const pickDepot = async (id: string, name: string) => {
    setDepot({ id, name })
    // the port the depot serves, when it can be read from its name or town
    const { data } = await supabase.from('empty_depots').select('city').eq('id', id).maybeSingle()
    const place = resolvePlace(name) ?? resolvePlace((data as { city: string | null } | null)?.city)
    const hit = place && ports.find((p) => resolvePlace(p)?.id === place.id)
    setPort(hit ?? '')
  }
  const save = async () => {
    const s = SIZES.find((x) => x.key === size)
    if (wrong || !s || !depot || !tenant) return
    setBusy(true); setErr('')
    const { error } = await supabase.from('containers').insert(good.map((x) => ({
      tenant_id: tenant, container_no: x.no, size: s.size, container_type: s.container_type, iso_type: s.iso_type, status: 'AVAILABLE',
      port, current_depot_id: depot.id, owner: owner.trim() || null,
    })))
    setBusy(false)
    if (error) { setErr(error.code === '23505' ? 'One of these containers is in the fleet already. Nothing was added. Reload the page and try again.' : `Nothing was added. ${error.message}`); return }
    onAdded(good.length)
  }
  const input = 'w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text', label = 'block text-fs-caption text-text-muted'
  return (
    <Modal open onClose={onClose} title="Add boxes to the fleet" subtitle="One number, or a list pasted from Excel or a mail. They start as Available at this depot."
      footer={<div className="flex items-center justify-end gap-2">{wrong && list.length > 0 && <span className="mr-auto text-fs-caption text-text-muted">{wrong}</span>}
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button disabled={busy || !!wrong} why={wrong || undefined} onClick={() => void save()}>{busy ? 'Adding…' : `Add ${good.length || ''} ${good.length === 1 ? 'box' : 'boxes'}`.replace('  ', ' ')}</Button></div>}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={`${label} sm:col-span-2`}>Container numbers *<textarea autoFocus rows={4} className={`${input} mt-1 font-mono`} value={text} onChange={(e) => setText(e.target.value)} placeholder="One per line, or separated by spaces or commas" /></label>
        {list.length > 0 && (
          <ul className="max-h-40 overflow-y-auto text-fs-caption sm:col-span-2" aria-label="Numbers read">
            {list.map((x, i) => <li key={`${x.no}${i}`} className={x.problem ? 'text-chip-hold-fg' : 'text-text-2'}><span className="font-mono">{displayContainerNo(x.no)}</span>: {x.problem ?? 'ok'}</li>)}
          </ul>
        )}
        <label className={label}>Size and type *<select className={`${input} mt-1`} value={size} onChange={(e) => setSize(e.target.value)}>{SIZES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></label>
        <label className={label}>Owner<input className={`${input} mt-1`} list="kl-fleet-owners" value={owner} onChange={(e) => setOwner(e.target.value)} /><datalist id="kl-fleet-owners">{owners.map((o) => <option key={o} value={o} />)}</datalist></label>
        <div className={label}>Depot *<div className="mt-1"><MasterPicker master="empty_yard" value={depot?.name ?? ''} placeholder="Search a depot" onPick={(p) => { if (p.id) void pickDepot(p.id, p.name) }} onClear={() => { setDepot(null); setPort('') }} /></div></div>
        <label className={label}>Port *<select className={`${input} mt-1`} value={port} onChange={(e) => setPort(e.target.value)}><option value="">Pick a port</option>{ports.map((p) => <option key={p} value={p}>{portShown(p)}</option>)}</select></label>
      </div>
      {err && <p role="alert" className="mt-3 text-fs-body text-chip-hold-fg">{err}</p>}
    </Modal>
  )
}
