import { useCallback, useEffect, useState } from 'react'
import { useAccess } from '../../lib/access'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { DateBox } from '../ui/DateInput'
import { DeleteButton } from '../ui/DeleteButton'
import { removeRow } from '../../lib/removeRow'

interface H {
  id: string
  holiday_date: string
  name: string
}

/** The company holiday calendar (REQ-055), stored per company; HR and Admin maintain it. */
export function HolidaysTab() {
  const access = useAccess()
  const canEdit = access.can('hr.holidays.use')
  const [rows, setRows] = useState<H[]>([])
  const [date, setDate] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const { data } = await supabase.from('holidays').select('id, holiday_date, name').order('holiday_date')
    setRows((data as H[]) ?? [])
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const add = async () => {
    setError('')
    const { error: err } = await supabase.from('holidays').insert({ holiday_date: date, name: name.trim() })
    if (err) return setError(err.message)
    setDate('')
    setName('')
    await load()
  }

  return (
    <Card>
      <div className="space-y-3 px-5 pb-5 pt-5">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Company holidays</p>
        {canEdit && (
          <div className="flex flex-wrap items-end gap-2">
            <DateBox value={date} onChange={(e) => setDate(e.target.value)} className="rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading focus:border-primary focus:outline-none" />
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Holiday name" className="w-56 rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading focus:border-primary focus:outline-none" />
            <Button size="sm" disabled={!date || !name.trim()} className="disabled:opacity-50" onClick={() => void add()}>Add holiday</Button>
            {error && <span className="text-xs text-accent-coral">{error}</span>}
          </div>
        )}
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {rows.map((h) => (
            <div key={h.id} className="flex items-center gap-3 rounded-btn border border-line bg-surface-2/40 px-3 py-2 text-xs">
              <span className="font-mono font-medium text-heading">{fmtDate(h.holiday_date)}</span>
              <span className="text-body">{h.name}</span>
              <span className="ml-auto text-muted">{new Date(`${h.holiday_date}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long' })}</span>
              {canEdit && <DeleteButton what={h.name} onConfirm={async () => { const bad = await removeRow('holidays', h.id); if (!bad) void load(); return bad }} />}
            </div>
          ))}
          {rows.length === 0 && <p className="text-xs text-muted">No holidays entered yet.</p>}
        </div>
      </div>
    </Card>
  )
}
