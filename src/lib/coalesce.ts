/**
 * Many components ask for the same list at the same moment (a page opens and ten effects each call "fetch all bookings"). This makes them share:
 * at most one run in flight and one more queued behind it. A caller that arrives while a run is going waits for the queued run, so it still gets data
 * read AFTER its call (an edit followed by `await fetch()` sees its own edit), but ten callers cost two reads instead of ten.
 */
export function coalesce<T>(fn: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | null = null
  let queued: Promise<T> | null = null
  const start = () => { const p = fn().finally(() => { if (running === p) running = null }); running = p; return p }
  return () => {
    if (!running) return start()
    if (!queued) {
      queued = running.catch(() => undefined).then(() => { queued = null; return start() })
    }
    return queued
  }
}

/** How often the whole list was read, and how many of those reads are still under way. */
export interface Reads { begun: number; open: number }
export const counted = async (n: Reads, read: () => Promise<void>): Promise<void> => { n.begun++; n.open++; try { await read() } finally { n.open-- } }

/** kr/017: after a save only the booking that was saved is read again, not the whole list. Whenever that could put an older answer over a newer one
    (a read of the whole list is under way, or began meanwhile), or the one booking cannot be read, the whole list is read as before. */
const oneAtATime = new Map<string, () => Promise<void>>()
export const refreshOne = (key: string, n: Reads, one: () => Promise<(() => void) | null>, whole: () => Promise<void>): Promise<void> => {
  if (!oneAtATime.has(key)) oneAtATime.set(key, coalesce<void>(async () => {
    if (n.open) return whole()
    const begun = n.begun, put = await one().catch(() => null)
    if (!put || n.begun !== begun) return whole()
    put()
  }))
  return oneAtATime.get(key)!()
}
