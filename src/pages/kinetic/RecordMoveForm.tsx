import { useEffect, useMemo, useState } from 'react'
import { MasterPicker } from '../../components/masters/MasterPicker'
import { Button } from '../../components/ui/Button'
import { DateInput } from '../../components/ui/DateInput'
import { supabase } from '../../lib/supabaseClient'
import { allowedEvents, K11_ONLY_EVENTS, normaliseContainerNo, iso6346Valid, FLEET_STATUS_LABEL, type ContainerEvent } from '../../lib/klDomain'
import { loadFleet, type KlBox } from './klFleet'

/**
 * K10 / K09 "Record a move": one row in container_events (1002). The database checks the move against the allowed
 * transitions, the time order and who may record it, then changes the box's state. Damaged on a gate-in adds the
 * survey so the box goes to M&R and cannot be allocated.
 */
const IN_DEPOT: ContainerEvent[] = ['gate_in_depot', 'lease_return', 'cancel_pickup']
const cls = 'w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text focus:border-accent focus:outline-none'
const pad = (n: number) => String(n).padStart(2, '0')

export function RecordMoveForm({ admin, initialNo, onSaved }: { admin: boolean; initialNo?: string; onSaved?: (box: string) => void }) {
  const [no, setNo] = useState(initialNo ?? '')
  const [box, setBox] = useState<KlBox | null>(null)
  const [lookup, setLookup] = useState<'idle' | 'none' | 'ok'>('idle')
  const [event, setEvent] = useState<string>('')
  const [depots, setDepots] = useState<{ id: string; name: string }[]>([])
  const [depotId, setDepotId] = useState('')
  const [port, setPort] = useState('')
  const now = new Date()
  const [day, setDay] = useState(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`)
  const [time, setTime] = useState(`${pad(now.getHours())}:${pad(now.getMinutes())}`)
  const [eir, setEir] = useState('')
  const [truck, setTruck] = useState('')
  const [damaged, setDamaged] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => { let live = true; void supabase.from('empty_depots').select('id, name').order('name').then(({ data }) => { if (live) setDepots((data as { id: string; name: string }[] | null) ?? []) }); return () => { live = false } }, [])
  const key = normaliseContainerNo(no)
  useEffect(() => {
    if (key.length < 11) { setBox(null); setLookup('idle'); return }
    let live = true
    void loadFleet({ containerNo: key }).then((r) => { if (!live) return; const b = r.boxes[0] ?? null; setBox(b); setLookup(b ? 'ok' : 'none'); if (b?.port) setPort(b.port) })
    return () => { live = false }
  }, [key])
  // lease and empty-repositioning moves are recorded on Box balance and leasing (K11), so the lease and the move stay in step
  const moves = useMemo(() => allowedEvents(box?.fleetStatus ?? null, admin).filter((m) => !K11_ONLY_EVENTS.includes(m.event)), [box, admin])
  useEffect(() => { if (!moves.some((m) => m.event === event)) setEvent(moves[0]?.event ?? '') }, [moves, event])
  const picked = moves.find((m) => m.event === event)
  const showCondition = IN_DEPOT.includes(event as ContainerEvent)

  const save = async (next: boolean) => {
    setMsg(null)
    if (!box) { setMsg({ ok: false, text: 'Pick a box from the fleet first.' }); return }
    if (!picked) { setMsg({ ok: false, text: 'This box has no move you can record from its state.' }); return }
    const at = new Date(`${day}T${time || '00:00'}:00`)
    if (Number.isNaN(at.getTime())) { setMsg({ ok: false, text: 'Enter the date and time of the move.' }); return }
    const note = [eir && `EIR ${eir.trim()}`, truck && `Truck ${truck.trim()}`].filter(Boolean).join(' · ') || null
    const row = { container_id: box.id, event: picked.event, event_at: at.toISOString(), port: port.trim() || null, depot_id: depotId || null, booking_id: box.bookingId, note, source: 'staff' }
    const { error } = await supabase.from('container_events').insert(row)
    if (error) { setMsg({ ok: false, text: error.message }); return }
    if (showCondition && damaged) {
      const { error: e2 } = await supabase.from('container_events').insert({ ...row, event: 'survey_damaged', event_at: new Date(at.getTime() + 60_000).toISOString(), note: 'Damaged at gate-in' })
      if (e2) { setMsg({ ok: false, text: `Move saved, but the damage survey was not: ${e2.message}` }); return }
    }
    setMsg({ ok: true, text: `${picked.label} saved for ${box.containerNo}.` })
    onSaved?.(box.containerNo)
    if (next) { setNo(''); setEir(''); setTruck(''); setDamaged(false) }
  }

  return (
    <div className="space-y-3">
      <label className="block"><span className="mb-1 block text-fs-caption font-medium text-text-2">Container *</span>
        <input className={`${cls} font-mono uppercase`} value={no} onChange={(e) => setNo(e.target.value)} placeholder="KLNU 200241 0" aria-label="Container" /></label>
      {lookup === 'none' && <p className="text-fs-caption text-chip-hold-fg">No box with this number in the fleet{iso6346Valid(key) ? '' : ' (and the check digit is wrong)'}.</p>}
      {box && <p className="text-fs-caption text-text-muted">Now: {box.fleetStatus ? FLEET_STATUS_LABEL[box.fleetStatus] : 'state not known'}{box.bookingRef ? ` · ${box.bookingRef}` : ''}</p>}
      <label className="block"><span className="mb-1 block text-fs-caption font-medium text-text-2">Move *</span>
        <select className={cls} value={event} onChange={(e) => setEvent(e.target.value)} aria-label="Move" disabled={!box}>
          {moves.map((m) => <option key={m.event} value={m.event}>{m.label}{m.adminOnly ? ' (Admin)' : ''}</option>)}
        </select></label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block"><span className="mb-1 block text-fs-caption font-medium text-text-2">Depot</span>
          <MasterPicker master="empty_yard" value={depots.find((d) => d.id === depotId)?.name ?? ''} placeholder="Search or add a depot"
            onPick={(p) => { const id = p.id; if (!id) return; if (!depots.some((d) => d.id === id)) setDepots((ds) => [...ds, { id, name: p.name }]); setDepotId(id) }} onClear={() => setDepotId('')} /></label>
        <label className="block"><span className="mb-1 block text-fs-caption font-medium text-text-2">Port or terminal</span>
          <input className={cls} value={port} onChange={(e) => setPort(e.target.value)} aria-label="Port or terminal" /></label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className="mb-1 block text-fs-caption font-medium text-text-2">Date *</span><DateInput value={day} onChange={setDay} aria-label="Date of the move" /></label>
        <label className="block"><span className="mb-1 block text-fs-caption font-medium text-text-2">Time</span><input type="time" className={cls} value={time} onChange={(e) => setTime(e.target.value)} aria-label="Time of the move" /></label>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block"><span className="mb-1 block text-fs-caption font-medium text-text-2">EIR no.</span><input className={cls} value={eir} onChange={(e) => setEir(e.target.value)} aria-label="EIR number" /></label>
        <label className="block"><span className="mb-1 block text-fs-caption font-medium text-text-2">Truck and transporter</span><input className={cls} value={truck} onChange={(e) => setTruck(e.target.value)} aria-label="Truck and transporter" /></label>
      </div>
      <p className="text-fs-caption text-text-muted">Booking: {box?.bookingRef ?? (picked?.needsBooking ? 'none found on the box; this move needs one' : '—')}</p>
      {showCondition && (
        <div>
          <span className="mb-1 block text-fs-caption font-medium text-text-2">Condition</span>
          <div className="inline-flex rounded-btn border border-border p-0.5" role="group" aria-label="Condition">
            {[false, true].map((d) => <button key={String(d)} type="button" onClick={() => setDamaged(d)} className={`rounded-btn px-3 py-1 text-fs-body ${damaged === d ? 'bg-surface-head font-medium text-text' : 'text-text-muted'}`}>{d ? 'Damaged' : 'Sound'}</button>)}
          </div>
          {damaged && <p className="mt-2 rounded-card bg-chip-customs-bg px-3 py-2 text-fs-caption text-chip-customs-fg">Damaged sends the box to M&amp;R and stops it from being allocated.</p>}
        </div>
      )}
      {msg && <p role="status" className={`text-fs-body ${msg.ok ? 'text-chip-delivered-fg' : 'text-chip-hold-fg'}`}>{msg.text}</p>}
      <div className="flex gap-2 pt-1">
        <Button onClick={() => save(false)} disabled={!box || !picked}>Save move</Button>
        <Button variant="secondary" onClick={() => save(true)} disabled={!box || !picked}>Save and next</Button>
      </div>
    </div>
  )
}
