import type { MouseEvent, ReactNode } from 'react'

/**
 * The cell that opens its table row (keyboard faults 6 and 7): a real link when the row leads to a page, else a button. It looks like the
 * plain cell. The row keeps its own press: a plain press goes on to it, so nothing opens twice; with Ctrl, Cmd, Shift or the middle button
 * the browser opens the link in a new tab.
 */
export function RowOpen({ href, label, expanded, children }: { href?: string; label?: string; expanded?: boolean; children: ReactNode }) {
  if (!href) return <button type="button" className="text-left" style={{ font: 'inherit', color: 'inherit', letterSpacing: 'inherit' }} aria-label={label} aria-expanded={expanded}>{children}</button>
  const press = (e: MouseEvent) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) e.stopPropagation(); else e.preventDefault() }
  return <a href={href} aria-label={label} draggable={false} className="text-inherit no-underline" onClick={press}>{children}</a>
}
