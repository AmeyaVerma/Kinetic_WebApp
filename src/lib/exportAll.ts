import { useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react'
import { flushSync } from 'react-dom'

/** kr/124: while a page is read for its Excel or PDF, every list draws all its rows, not only the page of 15, 25 or 50. Nothing of it reaches the eye: the lists are drawn, read and put back before the browser paints. */
let on = false
const told = new Set<() => void>()
const put = (v: boolean) => { on = v; told.forEach((f) => f()) }
export const useExportAll = (): boolean => useSyncExternalStore((f) => { told.add(f); return () => { told.delete(f) } }, () => on)
export function withAllRows<T>(read: () => T): T {
  try { flushSync(() => put(true)); return read() } finally { flushSync(() => put(false)) }
}
/** "Show all" of a card: as the person left it, and open while the page is read for a download. */
export function useShowAll(start = false): [boolean, Dispatch<SetStateAction<boolean>>] {
  const [all, setAll] = useState(start), whole = useExportAll()
  return [all || whole, setAll]
}
