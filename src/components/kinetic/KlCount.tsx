import { useEffect, useRef, useState } from 'react'
import { reducedMotion } from '../ui/motion'

/**
 * Kinetic UI v2 (Siddharth, 22 Dec: "make sure animations are these too, lots of them"): a figure counts up to its value
 * when the card first shows, and from the old value to the new one when it changes. Visual only: the last frame is the value
 * itself, written exactly as before. Under "Reduce motion" the value simply shows.
 */
export function KlCount({ to, ms = 750 }: { to: number; ms?: number }) {
  const from = useRef(0)
  const [v, setV] = useState(() => (reducedMotion() ? to : 0))
  useEffect(() => {
    if (reducedMotion() || !Number.isFinite(to)) { setV(to); from.current = to; return }
    const start = from.current
    let raf = 0
    const t0 = performance.now()
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ms)
      setV(p >= 1 ? to : start + (to - start) * (1 - Math.pow(1 - p, 3)))
      if (p < 1) raf = requestAnimationFrame(tick)
      else from.current = to
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); from.current = to }
  }, [to, ms])
  if (v === to) return <>{to}</>
  const dp = Number.isInteger(to) ? 0 : Math.min(4, (String(to).split('.')[1] ?? '').length)
  return <>{v.toFixed(dp)}</>
}
