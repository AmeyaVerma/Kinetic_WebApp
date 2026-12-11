import type { ReactNode } from 'react'
import { Lock } from 'lucide-react'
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

/** The simple lock page for Admin-only screens: not a broken screen, not a redirect. */
export function LockPage({ title, what }: { title: string; what: string }) {
  return (
    <div className="mx-auto mt-16 max-w-md rounded-card border border-line bg-surface p-8 text-center">
      <Lock size={28} className="mx-auto text-muted" />
      <h1 className="mt-3 text-[20px] font-semibold text-ink">{title}</h1>
      <p className="mt-2 text-[13px] text-mut">{what}</p>
      <p className="mt-1 text-[12px] text-faint">Ask an Admin if you need this.</p>
    </div>
  )
}

/** Small "Admin only" tag beside a money block. */
export function AdminTag({ children = 'Admin only' }: { children?: ReactNode }) {
  return <span className="rounded border border-line bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-mut">{children}</span>
}

/** INR with Indian grouping: ₹2,84,500 */
export function inr(n: number | null | undefined, decimals = 0): string {
  const v = Number.isFinite(Number(n)) ? Number(n) : 0
  return '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
}
/** USD: $5,625 */
export function usd(n: number | null | undefined, decimals = 0): string {
  const v = Number.isFinite(Number(n)) ? Number(n) : 0
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
}
const SYM: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£', AED: 'AED ', SGD: 'S$' }
export function amountIn(currency: string, n: number | null | undefined, decimals = 2): string {
  const v = Number.isFinite(Number(n)) ? Number(n) : 0
  const loc = currency === 'INR' ? 'en-IN' : 'en-US'
  return (SYM[currency] ?? currency + ' ') + v.toLocaleString(loc, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
}

/** Today in India as YYYY-MM-DD. */
export const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
export const isWeekend = (ymd: string) => { const d = new Date(ymd + 'T00:00:00Z').getUTCDay(); return d === 0 || d === 6 }

export const inputCls = 'rounded-input border border-line bg-surface px-3 py-2 text-[13px] text-ink focus:border-acc focus:outline-none focus:ring-1 focus:ring-acc'
export const thCls = 'px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-mut'
