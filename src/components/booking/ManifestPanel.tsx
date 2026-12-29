import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import type { Booking } from '../../lib/types'
import { DateBox } from '../ui/DateInput'

interface BlRow { id: string; role: string; bl_number: string | null; manifest_kind: string | null; manifest_ref: string | null; manifest_date: string | null; manifest_filed_by: string | null; manifest_status: string | null }
const STATUSES = ['Not filed', 'Filed', 'Accepted', 'Query raised']

/** K9: manifest filing status per BL (EGM for an export, IGM for an import). Tracking only: nothing is filed from here. */
export function ManifestPanel({ booking, canEdit, actor }: { booking: Booking; canEdit: boolean; actor: string }) {
  const [rows, setRows] = useState<BlRow[]>([])
  const [msg, setMsg] = useState<string | null>(null)
  const kind = booking.direction === 'Export' ? 'EGM' : 'IGM'

  const load = useCallback(async () => {
    if (!booking.dbId) { setRows([]); return } // bug 18: keyed on the row id, not the booking number
    const { data } = await supabase.from('bls').select('id, role, bl_number, manifest_kind, manifest_ref, manifest_date, manifest_filed_by, manifest_status').eq('booking_id', booking.dbId).order('created_at').order('id')
    setRows((data ?? []) as BlRow[])
  }, [booking.dbId])
  useEffect(() => { void load() }, [load])

  const patch = async (id: string, fields: Partial<BlRow>) => {
    setMsg(null)
    const { error } = await supabase.from('bls').update({ manifest_kind: kind, manifest_filed_by: actor, ...fields }).eq('id', id)
    if (error) { setMsg(error.message); return }
    await load()
  }
  if (rows.length === 0) return null
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Manifest filing ({kind}), tracking only</p>
      {rows.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="w-44 font-mono text-xs">{r.role} BL {r.bl_number ?? '(no number yet)'}</span>
          <input disabled={!canEdit} aria-label={`${kind} reference`} className="h-8 w-40 rounded-btn border border-line bg-surface px-2 text-sm" placeholder={`${kind} reference`} defaultValue={r.manifest_ref ?? ''}
            onBlur={(e) => { if (e.target.value !== (r.manifest_ref ?? '')) void patch(r.id, { manifest_ref: e.target.value || null }) }} />
          <DateBox disabled={!canEdit} aria-label="Manifest date" className="h-8 w-36 rounded-btn border border-line bg-surface px-2 text-sm" defaultValue={r.manifest_date ?? ''}
            onChange={(e) => void patch(r.id, { manifest_date: e.target.value || null })} />
          <select disabled={!canEdit} aria-label="Manifest status" className="h-8 rounded-btn border border-line bg-surface px-2 text-sm" value={r.manifest_status ?? 'Not filed'}
            onChange={(e) => void patch(r.id, { manifest_status: e.target.value })}>
            {STATUSES.map((s) => <option key={s}>{s}</option>)}
          </select>
          {r.manifest_filed_by && <span className="text-xs text-muted">last updated by {r.manifest_filed_by}</span>}
        </div>
      ))}
      {!canEdit && <p className="text-xs text-muted">Only people who can edit documents can change this.</p>}
      {msg && <p className="text-xs text-red-600">{msg}</p>}
    </div>
  )
}
