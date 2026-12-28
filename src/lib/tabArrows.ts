import { useEffect, type KeyboardEvent as RowKey } from 'react'

/** The newer keyboard rules (A13, A14): at every company, Fedrex too since fr/006. */
export const newKeys = (): boolean => true

/** A13: in a row of tabs the left and right arrows go to the next tab, Home and End to the first and last. Enter or Space opens it, as before. */
function onKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) || !newKeys()) return
  const tab = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[role="tab"]')
  const row = tab?.closest<HTMLElement>('[role="tablist"]')
  if (!tab || !row) return
  const all = [...row.querySelectorAll<HTMLElement>('[role="tab"]')].filter((t) => !t.matches(':disabled') && t.getClientRects().length > 0)
  if (all.length < 2) return
  const at = all.indexOf(tab), step = e.key === 'ArrowRight' ? 1 : -1
  const to = e.key === 'Home' ? all[0] : e.key === 'End' ? all[all.length - 1] : all[(at + step + all.length) % all.length]
  e.preventDefault()
  to.focus()
  to.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

/** One listener for every row of tabs on the page (Layout for staff, PortalShell for the portals). */
export function useTabArrows(on = true) {
  useEffect(() => {
    if (!on) return
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [on])
}

/**
 * A14: a table row that opens on a click, for a table whose cells are drawn from a list (no fixed first cell to put RowOpen in). Tab stops on the row,
 * Enter or Space opens it; keys pressed inside a link or button of the row stay theirs.
 */
export function rowKeys(open: (() => void) | undefined): { tabIndex?: number; onKeyDown?: (e: RowKey<HTMLElement>) => void } {
  if (!open || !newKeys()) return {}
  return { tabIndex: 0, onKeyDown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open() } } }
}
