import { hasAmountColumn, hasMoneyColumn, isMoneyColumn, isMoneyHeader } from './exportRules'
import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'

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

const isPortalLogin = () => ['customer', 'agent'].includes(useAuthStore.getState().profile?.role ?? '')

/**
 * W4b: instead of refusing the whole file, leave out the money columns for a person who may not export them (margin and profit need the
 * gross-profit export tick, amounts need the accounts export tick; Admin has both). Returns the column positions to drop. If a check cannot
 * run, the money columns are dropped (safe side). The rows themselves come from tables and views the database already cuts for staff.
 */
export async function exportMoneyDrop(headers: string[]): Promise<Set<number>> {
  const drop = new Set<number>()
  // a customer or agent takes along his own amounts, the ones his page shows: the staff ticks are not for him, and the database gives him nothing else
  if (isPortalLogin()) return drop
  const margin = headers.some((h) => isMoneyHeader(h)); const amount = headers.some((h) => isMoneyColumn(h))
  if (!margin && !amount) return drop
  const gate = async (key: string) => { const { data, error } = await supabase.rpc('acc_gate', { p_key: key, p_legacy: false }); return !error && data === true }
  const [gp, acc] = await Promise.all([margin ? gate('rep.gp.export.use') : Promise.resolve(true), amount ? gate('acc.export.use') : Promise.resolve(true)])
  headers.forEach((h, i) => { if ((isMoneyHeader(h) && !gp) || (isMoneyColumn(h) && !isMoneyHeader(h) && !acc)) drop.add(i) })
  return drop
}
