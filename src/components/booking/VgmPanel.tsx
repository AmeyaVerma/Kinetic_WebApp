import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { fmtDateTime } from '../../lib/dates'
import type { Booking } from '../../lib/types'
import { vgmProblem, weightDoubts } from '../../lib/boxChecks'
import { useDataStore } from '../../store/useDataStore'

interface VgmRow { id: string; container_no: string; weight_kg: number; method: string; declared_by: string; declared_at: string }
const METHODS = ['Method 1 (weighed)', 'Method 2 (calculated)']

/** K9: VGM per container (weight, method, who declared it, when). The database refuses to issue a BL until every numbered container has one. */
export function VgmPanel({ booking, canEdit, actor }: { booking: Booking; canEdit: boolean; actor: string }) {
  const [rows, setRows] = useState<VgmRow[]>([])
  const [draft, setDraft] = useState<Record<string, { w: string; m: string }>>({})
  const [msg, setMsg] = useState<string | null>(null)
  const norm = (s: string) => s.replace(/\s/g, '').toUpperCase()
  const fleet = useDataStore((s) => s.containers)
  /** possible, and usually a slip: against the gross weight typed for this container and against its own plate */
  const doubts = (no: string, vgm: unknown): string[] => {
    const line = (booking.containerDetails ?? []).find((c) => norm(c.containerNo ?? '') === norm(no)), own = fleet.find((c) => norm(c.containerNo) === norm(no))
    return weightDoubts({ type: line?.containerType || own?.size, gross: line?.grossWeight, vgm, plate: own?.maxGrossWt }).filter((t) => t.startsWith('VGM'))
  }
  const nos = (booking.containerDetails ?? []).map((c) => c.containerNo ?? '').filter((n) => n.trim() !== '')

  const load = useCallback(async () => {
    // bug 18: the table is keyed on the booking's row id (dbId), not its booking number
    if (!booking.dbId) { setRows([]); return }
    const { data } = await supabase.from('booking_vgm').select('*').eq('booking_id', booking.dbId)
    setRows((data ?? []) as VgmRow[])
  }, [booking.dbId])
  useEffect(() => { void load() }, [load])

  const save = async (no: string) => {
    const d = draft[no]
    const w = Number(d?.w), bad = d?.w ? vgmProblem(d.w) : 'Enter the VGM weight in kg.'
    if (bad) { setMsg(`${no}: not saved. ${bad}`); return }
    if (!booking.dbId) { setMsg('Save the booking first.'); return }
    setMsg(null)
    const { error } = await supabase.from('booking_vgm').upsert(
      { booking_id: booking.dbId, container_no: no, weight_kg: w, method: d?.m || METHODS[0], declared_by: actor, declared_at: new Date().toISOString() },
      { onConflict: 'booking_id,container_no' })
    if (error) { setMsg(error.message); return }
    setDraft((x) => { const n = { ...x }; delete n[no]; return n })
    await load()
  }

  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">VGM (verified gross mass)</p>
      {nos.length === 0 && <p className="text-xs text-muted">Add the container numbers above first. A BL cannot be issued until each container has a VGM.</p>}
      {nos.map((no) => {
        const have = rows.find((r) => norm(r.container_no) === norm(no))
        const d = draft[no]
        return (
          <div key={no} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="w-32 font-mono">{no}</span>
            {have && !d ? (
              <>
                <span>{Number(have.weight_kg).toLocaleString('en-IN')} kg · {have.method} · {have.declared_by} · {fmtDateTime(have.declared_at)}</span>
                {canEdit && <Button size="sm" variant="ghost" onClick={() => setDraft((x) => ({ ...x, [no]: { w: String(have.weight_kg), m: have.method } }))}>Change</Button>}
              </>
            ) : canEdit ? (
              <>
                <input type="number" placeholder="kg" aria-label={`VGM in kg for ${no}`} className="h-8 w-28 rounded-btn border border-line bg-surface px-2 text-sm"
                  value={d?.w ?? ''} onChange={(e) => { setMsg(null); setDraft((x) => ({ ...x, [no]: { w: e.target.value, m: x[no]?.m ?? METHODS[0] } })) }} />
                <select aria-label={`How the VGM of ${no} was taken`} className="h-8 rounded-btn border border-line bg-surface px-2 text-sm" value={d?.m ?? METHODS[0]}
                  onChange={(e) => setDraft((x) => ({ ...x, [no]: { w: x[no]?.w ?? '', m: e.target.value } }))}>
                  {METHODS.map((m) => <option key={m}>{m}</option>)}
                </select>
                <Button size="sm" onClick={() => void save(no)}>Declare VGM</Button>
              </>
            ) : <span className="text-xs text-red-600">VGM missing</span>}
            {(d?.w ? (vgmProblem(d.w) ? [] : doubts(no, d.w)) : have ? doubts(no, have.weight_kg) : []).map((t) => <span key={t} role="note" className="w-full text-xs text-amber-700 dark:text-amber-300">{t}</span>)}
          </div>
        )
      })}
      {msg && <p className="text-xs text-red-600">{msg}</p>}
    </div>
  )
}
