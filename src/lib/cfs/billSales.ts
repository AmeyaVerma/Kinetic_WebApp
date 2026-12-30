import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'

/** Purchase bills and the sales invoices they belong to (SQL 3917), the RKS way for a CFS. The database links them when it is plain; the rest is picked by a person. */
export interface BillLink {
  bill_id: string; bill_no: string; bill_date: string; vendor: string | null; subtotal: number; total: number; status: 'entered' | 'approved' | 'rejected'; paid_amount: number; net_payable: number | null; tds_amount: number | null; due_date: string | null
  invoice_id: string; invoice_no: string; invoice_status: 'draft' | 'issued' | 'cancelled'; customer: string | null; invoice_total: number; auto: boolean; by: string | null; at: string
  /** on how many sales invoices this bill is */ shared: number
  files: { name: string; path: string; kind: string }[]; lines: { code: string | null; name: string; box: string | null; qty: number; rate: number; amount: number }[]
}
export interface LinkChoice { id: string; no: string; date: string; who: string | null; total: number; same_job: boolean }
export interface LinkGaps { no_sale: { id: string; jo: string; cfs: string | null }[]; no_bill: { id: string; jo: string; cfs: string | null }[] }

/** `off`: this person may not see purchase bills, so nothing is asked for. A new `again` reads them afresh. */
export function useBillLinks(of: { invoice?: string; bill?: string; all?: boolean }, off = false, again: unknown = 0) {
  const [rows, setRows] = useState<BillLink[] | null>(null); const [error, setError] = useState<string | null>(null); const [n, setN] = useState(0)
  const { invoice, bill, all } = of
  useEffect(() => {
    if (off || (!invoice && !bill && !all)) { setRows([]); return }
    let live = true
    void Promise.resolve(supabase.rpc('cfs_bill_links', { p_invoice: invoice ?? null, p_bill: bill ?? null })).then(({ data, error: e }) => { if (!live) return; setError(e ? 'The linked purchase bills could not be read.' : null); setRows((data as BillLink[] | null) ?? []) }, () => { if (live) { setError('The linked purchase bills could not be read.'); setRows([]) } })
    return () => { live = false }
  }, [invoice, bill, all, off, again, n])
  return { rows: rows ?? [], loading: rows === null, error, reload: useCallback(() => setN((x) => x + 1), []) }
}
export function useLinkGaps(off = false, again: unknown = 0): LinkGaps {
  const [g, setG] = useState<LinkGaps>({ no_sale: [], no_bill: [] })
  useEffect(() => {
    if (off) return
    let live = true
    void Promise.resolve(supabase.rpc('cfs_link_gaps')).then(({ data }) => { if (live && data) setG(data as LinkGaps) }, () => undefined)
    return () => { live = false }
  }, [off, again])
  return g
}
export const linkChoices = async (of: { invoice?: string; bill?: string }) => {
  const { data, error } = await supabase.rpc('cfs_bill_link_choices', { p_invoice: of.invoice ?? null, p_bill: of.bill ?? null })
  return { rows: (data as LinkChoice[] | null) ?? [], error: error?.message ?? null }
}
export const setBillLink = async (bill: string, invoice: string, on: boolean) => {
  const { data, error } = await supabase.rpc('cfs_bill_link_set', { p_bill: bill, p_invoice: invoice, p_on: on })
  return { said: (data as string | null) ?? '', error: error?.message ?? null }
}
