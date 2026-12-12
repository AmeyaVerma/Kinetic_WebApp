import { useCallback, useEffect, useMemo, useState } from 'react'
import { blankStandIns } from '../../lib/containerSlots'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useCurrentUser } from '../../store/useAuthStore'
import { bumpLifecycle } from '../../lib/lifecycleProgress'
import type { FfShipment } from '../../lib/types'
import { DateInput } from '../ui/DateInput'
import { FfContainersEditor } from '../ff/FfContainersEditor'
import { RksCroSection, RksDoSection } from '../ff/RksBookingTabs'
import { BkCard, bkDate } from './ui'

type Row = { id: string; container_no: string | null; [k: string]: string | null }
interface Col { field: string; label: string }
/** Import dates per the spec (discharged, port out, CFS in, CFS out, empty return) plus Picked up; export keeps its own.
 *  F43 + F44: "Discharged at POD", and no Port in on an import. */
const IMPORT: Col[] = [
  { field: 'discharged_on', label: 'Discharged at POD' }, { field: 'port_out_on', label: 'Port out' },
  { field: 'cfs_in_on', label: 'CFS in' }, { field: 'cfs_out_on', label: 'CFS out' }, { field: 'empty_dropoff_on', label: 'Empty return' },
  { field: 'picked_up_on', label: 'Picked up' },
]
const EXPORT: Col[] = [
  { field: 'empty_pickup_on', label: 'Empty pickup' }, { field: 'stuffed_on', label: 'Stuffed' }, { field: 'gate_in_on', label: 'Gate-in' },
  { field: 'sailed_on', label: 'On board / sailed' }, { field: 'empty_return_on', label: 'Empty return' },
]

/**
 * 10 Container info (T3). Containers table (no., type, packages, line seal, custom seal, net and gross weight, VGM), then the
 * dates per container. The first row has Mark for all under each date: it copies that date to every container, and each
 * container stays editable. The dates are the same ones the Lifecycle container steps use (set_ff_container_dates).
 */
export function ContainerInfoView({ shipment: f }: { shipment: FfShipment }) {
  return (
    <div className="space-y-4">
      <BkCard title="Containers">
        <div className="space-y-4">
          <FfContainersEditor shipment={f} hideDates />
          {f.bookingType === 'Export' && <RksCroSection />}
          {f.bookingType === 'Import' && <RksDoSection />}
        </div>
      </BkCard>
      <ContainerDates shipment={f} />
    </div>
  )
}

function ContainerDates({ shipment: f }: { shipment: FfShipment }) {
  const user = useCurrentUser()
  const access = useAccess()
  const canEdit = ['admin', 'ops', 'documentation'].includes(String(user?.role)) && access.can('rb.lifecycle.container_dates.use') && !f.lcClosed
  const cols = useMemo(() => (f.bookingType === 'Import' ? IMPORT : f.bookingType === 'Export' ? EXPORT : []), [f.bookingType])
  const [rows, setRows] = useState<Row[] | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    if (!f.dbId) return
    const { data } = await supabase.from('ff_containers').select('*').eq('ff_shipment_id', f.dbId).order('created_at')
    setRows(blankStandIns((data as Row[]) ?? []))
  }, [f.dbId])
  // reload when the booking reloads (a container added or removed above refreshes the booking)
  // reload when the container figures on the booking change (not on every new copy of the booking object)
  const conKey = `${f.numberOfContainers ?? ''}|${(f.containerTypes ?? []).map((t) => `${t.t}:${t.n}`).join(',')}`
  useEffect(() => { void load() }, [load, conKey])

  const save = async (field: string, changes: { id: string; d: string | null; old: string | null }[], label: string) => {
    if (!f.dbId || !changes.length) return
    setBusy(true); setMsg('')
    const { error } = await supabase.rpc('set_ff_container_dates', { p_ff: f.dbId, p_field: field, p_rows: changes })
    setBusy(false)
    setMsg(error ? error.message : changes.length > 1 ? `${label} set on ${changes.length} containers.` : '')
    await load()
    bumpLifecycle(f.dbId)
  }

  const warnings: string[] = []
  const order = cols.filter((c) => c.field !== 'picked_up_on')
  for (const r of rows ?? []) {
    const dated = order.filter((c) => r[c.field])
    for (let i = 1; i < dated.length; i++) {
      if ((r[dated[i].field] as string) < (r[dated[i - 1].field] as string)) warnings.push(`${r.container_no ?? 'A container'}: ${dated[i].label} (${bkDate(r[dated[i].field])}) is before ${dated[i - 1].label} (${bkDate(r[dated[i - 1].field])}).`)
    }
  }

  return (
    <BkCard title={`Container dates${f.bookingType ? ` (${f.bookingType})` : ''}`}>
      {!cols.length ? <p className="bk-muted text-[13px]">Set Import or Export on the booking to record container dates.</p>
        : rows === null ? <p className="bk-caption">Loading</p>
        : !rows.length ? <p className="bk-muted text-[13px]">Add the containers first, then their dates appear here.</p>
        : (
          <>
            <div className="overflow-x-auto">
              <table className="bk-table min-w-[44rem]">
                <thead>
                  <tr>
                    <th>Container</th>
                    {cols.map((c) => <th key={c.field}>{c.label}<span className="bk-caption block font-normal normal-case">{rows.filter((r) => r[c.field]).length} of {rows.length}</span></th>)}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={r.id}>
                      <td className="bk-mono whitespace-nowrap">{r.container_no || <span className="bk-muted">No number yet{r.size_type ? ` · ${r.size_type}` : ''}</span>}</td>
                      {cols.map((c) => (
                        <td key={c.field} className="py-1.5 align-top">
                          {canEdit
                            ? <DateInput aria-label={`${c.label}, ${r.container_no ?? 'container'}`} value={r[c.field] ?? ''} className="w-32" onChange={(v) => void save(c.field, [{ id: r.id, d: v || null, old: r[c.field] ?? null }], c.label)} />
                            : <span className="bk-mono">{bkDate(r[c.field], true) || '-'}</span>}
                          {canEdit && i === 0 && rows.length > 1 && r[c.field] && (
                            <button
                              type="button"
                              className="bk-link mt-1 block text-[11px]"
                              disabled={busy || rows.every((x) => x[c.field] === r[c.field])}
                              onClick={() => void save(c.field, rows.filter((x) => x[c.field] !== r[c.field]).map((x) => ({ id: x.id, d: r[c.field], old: x[c.field] ?? null })), c.label)}
                            >Mark for all</button>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="bk-caption mt-2">{canEdit ? 'Pick a date on the first container and use Mark for all to copy it to every container. Each container stays editable. A future date is a plan: the step ticks only once every container date has come.' : 'Operations, Documentation and Admin change container dates.'}</p>
            {warnings.map((w) => <p key={w} className="bk-note bk-note-warn mt-2">Check: {w}</p>)}
          </>
        )}
      {msg && <p className="bk-caption mt-2" role="status">{msg}</p>}
    </BkCard>
  )
}
