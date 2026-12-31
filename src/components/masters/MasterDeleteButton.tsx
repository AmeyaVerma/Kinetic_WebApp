import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '../ui/Button'
import { HoldYes } from '../ui/DeleteButton'
import { Modal } from '../ui/Modal'
import { TextInput } from '../ui/Field'
import { toast } from '../ui/Toast'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useCurrentUser } from '../../store/useAuthStore'
import { useFfKind } from '../../lib/company'

type Result = { result: 'deleted' | 'inactive' | 'in_use'; name?: string; used_in?: { where: string; rows: number }[]; can_make_inactive?: boolean }

/**
 * Delete one master row (RKS rules), Admin only: the database decides (master_delete, tick "Delete from a master"), this button only asks.
 * An unused row is deleted after a confirm box. A row that is used anywhere (bookings, invoices, voyages, other masters) is refused, the
 * places are listed, and "Deactivate" is offered instead where that master has an inactive setting. Both are written to the audit trail.
 */
export function MasterDeleteButton({ table, id, name, onDone, small = true }: { table: string; id: string; name: string; onDone: () => void; small?: boolean }) {
  const access = useAccess()
  const user = useCurrentUser()
  const rks = useFfKind() === 'rks'
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [used, setUsed] = useState<Result | null>(null)
  if (!rks || !(user?.role === 'admin' || access.can('master.delete.use'))) return null

  const close = () => { setOpen(false); setUsed(null); setErr(''); setReason('') }
  const run = async (makeInactive: boolean) => {
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('master_delete', { p_table: table, p_id: id, p_make_inactive: makeInactive, p_reason: reason.trim() || null })
    setBusy(false)
    if (error) { setErr(error.message); return }
    const r = data as Result
    if (r.result === 'in_use') { setUsed(r); return }
    toast(r.result === 'deleted' ? `${name} deleted` : `${name} deactivated`)
    close(); onDone()
  }
  return (
    <>
      <Button size={small ? 'sm' : 'md'} variant="ghost" className="text-accent-coral" onClick={() => setOpen(true)}><Trash2 size={13} /> Delete</Button>
      <Modal open={open} onClose={close} title={used ? 'This entry is in use' : `Delete ${name}?`}
        footer={used ? (
          <>
            <Button variant="ghost" onClick={close}>Cancel</Button>
            {used.can_make_inactive && <Button disabled={busy} onClick={() => void run(true)}>Deactivate</Button>}
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={close}>Cancel</Button>
            <HoldYes busy={busy} label="Delete" className="inline-flex h-9 items-center justify-center rounded-control border px-4 text-sm font-semibold" onYes={() => void run(false)} />
          </>
        )}>
        {used ? (
          <div className="space-y-2 text-sm">
            <p><strong>{name}</strong> cannot be deleted because it is used in:</p>
            <ul className="list-disc pl-5 text-body">{(used.used_in ?? []).map((u) => <li key={u.where}>{u.where.replace(/_/g, ' ')}: {u.rows} {u.rows === 1 ? 'row' : 'rows'}</li>)}</ul>
            <p className="text-muted">{used.can_make_inactive ? 'Deactivate it instead: it stays on those records but is no longer offered for new ones.' : 'This master has no inactive setting, so it has to stay while it is used.'}</p>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <p>This removes <strong>{name}</strong> from the master. If anything uses it, nothing is deleted and you can deactivate it instead. A deleted entry does not go to the Bin: <strong>this cannot be undone</strong>. Every delete is recorded.</p>
            <label className="block text-xs text-muted">Reason (optional)<TextInput className="mt-1" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          </div>
        )}
        {err && <p className="mt-2 text-xs text-er">{err}</p>}
      </Modal>
    </>
  )
}
