import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'
import { openInTab } from '../../lib/openFile'
import { Button } from '../ui/Button'

interface Row { id: string; document_name: string; storage_path: string; removed_at: string; removed_by: string | null; reason: string | null; can_restore: boolean }

/** F137 (SQL 3400): a customer's papers taken off with a reason, and putting one back. Nothing shows when none was removed. */
export function RemovedPapers({ partyId, version, urlOf, onRestored }: { partyId: string; version: number; urlOf: (path: string) => Promise<string | null>; onRestored: () => void }) {
  const [rows, setRows] = useState<Row[]>([])
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => { const { data } = await supabase.rpc('removed_party_documents', { p_party: partyId }); setRows((data as Row[] | null) ?? []) }, [partyId])
  useEffect(() => { void load() }, [load, version])
  if (!rows.length) return null
  const back = async (id: string) => {
    const { error } = await supabase.rpc('restore_party_document', { p_id: id })
    if (error) { setMsg(error.message); return }
    setMsg(''); await load(); onRestored()
  }
  return (
    <details className="border-t border-line" data-testid="removed-papers">
      <summary className="cursor-pointer px-4 py-2.5 text-xs font-medium text-heading">Removed papers <span className="font-normal text-muted">· {rows.length}</span></summary>
      <ul className="divide-y divide-line border-t border-line">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 text-xs">
            <span className="min-w-0 flex-1 basis-52"><span className="block break-words font-medium text-heading">{r.document_name}</span><span className="text-muted">Removed by {r.removed_by ?? 'staff'}, {fmtDateTime(r.removed_at)}{r.reason ? `: ${r.reason}` : ''}</span></span>
            <Button size="sm" className="max-sm:min-h-10" variant="ghost" onClick={() => void openInTab(() => urlOf(r.storage_path))}>View</Button>
            {r.can_restore && <Button size="sm" className="max-sm:min-h-10" variant="secondary" onClick={() => void back(r.id)}>Put back</Button>}
          </li>
        ))}
      </ul>
      {msg && <p className="px-4 pb-2.5 text-xs text-er">{msg}</p>}
    </details>
  )
}
