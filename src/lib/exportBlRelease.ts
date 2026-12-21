import { supabase } from './supabaseClient'

/**
 * Export BL: awaiting customer release (Siddharth, 21 Dec, SQL 2432): "for export shipments ... add a new lifecycle step called customer
 * has released the BL. And then for those who haven't released, make a card". Open RKS sea exports whose lifecycle step
 * "Customer has released the BL" (exp_cust_bl_released) is not ticked, read by rks_export_bl_release(). A row drops once it is ticked.
 */
export interface ExportBlReleaseRow {
  ff_id: string
  ref: string
  customer: string
  hbl_no: string | null
  mbl_no: string | null
  bl_choice: 'Original' | 'Telex' | 'SWB' | null
  etd: string | null
  sailed_on: string | null
  bl_released_on: string | null
  days_since_sailing: number | null
  status: string
}

export async function loadExportBlRelease(): Promise<{ rows: ExportBlReleaseRow[]; error: string | null }> {
  const { data, error } = await supabase.rpc('rks_export_bl_release')
  if (error) return { rows: [], error: error.message }
  return { rows: (data as ExportBlReleaseRow[] | null) ?? [], error: null }
}

/** The card's figures: every row, and how many have sailed. */
export const exportBlReleaseCounts = (rows: ExportBlReleaseRow[]) => ({ n: rows.length, sailed: rows.filter((r) => !!r.sailed_on).length })

export function exportBlReleaseNote(c: { n: number; sailed: number }): string {
  if (!c.n) return 'Every open export has the customer release'
  const notYet = c.n - c.sailed
  return [c.sailed ? `${c.sailed} sailed` : '', notYet ? `${notYet} not sailed yet` : ''].filter(Boolean).join(' · ')
}
