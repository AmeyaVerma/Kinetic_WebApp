import { useMemo } from 'react'
import { useRows } from './core'
import { creditByInvoice, type DueNote } from './money'

export interface CreditNote extends DueNote { id: string; note_no: string; note_date: string; cgst?: number | null; sgst?: number | null; igst?: number | null }
/** Approved credit less debit notes per invoice, for every screen that says how much is owed. */
export function useCredits() {
  const r = useRows<CreditNote>('cfs_notes', { limit: 20000 })
  const credits = useMemo(() => creditByInvoice(r.rows), [r.rows])
  return { rows: r.rows, credits, reload: r.reload, loading: r.loading }
}
