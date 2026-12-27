import type { ReactNode } from 'react'
import { useInTab } from './inTab'
import { InHero } from './heroSlot'
import { SaveView } from '../list/SaveView'
import { setPageActions } from '../../lib/pageActions'

/** Page title (20 / 600), a quiet subtitle, optional tag next to the title (e.g. <AdminOnlyTag />), and the actions on the right.
 *  Give at most one primary button in `actions`. */
export function PageHeader({ title, subtitle, actions, tag }: { title: string; subtitle?: ReactNode; actions?: ReactNode; tag?: ReactNode }) {
  // Inside a tab of a merged page the page title is already shown above the tabs, so only the description and buttons stay
  const inTab = useInTab()
  if (inTab) {
    if (!subtitle && !actions) return null
    return (
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">{subtitle && <p className="text-fs-body text-text-muted">{subtitle}</p>}</div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    )
  }
  // RKS: the title row goes into the gradient hero (InHero renders it in place everywhere else).
  // Motion 8 (RKS only, via m-rise): the title rises in, its buttons 60 ms later.
  return (
    <InHero>
    <div className="page-header mb-6 flex flex-wrap items-end justify-between gap-3">
      <div className="m-rise min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-sans text-fs-title font-semibold tracking-[-0.01em] text-text">{title}</h1>
          {tag}
        </div>
        {subtitle && <p className="mt-1 text-fs-body text-text-muted">{subtitle}</p>}
      </div>
      <div ref={setPageActions} className="m-rise flex flex-wrap items-center gap-2 empty:hidden" style={{ animationDelay: '60ms' }}><SaveView />{actions}</div>
    </div>
    </InHero>
  )
}
