import { useCallback, useEffect, useState } from 'react'
import { Button } from '../ui/Button'
import { fmtDateTime } from '../../lib/dates'
import { openInTab } from '../../lib/openFile'
import { signedUrl, slotLabel } from '../../lib/ffDocs'
import { removedFiles, restoreFile, type RemovedFile } from '../../lib/docFiles'

/** F137: every file taken off this booking, by whom and why, with Put back. Nothing shows when none was removed. */
export function RemovedFiles({ ffId, bookingType, version, onRestored }: { ffId: string; bookingType?: string | null; version: number; onRestored: () => void }) {
  const [rows, setRows] = useState<RemovedFile[]>([])
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => setRows(await removedFiles(ffId)), [ffId])
  useEffect(() => { void load() }, [load, version])
  if (!rows.length) return null
  const back = async (r: RemovedFile) => {
    setBusy(r.id); setMsg('')
    const e = await restoreFile(r.id)
    setBusy('')
    if (e) { setMsg(e); return }
    await load(); onRestored()
  }
  return (
    <details className="rounded-card border border-line" data-testid="removed-files">
      <summary className="cursor-pointer px-4 py-2.5 text-sm font-medium text-heading max-sm:min-h-10">Removed files <span className="text-xs font-normal text-muted">· {rows.length}</span></summary>
      <ul className="divide-y divide-line border-t border-line">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 text-xs">
            <span className="min-w-0 flex-1 basis-60">
              <span className="block break-words font-medium text-heading">{slotLabel(r.slot, bookingType)}: {r.file_name}</span>
              <span className="block text-muted">Removed by {r.removed_by ?? 'staff'}, {fmtDateTime(r.removed_at)}: {r.reason}</span>
            </span>
            <Button size="sm" className="max-sm:min-h-10" variant="ghost" onClick={() => void openInTab(() => signedUrl(r.storage_path)).then((ok) => { if (!ok) setMsg('Could not open that file.') })}>View</Button>
            {r.can_restore && <Button size="sm" className="max-sm:min-h-10" variant="secondary" disabled={busy === r.id} onClick={() => void back(r)}>{busy === r.id ? 'Putting back…' : 'Put back'}</Button>}
          </li>
        ))}
      </ul>
      {msg && <p className="px-4 pb-2.5 text-xs text-accent-coral">{msg}</p>}
    </details>
  )
}
