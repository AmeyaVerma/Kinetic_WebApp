import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { saveContainer } from '../../lib/containerSlots'
import { Select, TextInput } from '../ui/Field'
import type { ContainerRow } from '../../lib/ffDocs'
import type { FfShipment } from '../../lib/types'

type Extra = { id: string; tare_kg: number | null; container_status: string | null; reefer_temp_c: number | null; reefer_humidity_pct: number | null; reefer_vent_cbm_h: number | null; hazmat_class: string | null; un_no: string | null }
const STATUSES = ['Available', 'On hire', 'Under repair', 'Returned']

/**
 * G4: per-container extras under the container table. Tare and status for every box; reefer settings only for reefer types (RF / reefer / HR);
 * hazmat class and UN number only when the booking is Hazardous. Each field saves when you leave it. Gross = Net + Tare is suggested (S5), never forced.
 */
const isReefer = (t: string | null) => /\b(rf|rh|reefer|hr)\b|^\d{2}\s?(rf|rh)/i.test(t ?? '')
/** `special`: only reefer and hazardous boxes, without Tare (it is in the container's edit box) and Status, which nobody filled (RKS, F174). */
export function ContainerExtras({ shipment, rows: allRows, canEdit, special = false }: { special?: boolean; shipment: FfShipment; rows: ContainerRow[]; canEdit: boolean }) {
  const rows = special && shipment.hazmatStatus !== 'Haz' ? allRows.filter((r) => isReefer(r.size_type)) : allRows
  const [extra, setExtra] = useState<Map<string, Extra>>(new Map())
  const [msg, setMsg] = useState('')
  const ids = rows.map((r) => r.id).join(',')
  useEffect(() => {
    if (!rows.length) return
    void supabase.from('ff_containers').select('id, tare_kg, container_status, reefer_temp_c, reefer_humidity_pct, reefer_vent_cbm_h, hazmat_class, un_no').in('id', rows.map((r) => r.id))
      .then(({ data, error }) => { if (!error) setExtra(new Map(((data as Extra[]) ?? []).map((e) => [e.id, e]))) })
  }, [ids]) // eslint-disable-line react-hooks/exhaustive-deps
  const haz = shipment.hazmatStatus === 'Haz'
  const save = async (id: string, patch: Record<string, string | number | null>) => {
    setMsg('')
    const bad = await saveContainer(id, patch)
    if (bad) setMsg(bad)
    else setExtra((m) => new Map(m).set(id, { ...(m.get(id) as Extra), id, ...patch } as Extra))
  }
  const num = (v: string) => (v.trim() === '' ? null : Number(v))
  if (!rows.length || extra.size === 0 && !msg) return null
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold text-ink">{special ? (haz ? 'Hazardous and reefer details' : 'Reefer settings') : 'More about each container'}</p>
      {rows.map((r) => {
        const e = extra.get(r.id)
        const reefer = isReefer(r.size_type)
        const net = Number(r.net_weight_kg) || 0
        const suggestGross = e?.tare_kg && net ? net + Number(e.tare_kg) : null
        return (
          <div key={r.id} className="grid grid-cols-2 gap-2 rounded-btn border border-line p-2 text-xs sm:grid-cols-4">
            <p className="col-span-2 font-mono text-sm sm:col-span-4">{r.container_no || <span className="font-sans text-muted">No number yet</span>} <span className="text-muted">{r.size_type}</span></p>
            {!special && <><label>Tare (kg)<TextInput type="number" disabled={!canEdit} defaultValue={e?.tare_kg ?? ''} onBlur={(ev) => void save(r.id, { tare_kg: num(ev.target.value) })} /></label>
            <label>Status<Select disabled={!canEdit} value={e?.container_status ?? ''} onChange={(ev) => void save(r.id, { container_status: ev.target.value || null })}><option value="">Not set</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</Select></label></>}
            {!special && suggestGross != null && Number(r.gross_weight_kg) !== suggestGross && <p className="col-span-2 self-end text-muted">Net + tare = {suggestGross.toLocaleString()} kg (gross is {r.gross_weight_kg ?? 'blank'}). Edit gross above if it should match.</p>}
            {reefer && <>
              <label>Temperature (°C)<TextInput type="number" disabled={!canEdit} defaultValue={e?.reefer_temp_c ?? ''} onBlur={(ev) => void save(r.id, { reefer_temp_c: num(ev.target.value) })} /></label>
              <label>Humidity (%)<TextInput type="number" disabled={!canEdit} defaultValue={e?.reefer_humidity_pct ?? ''} onBlur={(ev) => void save(r.id, { reefer_humidity_pct: num(ev.target.value) })} /></label>
              <label>Ventilation (cbm/h)<TextInput type="number" disabled={!canEdit} defaultValue={e?.reefer_vent_cbm_h ?? ''} onBlur={(ev) => void save(r.id, { reefer_vent_cbm_h: num(ev.target.value) })} /></label>
            </>}
            {haz && <>
              <label>Hazmat class<TextInput disabled={!canEdit} defaultValue={e?.hazmat_class ?? ''} onBlur={(ev) => void save(r.id, { hazmat_class: ev.target.value.trim() || null })} /></label>
              <label>UN number<TextInput disabled={!canEdit} placeholder="UN1234" defaultValue={e?.un_no ?? ''} onBlur={(ev) => void save(r.id, { un_no: ev.target.value.trim().toUpperCase() || null })} /></label>
            </>}
          </div>
        )
      })}
      {msg && <p className="text-xs text-accent-coral">{msg}</p>}
    </div>
  )
}
