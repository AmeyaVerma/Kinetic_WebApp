import { useAccess } from '../../lib/access'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'

/**
 * Who the T2 screens treat the person as, and whether money may be read for them. One rule for every T2 page (W2):
 * - admin: a real Admin who is not previewing someone else (a "view as" or "preview person" shows exactly what that person gets).
 * - money: Admin, or Accounts (the old finance role, or the "Money cards on Home" tick, the same rule as database file 0614).
 * Everything that reads profit, sell, buy, rebate, exposure, SOA or receivables is sent only when `money` (or `admin`) is true.
 */
export function useOpsRole(): { role: string; admin: boolean; money: boolean } {
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const preview = useAuthStore((s) => s.previewAs)
  const access = useAccess()
  const real = String(user?.role ?? '')
  const role = String(preview?.role ?? viewAs ?? real)
  const admin = real === 'admin' && role === 'admin' && !preview
  const money = admin || role === 'finance' || access.can('home.cards.money')
  return { role, admin, money }
}
