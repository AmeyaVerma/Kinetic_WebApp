import type { ReactNode } from 'react'

/** Page title (20 / 600), a quiet subtitle, optional tag next to the title (e.g. <AdminOnlyTag />), and the actions on the right.
 *  Give at most one primary button in `actions`. */
export function PageHeader({ title, subtitle, actions, tag }: { title: string; subtitle?: ReactNode; actions?: ReactNode; tag?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-sans text-fs-title font-semibold tracking-[-0.01em] text-text">{title}</h1>
          {tag}
        </div>
        {subtitle && <p className="mt-1 text-fs-body text-text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}
