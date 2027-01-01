import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { readAll } from '../../lib/readAll'
import { useAuthStore } from '../../store/useAuthStore'
import { approvalStates, askedOf } from '../../lib/invoiceApprovalStates'
import { proformaState } from '../../lib/proformaState'
import { countProformas, type OpenProformas } from '../../lib/myWork'

interface Row { id: string; type: string; doc_kind: string; made_in_erp: boolean; locked_at: string | null; status: string | null; due_date: string | null; grand_total: number | null; total_inr: number | null }

/** A28 (approved 30 Dec): RKS's proformas never sent for approval, and approved ones not paid, by the words of the Invoicing list. null: not for this login, or not read. */
export function useOpenProformas(on: boolean): OpenProformas | null | undefined {
  const co = useAuthStore((s) => s.activeCompanyId)
  const [n, setN] = useState<OpenProformas | null | undefined>(undefined)
  useEffect(() => {
    if (!on || !co) return
    let live = true
    void (async () => {
      const { data, error } = await readAll<Row>((a, b) => supabase.from('invoices').select('id, type, doc_kind, made_in_erp, locked_at, status, due_date, grand_total, total_inr').eq('tenant_id', co).eq('type', 'AR').eq('doc_kind', 'Proforma').eq('made_in_erp', true).is('locked_at', null).is('deleted_at', null).not('is_test', 'is', true).order('id').range(a, b))
      if (error || !data) return null
      const rows = data.filter((r) => !['Cancelled', 'Void'].includes(r.status ?? ''))
      if (!rows.length) return { unsent: 0, unpaid: 0 }
      const ids = rows.map((r) => r.id), [bal, asked] = await Promise.all([supabase.rpc('invoice_balances', { p_ids: ids }), approvalStates(ids)])
      if (bal.error || !asked.size) return null // a login that may not see the approvals is told nothing
      const left = new Map(((bal.data as { invoice_id: string; balance: number }[] | null) ?? []).map((x) => [x.invoice_id, Number(x.balance)]))
      const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
      return countProformas(rows.map((r) => proformaState(r, left.get(r.id), askedOf(asked, r.id), today)))
    })().catch(() => null).then((r) => { if (live) setN(r) })
    return () => { live = false }
  }, [on, co])
  return on ? n : null
}
