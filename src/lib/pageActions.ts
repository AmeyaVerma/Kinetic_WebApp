import { useSyncExternalStore } from 'react'

/** The row of buttons in the page's title (PageHeader), for a card further down that keeps its own small button up there (Doc Drop on Home). */
let row: HTMLElement | null = null
const told = new Set<() => void>()
export const setPageActions = (el: HTMLElement | null) => { row = el; told.forEach((f) => f()) }
export const usePageActions = () => useSyncExternalStore((f) => { told.add(f); return () => { told.delete(f) } }, () => row)
/** Gives the row back, unless another page's title has taken it meanwhile. */
export const takePageActions = (el: HTMLElement) => { if (row === el) setPageActions(null) }
