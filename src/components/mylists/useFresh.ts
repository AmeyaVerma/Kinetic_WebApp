import { useEffect, useRef } from 'react'

/** Reads again when the person comes back to the page, and every 30 seconds while it is in view: what the other person changed shows without a reload. */
export function useFresh(on: boolean, read: () => void) {
  const now = useRef(read)
  useEffect(() => { now.current = read })
  useEffect(() => {
    if (!on) return
    const go = () => { if (document.visibilityState === 'visible') now.current() }
    const t = setInterval(go, 30000)
    document.addEventListener('visibilitychange', go)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', go) }
  }, [on])
}
