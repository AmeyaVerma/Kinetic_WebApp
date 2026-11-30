import { supabase } from './supabaseClient'

/**
 * Every Excel, CSV and PDF export is written to the export log (who, what, when, device; Admin can read it in Users & Roles). The log row is made by the
 * database from the signed-in person, so it cannot be forged. Logging never blocks the download.
 */
export function logExport(kind: 'csv' | 'xlsx' | 'pdf', what: string, rows?: number) {
  void Promise.resolve(supabase.rpc('log_export', { p_kind: kind, p_what: what, p_rows: rows ?? null })).then(() => undefined, () => undefined)
}

const MONEY_WORDS = /profit|margin|gp|np/i
/**
 * Margin and profit are for people with the Reports tab (Admin always). The DATABASE decides: has_tab('reports') is answered from the tab grants on the server, and
 * the vendor buy amounts a margin is worked out from are not returned at all to anyone without it (migration 0179). This check only keeps the file honest.
 * Returns the refusal text, or null if the export may go ahead.
 */
export async function exportRefusal(headers: string[]): Promise<string | null> {
  if (!headers.some((h) => MONEY_WORDS.test(h))) return null
  const { data, error } = await supabase.rpc('has_tab', { p_tab: 'reports' })
  if (error) return 'Margin and profit cannot be exported right now (the check could not run).'
  return data === true ? null : 'You do not have the Reports tab, so margin and profit cannot be exported.'
}
