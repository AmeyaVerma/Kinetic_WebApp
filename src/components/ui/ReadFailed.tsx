import { useEffect, useRef, useState } from 'react'
import { Button } from './Button'
import { EmptyState } from './EmptyState'

/** Reads again on a press, by itself every 20 seconds while the page is in sight, and at once when the connection is back. */
export function TryAgain({ again }: { again: () => unknown }) {
  const [busy, setBusy] = useState(false), run = useRef<() => Promise<void>>(async () => undefined), live = useRef(true)
  run.current = async () => { if (busy) return; setBusy(true); try { await again() } catch { /* the page still says it */ } finally { if (live.current) setBusy(false) } }
  useEffect(() => {
    live.current = true
    const go = () => { if (document.visibilityState === 'visible') void run.current() }
    const t = window.setInterval(go, 20_000)
    window.addEventListener('online', go)
    return () => { live.current = false; window.clearInterval(t); window.removeEventListener('online', go) }
  }, [])
  return <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run.current()}>{busy ? 'Reading' : 'Try again'}</Button>
}

/** A list or a figure that could not be read says so. It never says "nothing here", and never shows zero. `old`: what was read before is still on screen under it. */
export function ReadFailed({ what, again, old }: { what: string; again: () => unknown; old?: boolean }) {
  if (old) return <div role="alert" data-testid="read-failed" className="flex flex-wrap items-center gap-3 px-1 text-[13px] text-text"><span>{what} could not be read just now. What you see here may be old.</span><TryAgain again={again} /></div>
  return <div role="alert" data-testid="read-failed"><EmptyState title={`${what} could not be read just now.`} hint="This page tries again by itself." action={<TryAgain again={again} />} /></div>
}
