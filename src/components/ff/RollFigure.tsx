import { useEffect, useRef, useState, type ReactNode } from 'react'
import { motionOn } from '../../lib/motionKit'

/**
 * RKS motion 42: a total that rolls from its old figure to the new one (300 ms) when a line changes. Unlike CountUp it never counts up
 * from 0 on first show: the first figure is printed as is. Takes the figure as printed ("$1,250.00", "₹12,34,567"); anything that
 * isn't a plain figure shows as is. Outside RKS or under "Reduce motion" the new figure shows at once.
 */
const NUM = /-?[\d,]+(?:\.\d+)?/

function fmtLike(sample: string, n: number): string {
  const dec = (sample.split('.')[1] ?? '').length
  const fixed = Math.abs(n).toFixed(dec)
  const [i, d] = fixed.split('.')
  let int = i
  if (sample.includes(',')) int = /\d,\d\d,\d{3}/.test(sample) ? i.replace(/(\d)(?=(\d\d)+\d$)/g, '$1,') : i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${n < 0 ? '-' : ''}${int}${d !== undefined ? `.${d}` : ''}`
}

export function RollFigure({ value, ms = 300 }: { value: ReactNode; ms?: number }) {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : null
  const m = text?.match(NUM)
  const target = m ? Number(m[0].replace(/,/g, '')) : NaN
  const [shown, setShown] = useState<string | null>(null)
  const last = useRef<number | null>(Number.isFinite(target) ? target : null)
  const cur = useRef<number | null>(null)
  useEffect(() => {
    if (!text || !m || !Number.isFinite(target)) { last.current = null; setShown(null); return }
    const from = cur.current ?? last.current
    last.current = target
    if (from === null || from === target || !motionOn()) { setShown(null); return }
    const start = performance.now()
    let raf = 0
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / ms)
      const v = from + (target - from) * (1 - Math.pow(1 - p, 3))
      cur.current = p < 1 ? v : null
      setShown(p < 1 ? text.replace(m[0], fmtLike(m[0], v)) : null)
      if (p < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])
  if (text === null) return <>{value}</>
  return <>{shown ?? text}</>
}
