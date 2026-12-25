import { supabase } from './supabaseClient'
import { uploadProblem } from './uploadRules'
import { useAuthStore } from '../store/useAuthStore'
import type { OfficeMonth } from './officeExpenses'

/** Reads and writes of Office expenses (SQL 3580). Every answer is null when it went through, else what went wrong in words. */
const BUCKET = 'office-bills'
export async function readOffice(ym: string): Promise<OfficeMonth> {
  const { data, error } = await supabase.rpc('office_expenses', { p_month: `${ym}-01` })
  if (error) throw new Error(error.message)
  return data as OfficeMonth
}
export type Saved = { id?: string; warn?: string; error?: string }
const save = async (fn: string, p: Record<string, unknown>): Promise<Saved> => {
  const { data, error } = await supabase.rpc(fn, { p })
  if (error) return { error: error.message }
  const d = data as { id?: string; warn?: string; text?: string }
  return d.warn ? { warn: d.text ?? 'This is already in the list. Save it too?' } : { id: d.id }
}
export const saveBill = (p: Record<string, unknown>) => save('office_bill_save', p)
export const saveRenewal = (p: Record<string, unknown>) => save('office_renewal_save', p)
const run = async (fn: string, args: Record<string, unknown>): Promise<string | null> => { const { error } = await supabase.rpc(fn, args); return error ? error.message : null }
export const removeOffice = (kind: 'bill' | 'renewal' | 'skip' | 'stop', id: string, reason: string, ym: string) => run('office_remove', { p_kind: kind, p_id: id, p_reason: reason, p_month: `${ym}-01` })
export const bringBack = (kind: string, id: string) => run('office_bring_back', { p_kind: kind, p_id: id })
export const depositTds = (month: string, on: string | null, ref: string) => run('office_tds_deposited', { p_month: month, p_on: on, p_ref: ref || null })
export interface OfficeEvent { at: string; by: string | null; action: string; changes: { f: string; was: string | null; now: string | null }[] }
export async function officeHistory(id: string): Promise<OfficeEvent[] | null> {
  const { data, error } = await supabase.rpc('office_history', { p_id: id })
  return error ? null : (data as OfficeEvent[])
}
/** Puts the file in the company's own private folder, then on the record. */
export async function uploadBill(kind: 'bill' | 'renewal', id: string, file: File): Promise<string | null> {
  const bad = uploadProblem(file)
  if (bad) return bad
  const tenant = useAuthStore.getState().activeCompanyId
  if (!tenant) return 'Open a company first.'
  const path = `${tenant}/${new Date().getFullYear()}/${crypto.randomUUID()}-${file.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80)}`
  const up = await supabase.storage.from(BUCKET).upload(path, file, { upsert: false })
  if (up.error) return up.error.message
  return run('office_file_set', { p_kind: kind, p_id: id, p_path: path, p_name: file.name })
}
export const billUrl = async (path: string): Promise<string | null> => (await supabase.storage.from(BUCKET).createSignedUrl(path, 120)).data?.signedUrl ?? null
