import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

/** A count or amount card: caption on top, big value, an optional line under it. Shows a grey placeholder while `loading`,
 *  so the card keeps its size and nothing jumps when the number arrives (spec section 3, Loading). */
export function StatCard({ label, value, hint, tone, loading, to, tag, icon }: {
  label: string
  value: ReactNode
  hint?: ReactNode
  /** colours the value: danger, warning, success or accent */
  tone?: 'danger' | 'warning' | 'success' | 'accent'
  loading?: boolean
  /** makes the card a link */
  to?: string
  /** e.g. <AdminOnlyTag /> */
  tag?: ReactNode
  icon?: ReactNode
}) {
  const toneCls = tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : tone === 'success' ? 'text-success' : tone === 'accent' ? 'text-accent' : 'text-text'
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-fs-caption font-medium uppercase tracking-[0.04em] text-text-muted">{label}</span>
        {tag ?? (icon && <span className="text-text-muted">{icon}</span>)}
      </div>
      <div className={`mt-2 h-7 font-sans text-[24px] font-semibold leading-7 tabular-nums ${toneCls}`}>
        {loading ? <span className="shimmer block h-6 w-16 rounded-chip" aria-hidden="true" /> : value}
      </div>
      {hint !== undefined && <div className="mt-1.5 min-h-[16px] text-fs-caption text-text-muted">{loading ? '' : hint}</div>}
    </>
  )
  const cls = 'block rounded-card border border-border bg-surface px-4 py-3.5'
  if (to) return <Link to={to} className={`${cls} hover:border-accent`} aria-busy={loading}>{body}</Link>
  return <div className={cls} aria-busy={loading}>{body}</div>
}
