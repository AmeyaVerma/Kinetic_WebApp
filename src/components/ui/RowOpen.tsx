import type { MouseEvent, ReactNode } from 'react'
import { newKeys } from '../../lib/tabArrows'

/**
 * The cell that opens its table row, for the keyboard (faults 6 and 7, A14): a real link when the row leads to a page (href), else a button.
 * It looks like the plain words it stands around. With onOpen it opens the row itself; without it the row keeps its own press and a plain press
 * goes on to it, so nothing opens twice. With Ctrl, Cmd, Shift or the middle button the browser opens the link in a new tab.
 * Fedrex keeps the plain words. Do not put rowKeys on the same row: one stop for the Tab key is enough.
 */
export function RowOpen({ onOpen, href, label, expanded, children }: { onOpen?: () => void; href?: string; label?: string; expanded?: boolean; children: ReactNode }) {
  if (!newKeys()) return <>{children}</>
  if (!href) return <button type="button" aria-label={label} aria-expanded={expanded} onClick={onOpen ? (e) => { e.stopPropagation(); onOpen() } : undefined} className="max-w-full cursor-pointer text-left [color:inherit] [font:inherit] [letter-spacing:inherit]">{children}</button>
  const press = (e: MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) { e.stopPropagation(); return }
    e.preventDefault()
    if (onOpen) { e.stopPropagation(); onOpen() }
  }
  return <a href={href} aria-label={label} draggable={false} className="text-inherit no-underline" onClick={press}>{children}</a>
}
