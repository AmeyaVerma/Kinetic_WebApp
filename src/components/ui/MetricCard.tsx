import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight } from 'lucide-react'
import { KlCount } from '../kinetic/KlCount' // Kinetic UI v2: figures count up (22 Dec)

/**
 * The one card for a count or an amount (card review, Ameya 20 Dec: one calm card style across RKS, and every card opens
 * the list behind it). A coloured dot beside the caption, the figure, one line under it, and an arrow that moves on hover.
 * `to` makes it a link, `onOpen` a button; with neither it is a plain card. `loading` keeps the size with a grey bar.
 */
export type MetricTone = 'danger' | 'warning' | 'success' | 'accent'

const TONE_COLOR: Record<MetricTone, string> = {
  danger: 'var(--danger)', warning: 'var(--warning)', success: 'var(--success)', accent: 'var(--accent)',
}

export function MetricCard({ label, value, sub, tone, color, loading, to, onOpen, active, tag, title, children, testId, size = 'md' }: {
  label: ReactNode
  value?: ReactNode
  sub?: ReactNode
  /** colours the figure (and the dot, unless `color` is given) */
  tone?: MetricTone
  /** the dot's colour; defaults to the tone's colour, else the accent */
  color?: string
  loading?: boolean
  to?: string
  onOpen?: () => void
  /** a pressed filter card */
  active?: boolean
  /** e.g. <AdminOnlyTag /> */
  tag?: ReactNode
  title?: string
  /** replaces the figure and the line under it (used by cards with their own body) */
  children?: ReactNode
  testId?: string
  size?: 'sm' | 'md'
}) {
  const open = !!(to || onOpen)
  const dot = color ?? (tone ? TONE_COLOR[tone] : 'var(--accent)')
  const figCls = tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : tone === 'success' ? 'text-success' : tone === 'accent' ? 'text-accent' : 'text-text'
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-2 text-[12px] font-medium text-text-2">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: dot }} aria-hidden="true" />
          <span className="truncate max-md:whitespace-normal">{label}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {tag}
          {open && <ArrowUpRight size={15} aria-hidden="true" className="text-text-muted transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-accent" />}
        </span>
      </div>
      {children ?? (
        <>
          <div className={`mt-2.5 ${size === 'sm' ? 'text-[20px] leading-7' : 'text-[21px] leading-7 sm:text-[26px] sm:leading-8'} min-h-[28px] break-words font-semibold tracking-tight tabular-nums ${figCls}`}>
            {/* motion 19 (RKS): the figure fades in once when it arrives */}
            {loading ? <span className="shimmer mt-1 block h-6 w-20 rounded-chip" aria-hidden="true" /> : <span key="value" className="m-fade">{typeof value === 'number' && typeof document !== 'undefined' && document.documentElement.dataset.tenant === 'kinetic' ? <KlCount to={value} /> : value}</span>}
          </div>
          {sub !== undefined && <div className="mt-1 min-h-[16px] text-[12px] leading-4 text-text-muted">{loading ? '' : sub}</div>}
        </>
      )}
    </>
  )
  const cls = `metric-card group relative block w-full overflow-hidden rounded-[14px] border bg-surface px-4 pb-3.5 pt-3.5 text-left ${active ? 'border-accent ring-2 ring-[color-mix(in_srgb,var(--accent)_25%,transparent)]' : 'border-border'}`
  const hover = 'transition hover:-translate-y-0.5 hover:border-accent hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent'
  if (to) return <Link to={to} className={`${cls} ${hover}`} aria-busy={loading} title={title} data-testid={testId}>{body}</Link>
  if (onOpen) return <button type="button" onClick={onOpen} aria-pressed={active} aria-busy={loading} title={title} className={`${cls} ${hover}`} data-testid={testId}>{body}</button>
  return <div className={cls} aria-busy={loading} title={title} data-testid={testId}>{body}</div>
}
