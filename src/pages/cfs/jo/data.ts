import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { useCfsTenant } from '../../../lib/cfs/core'
import type { StepRow } from '../../../lib/cfs/lifecycle'

/** A table added by SQL 2240 that is not on the database yet reads as "not ready", so the screen says so instead of breaking. */
export const missingTable = (e: { code?: string; message?: string } | null) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|schema cache/i.test(e.message ?? ''))
export const missingColumn = (e: { code?: string; message?: string } | null) => !!e && (e.code === '42703' || e.code === 'PGRST204' || /column .* does not exist|Could not find the/i.test(e.message ?? ''))

export interface JoInvoice { id: string; invoice_no: string; invoice_date: string; status: string; subtotal: number; total: number; paid_amount: number; paid_on: string | null; customer_name: string; partner_code: string }
export interface JoBill { id: string; bill_no: string; bill_date: string; vendor_name: string; subtotal: number; total: number; paid_amount: number }
export interface JoNoc { id: string; noc_no: string; noc_at: string; lot_id: string | null }
export interface Leg { id?: string; leg: number; kind: 'mother' | 'feeder'; vessel: string | null; voyage: string | null; vessel_id: string | null; voyage_id: string | null; from_port: string | null; to_port: string | null; etd: string | null; eta: string | null }
export interface Receipt { id: string; invoice_id: string; received_on: string; mode: string; reference: string | null; amount: number; tds_amount: number; advice_path: string | null; note: string | null; voided_at: string | null; void_reason: string | null; created_by_name: string | null; created_at: string }

/** Everything around one job order that is not on the job order row: invoices, bills, NOCs, lifecycle rows, transhipment legs, receipts. */
export function useJoExtras(joId: string | undefined) {
  const tenant = useCfsTenant()
  const [n, setN] = useState(0)
  const reload = useCallback(() => setN((x) => x + 1), [])
  const [s, setS] = useState({ invoices: [] as JoInvoice[], bills: [] as JoBill[], nocs: [] as JoNoc[], steps: [] as StepRow[], stepsReady: false, legs: [] as Leg[], legsReady: false, receipts: [] as Receipt[], receiptsReady: false, loaded: false })
  useEffect(() => {
    if (!joId || !tenant) return
    let live = true
    void (async () => {
      const [inv, bl, nc, st, lg] = await Promise.all([
        supabase.from('cfs_invoices').select('id, invoice_no, invoice_date, status, subtotal, total, paid_amount, paid_on, customer_name, partner_code').eq('tenant_id', tenant).eq('job_order_id', joId).order('invoice_date'),
        supabase.from('cfs_bills').select('id, bill_no, bill_date, vendor_name, subtotal, total, paid_amount').eq('tenant_id', tenant).eq('job_order_id', joId).order('bill_date'),
        supabase.from('cfs_noc').select('id, noc_no, noc_at, lot_id').eq('tenant_id', tenant).eq('job_order_id', joId).order('noc_at'),
        supabase.from('cfs_jo_steps').select('step, planned_date, done, done_at, done_by_name, untick_reason, note').eq('tenant_id', tenant).eq('job_order_id', joId),
        supabase.from('cfs_jo_legs').select('*').eq('tenant_id', tenant).eq('job_order_id', joId).order('leg'),
      ])
      const invoices = (inv.data as JoInvoice[] | null) ?? []
      const ids = invoices.map((i) => i.id)
      const rc = ids.length ? await supabase.from('cfs_receipts').select('*').eq('tenant_id', tenant).in('invoice_id', ids).order('received_on') : await supabase.from('cfs_receipts').select('id').eq('tenant_id', tenant).limit(1)
      if (!live) return
      setS({
        invoices, bills: (bl.data as JoBill[] | null) ?? [], nocs: (nc.data as JoNoc[] | null) ?? [],
        steps: (st.data as StepRow[] | null) ?? [], stepsReady: !missingTable(st.error),
        legs: (lg.data as Leg[] | null) ?? [], legsReady: !missingTable(lg.error),
        receipts: ids.length ? ((rc.data as Receipt[] | null) ?? []) : [], receiptsReady: !missingTable(rc.error), loaded: true,
      })
    })()
    return () => { live = false }
  }, [joId, tenant, n])
  return { ...s, reload }
}
