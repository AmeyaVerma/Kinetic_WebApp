import type { ReactNode } from 'react'
import { useCompanyKind } from '../../lib/company'
import { MetricCard } from './MetricCard'

interface Props {
  label: string
  value: number | string
  icon: ReactNode
  /** kept so existing callers compile; the new look uses one calm style for every tile */
  tint?: string
  color?: string
  /** Extra class for the figure, e.g. profitTone(n) for a profit figure (green above 0, red at 0 or below). */
  valueClassName?: string
}

/** Compact KPI tile for per-module dashboard rows (no delta: modules show live totals, not trend). One style: card, thin border, accent icon. */
export function StatKpi({ label, value, icon, valueClassName }: Props) {
  // mobile pass (20 Dec): on RKS every tile is the one card style from the card review; Kinetic keeps this tile
  const rks = useCompanyKind() === 'rks'
  if (rks) return <MetricCard label={label} value={<span className={valueClassName}>{value}</span>} tag={<span className="text-text-muted">{icon}</span>} />
  return (
    <div className="rounded-card border border-line bg-card px-4 py-3.5 shadow-sh">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-mut">{label}</p>
        <span className="text-acc">{icon}</span>
      </div>
      <p className={`mt-1.5 text-[22px] font-bold tabular-nums tracking-[-0.01em] ${valueClassName || 'text-ink'}`}>{value}</p>
    </div>
  )
}
