import { supabase } from '../../../lib/supabaseClient'

/** Card review (20 Dec): Zoho bank lines still to match. Admin reads the account totals; staff with the bank box (1980) count
 *  uncategorized lines of the last 90 days, with no balance. Zoho data, so it stays on Finance (Ameya, 20 Dec). */
export async function bankToMatch(full: boolean): Promise<{ lines: number; accounts: number } | null> {
  if (full) {
    const { data, error } = await supabase.from('zoho_bank_accounts').select('uncategorized, is_active')
    if (error) return null
    const act = ((data as { uncategorized: number | null; is_active: boolean | null }[] | null) ?? []).filter((x) => x.is_active !== false)
    return { lines: act.reduce((n, x) => n + Number(x.uncategorized ?? 0), 0), accounts: act.filter((x) => Number(x.uncategorized ?? 0) > 0).length }
  }
  const to = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
  const from = new Date(Date.parse(to + 'T00:00:00Z') - 90 * 86_400_000).toISOString().slice(0, 10)
  const { data, error } = await supabase.rpc('zoho_bank_lines_staff', { p_from: from, p_to: to })
  if (error) return null
  const un = ((data as { status: string; account_id: string }[] | null) ?? []).filter((x) => x.status === 'uncategorized')
  return { lines: un.length, accounts: new Set(un.map((x) => x.account_id)).size }
}
