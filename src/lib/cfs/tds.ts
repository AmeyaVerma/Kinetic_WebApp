import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { readTdsFile, type TdsAnswer } from '../tdsLetter'
import type { TdsFormatData } from '../tdsFormat'
import { daysBetween, todayIso } from './core'

/** The TDS declaration for a CFS (SQL 3920): not needed for the payment or that invoice's own tax invoice; 3 days after the tax invoice it is late, and the customer's next job order waits for it. */
export interface TdsPendingRow { id: string; no: string; customer: string; partner_code: string | null; jo_no: string | null; tds: number; /** null: still a proforma, so the 3 days have not begun */ due: string | null }
export interface TdsLate { id: string; no: string; jo_no: string | null; customer: string; made_on: string }

/** Below 0: days left. Null while it is a proforma. */
export const tdsDaysLate = (r: { due: string | null }) => (r.due ? daysBetween(r.due, todayIso()) : null)

function useList<T>(fn: string, args: Record<string, unknown> | undefined, on: boolean, again: unknown) {
  const [rows, setRows] = useState<T[] | null>(null); const [n, setN] = useState(0); const key = JSON.stringify(args ?? {})
  useEffect(() => {
    if (!on) { setRows([]); return }
    let live = true
    void Promise.resolve(supabase.rpc(fn, JSON.parse(key) as Record<string, unknown>)).then(({ data }) => { if (live) setRows((data as T[] | null) ?? []) }, () => { if (live) setRows([]) })
    return () => { live = false }
  }, [fn, key, on, again, n])
  return { rows: rows ?? [], loading: rows === null, reload: useCallback(() => setN((x) => x + 1), []) }
}
export const useTdsPending = (again: unknown = 0) => useList<TdsPendingRow>('cfs_tds_pending', undefined, true, again)
export const useTdsHold = (invoice: string | undefined, on: boolean, again: unknown = 0) => useList<TdsLate>('cfs_tds_hold', { p_invoice: invoice ?? null }, on && !!invoice, again)

/** Reads the file here and asks the database if it is our declaration for this invoice. The yes is only for `path`. */
export async function checkFxTds(file: File, path: string, invoice: string, opts: { say?: (m: string) => void; reason?: string } = {}): Promise<TdsAnswer> {
  const { text, how, page } = await readTdsFile(file, opts.say, /^(TO)?FEDREXTERM/)
  const { data, error } = await supabase.rpc('cfs_tds_check', { p_invoice: invoice, p_path: path, p_text: text, p_how: how, p_name: file.name, p_page: page, p_admin_reason: opts.reason ?? null })
  if (error) throw new Error(error.message)
  return data as TdsAnswer
}
export async function loadFxTdsFormat(invoice: string): Promise<TdsFormatData | null> {
  const { data, error } = await supabase.rpc('cfs_tds_format', { p_invoice: invoice })
  return error ? null : (data as TdsFormatData | null)
}
