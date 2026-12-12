import { useEffect, useState } from 'react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { fmtDateTime } from '../../lib/dates'

const STATUSES = ['Not checked', 'Clear', 'Flagged']

/**
 * K9 (Kinetic): sanctions and restricted-party check on a customer or shipper. A booking that names a Flagged party cannot be confirmed
 * until an Admin approves the sanctions check (raised automatically). Admin sets the status; the database enforces the rest.
 */
/** #125: RKS shows a party nobody has screened as "Not screened" (stored as Not checked), never as Clear. */
export function PartySanctions({ partyId, notCheckedLabel = 'Not checked' }: { partyId: string; notCheckedLabel?: string }) {
  const user = useCurrentUser()
  const role = String(useAuthStore((s) => s.viewAsRole) ?? user?.role ?? '')
  const canEdit = role === 'admin'
  const [status, setStatus] = useState('Not checked')
  const [note, setNote] = useState('')
  const [at, setAt] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    void supabase.from('parties').select('sanctions_status, sanctions_note, sanctions_checked_at').eq('id', partyId).maybeSingle().then(({ data }) => {
      const d = data as { sanctions_status: string; sanctions_note: string | null; sanctions_checked_at: string | null } | null
      setStatus(d?.sanctions_status ?? 'Not checked'); setNote(d?.sanctions_note ?? ''); setAt(d?.sanctions_checked_at ?? null)
    })
  }, [partyId])
  const save = async () => {
    setMsg('')
    const now = new Date().toISOString()
    const { error } = await supabase.from('parties').update({ sanctions_status: status, sanctions_note: note || null, sanctions_checked_at: now }).eq('id', partyId)
    if (!error) setAt(now)
    setMsg(error ? error.message : 'Saved.')
  }
  return (
    <div className="mb-4 rounded-btn border border-line p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Sanctions and restricted-party check</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <select value={status} disabled={!canEdit} onChange={(e) => setStatus(e.target.value)} className="h-9 rounded-btn border border-line bg-surface px-2 text-sm">
          {STATUSES.map((s) => <option key={s} value={s}>{s === 'Not checked' ? notCheckedLabel : s}</option>)}
        </select>
        <TextInput placeholder="Note (list checked, reference)" value={note} disabled={!canEdit} onChange={(e) => setNote(e.target.value)} className="w-72" />
        {canEdit ? <Button size="sm" variant="secondary" onClick={() => void save()}>Save</Button> : <span className="text-xs text-muted">Only an Admin can change this.</span>}
        {at && <span className="text-xs text-muted">Last checked {fmtDateTime(at)}</span>}
        {msg && <span className="text-xs text-muted">{msg}</span>}
      </div>
      {status === 'Flagged' && <p className="mt-2 text-xs text-red-600">Bookings naming this party need an Admin's sanctions approval before they can be confirmed.</p>}
    </div>
  )
}
