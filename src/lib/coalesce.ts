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
