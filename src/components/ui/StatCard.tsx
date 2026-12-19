import type { ReactNode } from 'react'
import { MetricCard } from './MetricCard'

/** A count or amount card: caption on top, big value, an optional line under it. Shows a grey placeholder while `loading`,
 *  so the card keeps its size and nothing jumps when the number arrives (spec section 3, Loading).
 *  Card review (Ameya 20 Dec): drawn by MetricCard, the one card style; `to` or `onClick` makes the whole card open something. */
export function StatCard({ label, value, hint, tone, loading, to, onClick, tag, icon, active }: {
  label: string
  value: ReactNode
  hint?: ReactNode
  /** colours the value: danger, warning, success or accent */
  tone?: 'danger' | 'warning' | 'success' | 'accent'
  loading?: boolean
  /** makes the card a link */
  to?: string
  /** makes the card a button */
  onClick?: () => void
  /** e.g. <AdminOnlyTag /> */
  tag?: ReactNode
  icon?: ReactNode
  active?: boolean
}) {
  return <MetricCard label={label} value={value} sub={hint} tone={tone} loading={loading} to={to} onOpen={onClick} active={active}
    tag={tag ?? (icon ? <span className="text-text-muted">{icon}</span> : undefined)} />
}
