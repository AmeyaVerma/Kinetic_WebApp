import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { effectiveAccess } from './rbac'

/**
 * Every Excel, CSV and PDF export is written to the export log (who, what, when, device; Admin can read it in Users & Roles). The log row is made by the
 * database from the signed-in person, so it cannot be forged. Logging never blocks the download.
 */
export function logExport(kind: 'csv' | 'xlsx' | 'pdf', what: string, rows?: number) {
  void Promise.resolve(supabase.rpc('log_export', { p_kind: kind, p_what: what, p_rows: rows ?? null })).then(() => undefined, () => undefined)
}

const MONEY_WORDS = /profit|margin|\bgp\b|\bnp\b/i
/** Staff without Reports access may not export margin or profit (D6.5). Admins and anyone with Reports access may. Returns the refusal text, or null if allowed. */
export function exportRefusal(headers: string[]): string | null {
  if (!headers.some((h) => MONEY_WORDS.test(h))) return null
  const s = useAuthStore.getState()
  const role = s.viewAsRole ?? s.profile?.role
  if (!role) return null
  if (role === 'admin') return null
  return effectiveAccess(role, s.viewAsRole ? undefined : s.profile?.overrides, 'reports') === 'none'
    ? 'You do not have Reports access, so margin and profit cannot be exported.'
    : null
}
