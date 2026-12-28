import { useState } from 'react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'

/** SQL 4014: the file picked as the TDS declaration did not pass. Says why; offers the payment advice when it is that; an Admin can let it through with a reason. */
export function TdsRefused({ file, kind, why, busy, isAdmin, onAdvice, onAnyway, onCancel }: {
  file: File; kind: string; why: string; busy?: boolean; isAdmin: boolean; onAdvice?: () => void; onAnyway: (reason: string) => void; onCancel: () => void
}) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  return (
    <div role="alert" className="rounded-btn border border-red-300 bg-surface px-3 py-2.5 text-xs text-body dark:border-red-400/50" data-testid="tds-refused" data-kind={kind}>
      <p className="break-words text-[13px] font-semibold text-red-700 dark:text-red-300">Not uploaded: {file.name}</p>
      <p className="mt-1">{why}</p>
      <p className="mt-1 text-muted">Taken here: our TDS declaration format on the customer's letterhead, filled in, signed and stamped; or Form 16A.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {kind === 'advice' && onAdvice && <Button size="sm" className="max-sm:min-h-10" disabled={busy} onClick={onAdvice}>File as payment advice</Button>}
        {isAdmin && !open && <Button size="sm" className="max-sm:min-h-10" variant="secondary" disabled={busy} onClick={() => setOpen(true)}>Upload anyway (Admin)</Button>}
        {!open && <Button size="sm" className="max-sm:min-h-10" variant="ghost" onClick={onCancel}>Close</Button>}
      </div>
      {isAdmin && open && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <TextInput className="min-w-0 flex-1 basis-56" autoFocus aria-label="Why this file is taken as the TDS declaration" placeholder="Why this file is taken as the TDS declaration" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button size="sm" className="max-sm:min-h-10" disabled={busy || reason.trim().length < 5} onClick={() => onAnyway(reason.trim())}>{busy ? 'Uploading…' : 'Upload with this reason'}</Button>
          <Button size="sm" className="max-sm:min-h-10" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
        </div>
      )}
    </div>
  )
}
