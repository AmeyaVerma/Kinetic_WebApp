/**
 * Siddharth (21 Dec): Back and Forward now open a page exactly as it was left (lib/backState.ts), so the shell no longer drops the
 * filter keys below on Back; withoutFilters and onFirstPage are kept for reference only. A fresh open from the menu still starts on All.
 *
 * Ameya (19 Dec, two asks together):
 *  - a browser reload keeps the page, its tab and its filters;
 *  - coming back to a page (Back, Forward, or opening it again from the menu or a link) starts every filter at All.
 *
 * So a screen may use filters it remembered (in this tab's storage, or in the address after Back) only when this page
 * load is a reload of the page now on screen. Tabs and report choices are not filters: they stay in the address.
 */

const NAV_TYPE: string = (() => {
  try {
    const e = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    return e?.type ?? 'navigate'
  } catch {
    return 'navigate'
  }
})()

let firstPath: string | null = null
let left = false

/** Called by the shell on every render with the current path, before the page under it renders. */
export function noteLocation(pathname: string): void {
  if (firstPath === null) firstPath = pathname
  else if (pathname !== firstPath) left = true
}

/** Still on the first page of this page load (nothing navigated away yet). */
export function onFirstPage(): boolean {
  return !left
}

/** This page load is a browser reload and the person is still on the page that was reloaded. */
export function reloadedHere(): boolean {
  return NAV_TYPE === 'reload' && !left
}

/**
 * Address keys that are filters (chips, drop-downs, search, periods, parties). On Back or Forward they are dropped, so the
 * page opens on All. Keys that pick a tab or a report (tab, sub, mtab, view, iview, rview, ...), the sort order, and Finance's
 * custom dates (only read when the period is Custom, which is dropped) are not here and stay.
 */
export const FILTER_KEYS = ['f', 'where', 'cust', 'customer', 'line', 'q', 'party', 'age', 'p', 'cur', 'co', 'pol', 'pod', 'type', 'stage', 'status', 'max', 'kpi', 'fy', 'show'] as const

/** The search string without filter keys; null when nothing was dropped. */
export function withoutFilters(search: string): string | null {
  const p = new URLSearchParams(search)
  let dropped = false
  for (const k of FILTER_KEYS) if (p.has(k)) { p.delete(k); dropped = true }
  if (!dropped) return null
  const s = p.toString()
  return s ? `?${s}` : ''
}
