import type { ReactNode } from 'react'

interface Props {
  label: string
  value: number | string
  icon: ReactNode
  /** kept so existing callers compile; the new look uses one calm style for every tile */
  tint?: string
  color?: string
}

/** Compact KPI tile for per-module dashboard rows (no delta: modules show live totals, not trend). One style: card, thin border, accent icon. */
export function StatKpi({ label, value, icon }: Props) {
  return (
    <div className="rounded-card border border-line bg-card px-4 py-3.5 shadow-sh">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-mut">{label}</p>
        <span className="text-acc">{icon}</span>
      </div>
      <p className="mt-1.5 text-[22px] font-bold tabular-nums tracking-[-0.01em] text-ink">{value}</p>
    </div>
  )
}
