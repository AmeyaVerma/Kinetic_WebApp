import { useCallback, useEffect, useMemo, useState } from 'react'
import { blankStandIns } from '../../lib/containerSlots'
import { canSetContainerDates } from '../../lib/rbac'
import { useCurrentUser } from '../../store/useAuthStore'
import { TextInput } from '../ui/Field'
import { DateBox } from '../ui/DateInput'
import { Button } from '../ui/Button'
import { supabase } from '../../lib/supabaseClient'
import { bumpLifecycle } from '../../lib/lifecycleProgress'
import { fmtDate } from '../../lib/dates'
import type { FfShipment } from '../../lib/types'

type Row = { id: string; container_no: string | null; [k: string]: string | null }
/** Date columns per direction, in the order a container normally moves. Picked up has no lifecycle step; it only sits on the container. */
const IMPORT_COLS: { field: string; label: string }[] = [
  { field: 'discharged_on', label: 'Discharged' }, { field: 'port_in_on', label: 'Port in' }, { field: 'port_out_on', label: 'Port out' },
  { field: 'cfs_in_on', label: 'CFS in' }, { field: 'cfs_out_on', label: 'CFS out' }, { field: 'empty_dropoff_on', label: 'Empty drop off' },
]
const EXPORT_COLS: { field: string; label: string }[] = [
  { field: 'empty_pickup_on', label: 'Empty pickup' }, { field: 'stuffed_on', label: 'Stuffed' }, { field: 'gate_in_on', label: 'Gate-in' },
  { field: 'sailed_on', label: 'Sailed' }, { field: 'empty_return_on', label: 'Empty return' },
]
const PICKED_UP = { field: 'picked_up_on', label: 'Picked up' }

/**
 * Container info dates: one column per container date for this direction. They are the SAME dates the Lifecycle tab's container steps use
 * (columns on the container), so a date typed here shows on the step and the other way round. A date out of order is a warning, never a block.
 */
export function ContainerDateColumns({ shipment, canEdit: roleOk }: { shipment: FfShipment; canEdit: boolean }) {
  const user = useCurrentUser()
  const canEdit = roleOk && canSetContainerDates(user?.role) // 1212: any staff login, no tick (the server decides the same way)
  const dir = shipment.bookingType
  const cols = useMemo(() => (dir === 'Import' ? [...IMPORT_COLS, PICKED_UP] : dir === 'Export' ? EXPORT_COLS : []), [dir])
  const [rows, setRows] = useState<Row[]>([])
  const [msg, setMsg] = useState('')
  const [all, setAll] = useState<Record<string, string>>({})
  const load = useCallback(async () => {
    if (!shipment.dbId) return
    const { data } = await supabase.from('ff_containers').select('*').eq('ff_shipment_id', shipment.dbId).order('created_at')
    setRows(blankStandIns((data as Row[]) ?? []))
  }, [shipment.dbId])
  useEffect(() => { void load() }, [load])

  const save = async (field: string, changes: { id: string; d: string | null; old: string | null }[]) => {
    if (!shipment.dbId || changes.length === 0) return
    setMsg('')
    const { error } = await supabase.rpc('set_ff_container_dates', { p_ff: shipment.dbId, p_field: field, p_rows: changes })
    if (error) setMsg(error.message)
    await load()
    bumpLifecycle(shipment.dbId)
  }

  // order warnings: within one container, a later column dated before an earlier one
  const order = cols.filter((c) => c.field !== PICKED_UP.field)
  const warnings: string[] = []
  for (const r of rows) {
    const dated = order.filter((c) => r[c.field])
    for (let i = 1; i < dated.length; i++) {
      if ((r[dated[i].field] as string) < (r[dated[i - 1].field] as string)) warnings.push(`${r.container_no ?? 'A container'}: ${dated[i].label} (${fmtDate(r[dated[i].field])}) is before ${dated[i - 1].label} (${fmtDate(r[dated[i - 1].field])}).`)
    }
  }

  if (cols.length === 0) return <p className="text-xs text-muted">Set Import or Export on the booking to record container dates.</p>
  if (rows.length === 0) return <p className="text-xs text-muted">Add the containers first, then their dates appear here.</p>
  return (
    <div className="space-y-2 pt-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Container dates ({dir})</p>
      <div className="overflow-x-auto rounded-card border border-line">
        <table className="w-full min-w-[40rem] text-left text-xs">
          <thead>
            <tr className="border-b border-line bg-surface-2/60 text-[11px] uppercase tracking-wide text-muted">
              <th className="px-3 py-2 font-medium">Container</th>
              {cols.map((c) => (
                <th key={c.field} className="px-2 py-2 font-medium">
                  {c.label}
                  <span className="block font-mono normal-case text-[10px] text-muted">{rows.filter((r) => r[c.field]).length} of {rows.length}</span>
                  {canEdit && rows.length > 1 && (
                    <span className="mt-1 flex items-center gap-1 normal-case">
                      <TextInput type="date" className="w-28" value={all[c.field] ?? ''} onChange={(e) => setAll({ ...all, [c.field]: e.target.value })} />
                      <Button size="sm" variant="ghost" disabled={!all[c.field]} onClick={() => { void save(c.field, rows.filter((r) => r[c.field] !== all[c.field]).map((r) => ({ id: r.id, d: all[c.field], old: r[c.field] ?? null }))); setAll({ ...all, [c.field]: '' }) }}>All</Button>
                    </span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line last:border-0">
                <td className="px-3 py-2 font-mono">{r.container_no || <span className="font-sans text-muted">No number yet{r.size_type ? ` · ${r.size_type}` : ''}</span>}</td>
                {cols.map((c) => (
                  <td key={c.field} className="px-2 py-1.5">
                    <DateBox disabled={!canEdit} aria-label={`${c.label ?? c.field} for ${r.container_no ?? 'container'}`} className="w-32 rounded-btn border border-line bg-card px-1.5 py-1 text-xs"
                      value={r[c.field] ?? ''} onChange={(e) => void save(c.field, [{ id: r.id, d: e.target.value || null, old: r[c.field] ?? null }])} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {warnings.map((w) => <p key={w} className="text-[11px] text-wa">Warning: {w}</p>)}
      {msg && <p className="text-xs text-accent-coral">{msg}</p>}
    </div>
  )
}
