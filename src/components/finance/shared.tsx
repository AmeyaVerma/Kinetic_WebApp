import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'

/**
 * T5 shared bits for the finance and network screens (redesign, 11 Dec).
 * Money rule: until the database staff views exist, money blocks render only for Admin (or a person whose ticks say so).
 * The server still decides what it sends; this only decides what to draw.
 */
export function useIsAdmin(): boolean {
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const preview = useAuthStore((s) => s.previewAs)
  return !preview && (viewAs ?? user?.role) === 'admin'
}

/** Admin, or a person holding any of these ticks. */
export function useAdminOr(...keys: string[]): boolean {
  const admin = useIsAdmin()
  const access = useAccess()
  return admin || keys.some((k) => access.can(k))
}

export { LockPage } from '../ui/LockPage'
export { AdminOnlyTag as AdminTag } from '../ui/AdminOnlyTag'

/** The minus stands before the sign (-₹5,000), as on the other lists; an amount that rounds to nothing has none. */
const signed = (v: number, sym: string, n: string) => (v < 0 && /[1-9]/.test(n) ? '-' : '') + sym + n
/** INR with Indian grouping: ₹2,84,500 */
export function inr(n: number | null | undefined, decimals = 0): string {
  const v = Number.isFinite(Number(n)) ? Number(n) : 0
  return signed(v, '₹', Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }))
}
/** USD: $5,625 */
export function usd(n: number | null | undefined, decimals = 0): string {
  const v = Number.isFinite(Number(n)) ? Number(n) : 0
  return signed(v, '$', Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }))
}
const SYM: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£', AED: 'AED ', SGD: 'S$' }
export function amountIn(currency: string, n: number | null | undefined, decimals = 2): string {
  const v = Number.isFinite(Number(n)) ? Number(n) : 0
  const loc = currency === 'INR' ? 'en-IN' : 'en-US'
  return signed(v, SYM[currency] ?? currency + ' ', Math.abs(v).toLocaleString(loc, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }))
}

/** Today in India as YYYY-MM-DD. */
export const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
export const isWeekend = (ymd: string) => { const d = new Date(ymd + 'T00:00:00Z').getUTCDay(); return d === 0 || d === 6 }

export const inputCls = 'rounded-input border border-border bg-surface px-3 py-2 text-[13px] text-text focus:border-acc focus:outline-none focus:ring-1 focus:ring-acc'
export const thCls = 'px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-text-muted'
