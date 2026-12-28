import { useLayoutEffect, useRef } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { MD_REPORTS, mdReportOf } from '../../lib/simplePages'
import { slideTo, useMoreHint } from '../../lib/slideRow'

/**
 * The MD view's reports (mockup 1, 25 Dec 2026): Customer summary, Reports and Finance moved inside Company report, so the menu fits every
 * screen. This row stands on Company report and on those pages, so each is one press away and there is always a way back.
 */
export function MdReportsRow() {
  const { pathname } = useLocation()
  const on = mdReportOf(pathname)
  const row = useRef<HTMLElement>(null)
  useMoreHint(row, on ?? '')
  useLayoutEffect(() => slideTo(row.current, '[aria-current="page"]'), [on])
  if (!on) return null
  return (
    <nav ref={row} aria-label="Reports" data-testid="md-reports" className="md-slide mb-4 flex gap-2 overflow-x-auto">
      {MD_REPORTS.map((r) => (
        <NavLink key={r.path} to={r.path} aria-current={on === r.path ? 'page' : undefined}
          className={`flex min-h-10 shrink-0 items-center rounded-full border px-4 text-[13px] font-semibold no-underline ${on === r.path ? 'border-accent bg-accent text-accent-ink' : 'border-border bg-surface text-text hover:bg-accent-tint'}`}>{r.label}</NavLink>
      ))}
    </nav>
  )
}
