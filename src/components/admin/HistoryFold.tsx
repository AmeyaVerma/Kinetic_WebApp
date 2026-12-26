import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useFeature } from '../../lib/features'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { RecordHistory, type HistoryTable } from './RecordHistory'

/** SQL 3668 (D7): "History" on one bill, payment, bank match or rebate note. Admins only, because it carries what we pay; the database refuses anyone else. Closed until pressed. */
export function HistoryFold({ table, recordId, className = '' }: { table: HistoryTable; recordId: string | null | undefined; className?: string }) {
  const on = useFeature('money_history'), admin = useIsAdminView()
  const [open, setOpen] = useState(false)
  if (!on || !admin || !recordId) return null
  return (
    <div className={className} data-testid="history-fold">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex items-center gap-1 text-[12px] font-semibold text-link hover:underline"><ChevronDown size={12} aria-hidden="true" className={open ? '' : '-rotate-90'} />History</button>
      {open && <div className="mt-1 rounded-btn border border-line px-3 py-2"><RecordHistory table={table} recordId={recordId} /></div>}
    </div>
  )
}
