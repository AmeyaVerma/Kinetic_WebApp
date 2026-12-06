import type { ReactNode } from 'react'

/** Page title (22/700), a quiet subtitle, and the actions on the right. Give at most one primary button in `actions`. */
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-[22px] flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[22px] font-bold tracking-[-0.01em] text-ink">{title}</h1>
        {subtitle && <p className="mt-[3px] text-[13.5px] text-mut">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}
