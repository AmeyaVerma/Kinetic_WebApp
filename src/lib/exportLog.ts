import { hasAmountColumn, hasMoneyColumn } from './exportRules'
import { supabase } from './supabaseClient'

/**
 * Every Excel, CSV and PDF export is written to the export log (who, what, when, device; Admin can read it in Users & Roles). The log row is made by the
 * database from the signed-in person, so it cannot be forged. Logging never blocks the download.
 */
export function logExport(kind: 'csv' | 'xlsx' | 'pdf' | 'docx', what: string, rows?: number) {
  void Promise.resolve(supabase.rpc('log_export', { p_kind: kind, p_what: what, p_rows: rows ?? null })).then(() => undefined, () => undefined)
}

/**
 * Margin and profit are for people holding the gross-profit export tick (Admin always). The DATABASE decides, and
 * the vendor buy amounts a margin is worked out from are not returned at all to anyone without it (migration 0179). This check only keeps the file honest.
 * Returns the refusal text, or null if the export may go ahead.
 */
export async function exportRefusal(headers: string[]): Promise<string | null> {
  const margin = hasMoneyColumn(headers)
  if (!margin && !hasAmountColumn(headers)) return null
  if (margin) {
    // The gross-profit export key decides (tick-based; the old Reports tab no longer exists).
    const { data, error: e2 } = await supabase.rpc('acc_gate', { p_key: 'rep.gp.export.use', p_legacy: false })
    if (e2) return 'Margin and profit cannot be exported right now (the check could not run).'
    if (data !== true) return 'You do not have the Reports tab, so margin and profit cannot be exported.'
  }
  // I8: any list with money columns goes only to people holding the export tick (Admin always).
  const { data: acc, error: accErr } = await supabase.rpc('acc_gate', { p_key: 'acc.export.use', p_legacy: false })
  if (accErr) return 'This list holds money and cannot be exported right now (the check could not run).'
  return acc === true ? null : 'Lists that hold money can be exported only by Admin and Accounts.'
}
