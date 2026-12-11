import { useEffect, useState } from 'react'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'

export type ExtraField = { k: string; label: string; type?: 'text' | 'number' | 'date'; ph?: string }

/** G5: extra master fields (columns from migration 0552). Saved when you leave a box; hidden until the columns exist. */
export function MasterExtras({ table, id, fields, canEdit }: { table: 'agents' | 'vessels'; id: string; fields: ExtraField[]; canEdit: boolean }) {
  const [x, setX] = useState<Record<string, string | number | null> | null>(null)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    void supabase.from(table).select(fields.map((f) => f.k).join(',')).eq('id', id).maybeSingle().then(({ data, error }) => { if (!error && data) setX(data as unknown as Record<string, string | number | null>) })
  }, [table, id]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!x) return null
  const save = async (f: ExtraField, v: string) => {
    const val = v.trim() === '' ? null : f.type === 'number' ? Number(v) : v.trim()
    const { error } = await supabase.from(table).update({ [f.k]: val }).eq('id', id)
    setMsg(error ? error.message : 'Saved.')
  }
  return (
    <div className="grid gap-2 sm:grid-cols-3">
      {fields.map((f) => <label key={f.k} className="text-xs text-muted">{f.label}<TextInput className="mt-1" type={f.type ?? 'text'} disabled={!canEdit} placeholder={f.ph} defaultValue={x[f.k] ?? ''} onBlur={(e) => void save(f, e.target.value)} /></label>)}
      {msg && <p className="text-xs text-muted sm:col-span-3">{msg}</p>}
    </div>
  )
}

export const AGENT_EXTRAS: ExtraField[] = [{ k: 'gst_no', label: 'GST number' }, { k: 'contact_person', label: 'Contact person' }, { k: 'phone', label: 'Phone' }, { k: 'email', label: 'Email' }, { k: 'rate_valid_until', label: 'Rates valid until', type: 'date' }]
export const VESSEL_EXTRAS: ExtraField[] = [{ k: 'current_voyage', label: 'Current voyage' }, { k: 'tracking_url', label: 'Tracking link', ph: 'https://...' }]
